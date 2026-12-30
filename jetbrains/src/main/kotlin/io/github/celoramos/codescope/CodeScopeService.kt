package io.github.celoramos.codescope

import com.google.gson.JsonObject
import com.intellij.ide.BrowserUtil
import com.intellij.ide.util.PropertiesComponent
import com.intellij.debugger.engine.JavaDebugProcess
import com.intellij.debugger.engine.SuspendContextImpl
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerEvent
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptorFactory
import com.intellij.openapi.fileChooser.FileChooserFactory
import com.intellij.openapi.fileChooser.FileSaverDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.util.concurrency.AppExecutorUtil
import java.util.Base64
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit
import javax.swing.JComponent

/** Liga as sessões de debug da IDE ao painel do projeto. */
@Service(Service.Level.PROJECT)
class CodeScopeService(private val project: Project) : Disposable {
    private val log = logger<CodeScopeService>()
    private var panel: CodeScopePanel? = null
    /** O painel já foi montado nesta janela (o SelfTest usa no diagnóstico). */
    val hasPanel get() = panel != null
    val panelState get() = panel?.state ?: "sem painel"
    /** Erros que o painel mandou; o SelfTest põe no diagnóstico. */
    val panelErrors = java.util.concurrent.ConcurrentLinkedQueue<String>()
    /** O que acontece antes de o painel existir fica guardado para quando ele abrir. */
    private val early = mutableListOf<JsonObject>()
    /** A sessão que o painel mostra: a última que começou ou parou. */
    @Volatile private var active: SessionEvents? = null
    @Volatile internal var dap: JavaDap? = null
        private set
    /** A thread da última parada. */
    @Volatile private var thread: Long? = null
    private var revealed = false
    /** Os avisos do depurador saem um de cada vez, na ordem em que aconteceram. */
    val queue: ExecutorService = AppExecutorUtil.createBoundedApplicationPoolExecutor("Code Scope", 1)
    /** O programa que o "Ver rodando" abriu por último. */
    private var running: ProgramRun? = null
    /** Usado pelo SelfTest: cada snapshot que o painel montou, em JSON. */
    @Volatile var onSnapshot: ((String) -> Unit)? = null
    /** Usado pelo SelfTest: recebe o arquivo no lugar da janela de salvar. */
    @Volatile var onSave: ((String, ByteArray) -> Unit)? = null
    /** Usado pelo SelfTest: o que um script rodado na página respondeu. */
    @Volatile var onAnswer: ((String) -> Unit)? = null

    fun createPanel(parent: Disposable): JComponent {
        // Sem o navegador embutido (desligado em algumas instalações), o painel não tem onde desenhar.
        if (!com.intellij.ui.jcef.JBCefApp.isSupported()) return noBrowserMessage()
        val p = CodeScopePanel(parent, ::request)
        panel = p
        p.send(settingsEvent())
        p.send(programEvent(FileEditorManager.getInstance(project).selectedFiles.firstOrNull()))
        project.messageBus.connect(parent).subscribe(FileEditorManagerListener.FILE_EDITOR_MANAGER, object : FileEditorManagerListener {
            override fun selectionChanged(event: FileEditorManagerEvent) {
                val file = event.newFile
                // Entrar numa classe do Java abre o fonte dela: o programa continua sendo o de antes.
                if (file == null || file.isInLocalFileSystem) send(programEvent(file))
            }
        })
        early.splice().forEach(p::send)
        return p.component
    }

    private fun programEvent(file: VirtualFile?) = obj("type" to "program", "file" to file?.takeIf { it.isInLocalFileSystem }?.path)

    private fun settingsEvent(): JsonObject {
        val s = CodeScopeSettings.current
        return obj("type" to "settings", "animationSpeed" to s.animationSpeed, "maxElements" to s.maxElements, "beginnerMode" to s.beginnerMode)
    }

    /** Modo apresentação ligado; o autoteste "Actions" confere depois de rodar a ação. */
    var presenting = false
        private set

    /** Modo apresentação: o painel maximizado, com letra maior e animações mais lentas. */
    fun togglePresentation() {
        presenting = !presenting
        val manager = ToolWindowManager.getInstance(project)
        val window = manager.getToolWindow("Code Scope") ?: return
        window.show { manager.setMaximized(window, presenting) }
        send(obj("type" to "present", "on" to presenting))
    }

    /** Comando do menu (HostEvent "command"): abre o painel, que faz o resto. */
    fun command(name: String) {
        ApplicationManager.getApplication().invokeLater {
            ToolWindowManager.getInstance(project).getToolWindow("Code Scope")?.show { send(obj("type" to "command", "command" to name)) }
        }
    }

    /** Roda um script na página do painel (SelfTest). */
    fun runScript(js: String) = panel?.run(js)

    /** Carrega o painel de novo, mas com uma página em branco no lugar da dele, uma vez só (SelfTest). */
    fun reloadBlank() {
        panel?.blankNext = true
        reloadPanel()
    }

    /** O idioma mudou. A página nova começa sem passos: com o programa parado, ela recebe a parada de agora. */
    fun reloadPanel() {
        ApplicationManager.getApplication().invokeLater {
            val p = panel ?: return@invokeLater
            p.reload()
            p.send(settingsEvent())
            p.send(programEvent(FileEditorManager.getInstance(project).selectedFiles.firstOrNull()))
            if (active != null) p.send(obj("type" to "session-start"))
            if (dap != null) p.send(stoppedEvent("step"))
        }
    }

    private fun stoppedEvent(reason: String, stepped: Boolean? = null) =
        obj("type" to "stopped", "threadId" to thread, "reason" to reason, "stepped" to stepped, "debugType" to "java")

    /** Configurações mudaram em Settings > Tools > Code Scope. */
    fun sendSettings() = send(settingsEvent())

    private fun send(event: JsonObject) {
        ApplicationManager.getApplication().invokeLater {
            panel?.send(event) ?: early.add(event)
        }
    }

    fun started(events: SessionEvents) {
        active = events
        dap = null
        revealed = false
        queue.execute { send(obj("type" to "session-start")) }
        events.listen()
    }

    fun paused(events: SessionEvents) {
        val session = events.session
        val process = (session.debugProcess as? JavaDebugProcess)?.debuggerSession?.process ?: return
        val context = session.suspendContext as? SuspendContextImpl ?: return
        val d = JavaDap(project, session, process, context)
        active = events
        dap = d
        queue.execute {
            val reason = runCatching { d.reason() }.getOrDefault("breakpoint")
            val stepped = runCatching { d.stepped() }.getOrDefault(false)
            thread = runCatching { d.thread() }.getOrNull()
            sendOutput(events)
            send(stoppedEvent(reason, stepped))
        }
        revealOnFirstStop()
    }

    fun resumed(events: SessionEvents) {
        if (active !== events) return
        dap = null
        queue.execute { send(obj("type" to "resumed")) }
    }

    /** O programa escreveu. */
    fun written(events: SessionEvents) = sendOutput(events)

    fun stopped(events: SessionEvents, exitCode: Int?) {
        // Outra sessão já entrou no lugar: o fim desta não é o dela.
        if (active !== events) return
        dap = null
        active = null
        sendOutput(events)
        send(obj("type" to "session-end", "exitCode" to exitCode))
    }

    private fun sendOutput(events: SessionEvents) {
        val output = events.takeOutput()
        if (active != null && active !== events) return
        for ((category, text) in output) send(obj("type" to "output", "category" to category, "text" to text))
    }

    /** Abre o painel na primeira parada, sem tirar o foco do editor (o F8 continua andando). */
    private fun revealOnFirstStop() {
        if (revealed || !CodeScopeSettings.current.revealOnDebug) return
        revealed = true
        ApplicationManager.getApplication().invokeLater {
            ToolWindowManager.getInstance(project).getToolWindow("Code Scope")?.show(null)
        }
    }

    /** Requisições do painel (HostRequest em src/host/bridge.ts). */
    private fun request(req: JsonObject): Any? = when (req.get("kind").asString) {
        "dap" -> {
            val d = dap ?: throw IllegalStateException("o programa não está parado")
            d.handle(req.get("command").asString, req.get("args")?.takeIf { it.isJsonObject }?.asJsonObject)
        }
        "source" -> readSource(req.get("file").asString)
        "project-sources" -> projectSources(req.getAsJsonArray("extensions").map { it.asString.removePrefix(".").lowercase() }.toSet())
        "run" -> run(req.get("file").asString)
        "step" -> step(req.get("into").asBoolean)
        "type" -> active?.type(req.get("line").asString)
        "stop" -> running?.stop()
        "go-to" -> openAt(project, req.get("file").asString, req.get("line").asInt)
        "pick" -> pick(project, req.get("title").asString, req.getAsJsonArray("items").map { it.asJsonObject.get("label").asString to it.asJsonObject.get("description")?.asString })
        "confirm" -> confirm(project, req.get("text").asString, req.get("yes").asString)
        "open-lesson" -> openLesson(project, req.get("folder").asString, req.get("name").asString, req.get("source").asString)
        "restore" -> replaceText(project, req.get("file").asString, req.get("source").asString)
        "progress" -> {
            val saved = PropertiesComponent.getInstance()
            req.get("value")?.let { saved.setValue(PROGRESS, it.asString) }
            saved.getValue(PROGRESS)
        }
        "viewer" -> panel?.resource("viewer")
        "language" -> {
            CodeScopeSettings.current.language = req.get("value").asString
            languageChanged()
            null
        }
        "focus-editor" -> {
            ApplicationManager.getApplication().invokeLater {
                FileEditorManager.getInstance(project).selectedTextEditor?.contentComponent?.requestFocusInWindow()
            }
            null
        }
        "save-file" -> {
            saveFile(req.get("data").asString, req.get("name").asString, req.get("ext").asString)
            null
        }
        "open-file" -> openFile()
        "open-url" -> {
            BrowserUtil.browse(req.get("url").asString)
            null
        }
        "log" -> {
            val text = req.get("text").asString
            if (text.startsWith("snapshot ")) onSnapshot?.invoke(text.removePrefix("snapshot "))
            if (req.get("level").asString == "error") {
                log.warn(text)
                panelErrors.add(text)
            } else {
                log.debug(text)
            }
            null
        }
        "self-test" -> {
            onAnswer?.invoke(req.get("text").asString)
            null
        }
        else -> null
    }

    /** "Ver rodando": compila o arquivo e o abre parado no main. A resposta é um RunAnswer (src/host/bridge.ts). */
    private fun run(path: String): JsonObject {
        running?.stop()
        running = null
        val file = LocalFileSystem.getInstance().refreshAndFindFileByPath(path) ?: error(path)
        ApplicationManager.getApplication().invokeAndWait { FileDocumentManager.getInstance().saveAllDocuments() }
        // O javac lê o disco, e o painel mostra o texto da IDE: o que mudou fora dela (git, outro editor) entra antes.
        val sources = file.parent.children.filter { it.extension == "java" }
        VfsUtil.markDirtyAndRefresh(false, false, false, *sources.toTypedArray())
        return when (val compiled = compileProgram(project, file)) {
            is Compiled.Problems -> obj("problems" to compiled.text)
            is Compiled.Failure -> obj("failure" to compiled.reason)
            is Compiled.Ready -> {
                val run = ProgramRun(project, compiled.program) { rerun(path) }
                running = run
                try {
                    run.start().get(60, TimeUnit.SECONDS)
                } catch (e: ExecutionException) {
                    throw e.cause ?: e
                }
                obj("started" to true)
            }
        }
    }

    /** O Rerun da IDE: volta ao arquivo que rodou e começa de novo pelo painel. */
    private fun rerun(path: String) {
        ApplicationManager.getApplication().executeOnPooledThread {
            openAt(project, path, null)
            command("run")
        }
    }

    private fun step(into: Boolean): Boolean {
        val session = active?.session ?: return false
        var moved = false
        ApplicationManager.getApplication().invokeAndWait {
            moved = session.isSuspended
            if (moved && into) session.stepInto() else if (moved) session.stepOver(false)
        }
        return moved
    }

    /** Texto do arquivo como está no editor, mesmo antes de salvar. */
    private fun readSource(path: String): String? = ReadAction.computeBlocking<String?, Throwable> {
        val file = LocalFileSystem.getInstance().findFileByPath(path.replace('\\', '/')) ?: return@computeBlocking null
        FileDocumentManager.getInstance().getDocument(file)?.text
    }

    /**
     * Texto dos arquivos do projeto com essas extensões, para o painel achar as classes de outros
     * arquivos (No.java ao lado do Main.java). Só o conteúdo do projeto, sem bibliotecas nem pastas
     * excluídas, e com um limite, como a busca do VS Code (src/projectDeclarations.ts).
     */
    private fun projectSources(extensions: Set<String>): List<String> = ReadAction.computeBlocking<List<String>, Throwable> {
        val texts = mutableListOf<String>()
        val index = ProjectFileIndex.getInstance(project)
        fun add(file: VirtualFile): Boolean {
            val ext = file.extension?.lowercase() ?: ""
            if (!file.isDirectory && ext in extensions && file.length < 300_000) {
                runCatching { VfsUtilCore.loadText(file) }.getOrNull()?.let { texts.add(it) }
            }
            return texts.size < 300
        }
        // O programa aberto de fora do projeto (uma lição, um arquivo solto): vale a pasta dele.
        running?.program?.file?.takeUnless { index.isInContent(it) }?.parent?.children?.forEach(::add)
        index.iterateContent(::add)
        texts
    }

    private fun saveFile(data: String, name: String, ext: String) {
        val bytes = Base64.getDecoder().decode(data.substringAfter(","))
        onSave?.let { return it(name, bytes) }
        ApplicationManager.getApplication().invokeLater {
            val dialog = FileChooserFactory.getInstance()
                .createSaveFileDialog(FileSaverDescriptor("Code Scope", "", ext), project)
            val target = dialog.save(name) ?: return@invokeLater
            target.file.writeBytes(bytes)
        }
    }

    /** Texto do arquivo .json que a pessoa escolher, ou null se ela desistir. */
    private fun openFile(): String? {
        var text: String? = null
        ApplicationManager.getApplication().invokeAndWait {
            val descriptor = FileChooserDescriptorFactory.createSingleFileDescriptor("json")
            text = FileChooser.chooseFile(descriptor, project, null)?.let { String(it.contentsToByteArray(), Charsets.UTF_8) }
        }
        return text
    }

    override fun dispose() {
        val last = running ?: return
        ApplicationManager.getApplication().executeOnPooledThread { last.stop() }
    }
}

/** Onde fica guardado o progresso das lições. */
private const val PROGRESS = "codeScope.trail"

private fun <T> MutableList<T>.splice(): List<T> = toList().also { clear() }

/** O que aparece no lugar do painel quando a IDE roda sem o navegador embutido (JCEF). */
private fun noBrowserMessage(): JComponent {
    val text = if (inPortuguese()) {
        "<html>O Code Scope desenha o painel no navegador embutido da IDE (JCEF), que está desligado aqui.<br><br>" +
            "Ligue em Help &gt; Find Action &gt; <b>Choose Boot Java Runtime for the IDE</b>, escolhendo um runtime com JCEF, e reinicie a IDE.</html>"
    } else {
        "<html>Code Scope draws its panel in the IDE's built-in browser (JCEF), which is off here.<br><br>" +
            "Turn it on in Help &gt; Find Action &gt; <b>Choose Boot Java Runtime for the IDE</b>, picking a runtime with JCEF, and restart the IDE.</html>"
    }
    return com.intellij.ui.components.JBLabel(text).apply { border = com.intellij.util.ui.JBUI.Borders.empty(12) }
}
