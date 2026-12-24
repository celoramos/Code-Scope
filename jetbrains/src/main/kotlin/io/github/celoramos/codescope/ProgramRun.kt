package io.github.celoramos.codescope

import com.intellij.debugger.PositionManager
import com.intellij.debugger.PositionManagerFactory
import com.intellij.debugger.engine.DebugProcess
import com.intellij.debugger.engine.DebugProcessImpl
import com.intellij.debugger.engine.DebugProcessListener
import com.intellij.debugger.engine.PositionManagerImpl
import com.intellij.debugger.engine.events.SuspendContextCommandImpl
import com.intellij.debugger.requests.ClassPrepareRequestor
import com.intellij.debugger.settings.DebuggerSettings
import com.intellij.debugger.ui.breakpoints.FilteredRequestor
import com.intellij.execution.ExecutionException
import com.intellij.execution.Executor
import com.intellij.execution.configurations.JavaCommandLineState
import com.intellij.execution.configurations.JavaParameters
import com.intellij.execution.configurations.ModuleRunProfile
import com.intellij.execution.configurations.RunProfileState
import com.intellij.execution.executors.DefaultDebugExecutor
import com.intellij.execution.process.OSProcessHandler
import com.intellij.execution.runners.ExecutionEnvironment
import com.intellij.execution.runners.ExecutionEnvironmentBuilder
import com.intellij.execution.runners.ProgramRunner
import com.intellij.execution.ui.RunContentDescriptor
import com.intellij.icons.AllIcons
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Key
import com.intellij.openapi.util.io.NioFiles
import com.intellij.psi.PsiFile
import com.intellij.psi.PsiManager
import com.sun.jdi.Location
import com.sun.jdi.ReferenceType
import com.sun.jdi.event.LocatableEvent
import java.util.concurrent.CompletableFuture

/** O programa do "Ver rodando", no processo que o roda. */
val PROGRAM: Key<JavaProgram> = Key.create("codeScope.program")

/** Uma execução do "Ver rodando": abre no depurador da IDE, parada na primeira linha do main. */
class ProgramRun(private val project: Project, val program: JavaProgram, private val runAgain: () -> Unit) : ModuleRunProfile {
    @Volatile private var process: OSProcessHandler? = null

    override fun getName() = program.file.name
    override fun getIcon() = AllIcons.RunConfigurations.Application

    override fun getState(executor: Executor, environment: ExecutionEnvironment): RunProfileState? {
        // O Rerun da IDE reusa este perfil, com as classes de antes: quem roda de novo compila de novo.
        if (process != null) {
            runAgain()
            return null
        }
        return State(environment)
    }

    /** Termina quando o programa abriu, ou com o motivo de não ter aberto. */
    fun start(): CompletableFuture<Unit> {
        val started = CompletableFuture<Unit>()
        ApplicationManager.getApplication().invokeLater {
            try {
                val environment = ExecutionEnvironmentBuilder.create(project, DefaultDebugExecutor.getDebugExecutorInstance(), this)
                    .build(object : ProgramRunner.Callback {
                        override fun processStarted(descriptor: RunContentDescriptor?) { started.complete(Unit) }
                        override fun processNotStarted(error: Throwable?) { started.completeExceptionally(error ?: ExecutionException("")) }
                    })
                environment.runner.execute(environment)
            } catch (e: ExecutionException) {
                started.completeExceptionally(e)
            }
        }
        return started
    }

    /** Encerra o programa e espera. Chamar fora da thread da interface. */
    fun stop() {
        process?.let {
            it.destroyProcess()
            it.waitFor(5_000)
        }
        NioFiles.deleteRecursively(program.temp)
    }

    private inner class State(environment: ExecutionEnvironment) : JavaCommandLineState(environment) {
        override fun createJavaParameters() = JavaParameters().apply {
            jdk = program.sdk
            mainClass = program.mainClass
            classPath.addAll(program.classpath)
            workingDirectory = program.workingDirectory
            charset = Charsets.UTF_8
            vmParametersList.addProperty("stdin.encoding", "UTF-8")
        }

        override fun startProcess(): OSProcessHandler = super.startProcess().also {
            it.putUserData(PROGRAM, program)
            process = it
        }
    }
}

/**
 * Entra em cena quando a IDE se conecta ao programa, ainda parado antes de tudo: pede a parada no main e diz de
 * que arquivo é cada classe. Pelo nome da classe, como a IDE faz, dois arquivos Main.java se confundem, e um
 * arquivo fora do projeto não é achado.
 */
class ProgramPositions : PositionManagerFactory() {
    override fun createPositionManager(process: DebugProcess): PositionManager? {
        val program = process.processHandler?.getUserData(PROGRAM) ?: return null
        val debug = process as? DebugProcessImpl ?: return null
        val stop = StopAtMain(program.mainClass)
        // Aqui a IDE ainda não aceita pedidos de parada (ela os ignora em silêncio); no processAttached, sim.
        debug.addDebugProcessListener(object : DebugProcessListener {
            override fun processAttached(process: DebugProcess) {
                debug.removeDebugProcessListener(this)
                stop.ask(debug)
            }
        })
        return ProgramPositionManager(debug, program)
    }
}

private class ProgramPositionManager(process: DebugProcessImpl, private val program: JavaProgram) : PositionManagerImpl(process) {
    override fun getPsiFileByLocation(project: Project, location: Location): PsiFile? = ownFile(project, location) ?: super.getPsiFileByLocation(project, location)

    private fun ownFile(project: Project, location: Location): PsiFile? {
        val type = location.declaringType().name()
        val source = runCatching { location.sourceName() }.getOrNull() ?: return null
        val path = type.substringBeforeLast('.', "").replace('.', '/') + "/" + source
        val file = program.file.takeIf { it.name == source && type.substringBefore('$') == program.mainClass }
            ?: program.roots.firstNotNullOfOrNull { it.findFileByRelativePath(path.trimStart('/')) }
        return file?.let { PsiManager.getInstance(project).findFile(it) }
    }
}

/** Para o programa uma vez, na primeira linha do main. */
private class StopAtMain(private val mainClass: String) : FilteredRequestor, ClassPrepareRequestor {
    fun ask(process: DebugProcessImpl) = process.requestsManager.callbackOnPrepareClasses(this, mainClass)

    override fun getSuspendPolicy(): String = DebuggerSettings.SUSPEND_ALL

    override fun processClassPrepare(process: DebugProcess, type: ReferenceType) {
        val requests = (process as DebugProcessImpl).requestsManager
        val main = type.methodsByName("main").filter { !it.isAbstract && !it.isBridge }.minByOrNull { if (it.signature() == "([Ljava/lang/String;)V") 0 else 1 } ?: return
        requests.enableRequest(requests.createBreakpointRequest(this, main.location() ?: return))
    }

    override fun processLocatableEvent(action: SuspendContextCommandImpl, event: LocatableEvent?): Boolean {
        action.suspendContext?.debugProcess?.requestsManager?.deleteRequest(this)
        return true
    }
}
