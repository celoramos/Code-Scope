package io.github.celoramos.codescope

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.module.ModuleUtilCore
import com.intellij.openapi.project.Project
import com.intellij.openapi.projectRoots.JavaSdk
import com.intellij.openapi.projectRoots.JavaSdkVersion
import com.intellij.openapi.projectRoots.ProjectJdkTable
import com.intellij.openapi.projectRoots.Sdk
import com.intellij.openapi.roots.ModuleRootManager
import com.intellij.openapi.roots.OrderEnumerator
import com.intellij.openapi.roots.ProjectRootManager
import com.intellij.openapi.util.SystemInfo
import com.intellij.openapi.util.io.NioFiles
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.PsiArrayType
import com.intellij.psi.PsiJavaFile
import com.intellij.psi.PsiManager
import com.intellij.psi.PsiMethod
import com.intellij.psi.PsiModifier
import com.intellij.psi.PsiTypes
import com.intellij.psi.util.ClassUtil
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.Callable

/*
 * O "Ver rodando" compila só o arquivo aberto e o que ele usa, com o javac, numa pasta temporária. Assim ele
 * vale para um arquivo solto, para uma lição e para um projeto inteiro, e o erro de outro arquivo que o
 * programa nem usa não atrapalha.
 */

/** Um arquivo Java compilado, com o que falta para rodar. */
class JavaProgram(
    val file: VirtualFile,
    val mainClass: String,
    val sdk: Sdk,
    /** Pastas dos fontes: a do pacote do arquivo e as do módulo dele. */
    val roots: List<VirtualFile>,
    val classpath: List<String>,
    val workingDirectory: String,
    /** Pasta temporária com as classes, apagada quando outra execução entra no lugar. */
    val temp: Path,
) {
    fun contains(source: VirtualFile) = roots.any { VfsUtilCore.isAncestor(it, source, false) }
}

sealed interface Compiled {
    class Ready(val program: JavaProgram) : Compiled
    /** O que o javac escreveu. */
    class Problems(val text: String) : Compiled
    /** "no-main" ou "no-jdk" (RunAnswer em src/host/bridge.ts). */
    class Failure(val reason: String) : Compiled
}

/** Onde estão os fontes e as bibliotecas de um arquivo. */
private class Layout(val roots: List<VirtualFile>, val libraries: List<String>, val moduleSdk: Sdk?, val inProject: Boolean)

/** Chamar fora da thread da interface: espera a indexação e o javac. */
fun compileProgram(project: Project, file: VirtualFile): Compiled {
    val layout = read(project) { layout(project, file) }
    val sdk = findJdk(project, layout.moduleSdk) ?: return Compiled.Failure("no-jdk")
    val temp = Files.createTempDirectory("code-scope-")
    val classes = Files.createDirectory(temp.resolve("classes"))
    fun discard(result: Compiled): Compiled = result.also { NioFiles.deleteRecursively(temp) }

    var problems = javac(sdk, layout, temp, classes, listOf(file))
    if (problems != null && "cannot find symbol" in problems) {
        // O javac acha No em No.java, mas não um No escrito dentro de Lista.java: tenta de novo com os vizinhos.
        val siblings = read(project) { file.parent.children.filter { !it.isDirectory && it.extension == "java" && it.name != "module-info.java" } }
        if (siblings.size in 2..200 && javac(sdk, layout, temp, classes, siblings) == null) problems = null
    }
    if (problems != null) return discard(Compiled.Problems(problems))

    val main = read(project) { mainClass(project, file, sdk) } ?: return discard(Compiled.Failure("no-main"))
    // Os fontes no fim: um arquivo que o programa lê com getResource costuma estar ao lado deles.
    val classpath = listOf(classes.toString()) + layout.libraries + layout.roots.map { it.path }
    val directory = project.basePath.takeIf { layout.inProject } ?: file.parent.path
    return Compiled.Ready(JavaProgram(file, main, sdk, layout.roots, classpath, directory, temp))
}

private fun <T> read(project: Project, block: () -> T): T =
    ReadAction.nonBlocking(Callable { block() }).inSmartMode(project).executeSynchronously()

private fun layout(project: Project, file: VirtualFile): Layout {
    val packageName = (PsiManager.getInstance(project).findFile(file) as? PsiJavaFile)?.packageName.orEmpty()
    val roots = linkedSetOf(packageRoot(file, packageName))
    val module = ModuleUtilCore.findModuleForFile(file, project) ?: return Layout(roots.toList(), emptyList(), null, false)
    val entries = { OrderEnumerator.orderEntries(module).recursively().withoutSdk() }
    roots.addAll(entries().withoutLibraries().sources().roots)
    return Layout(roots.toList(), entries().classes().pathsList.pathList, ModuleRootManager.getInstance(module).sdk, true)
}

/** A pasta de onde o pacote começa: src, para src/com/loja/Main.java. */
private fun packageRoot(file: VirtualFile, packageName: String): VirtualFile {
    var root = file.parent
    for (name in packageName.split('.').filter { it.isNotEmpty() }.reversed()) {
        // O pacote não bate com as pastas: vale a pasta do arquivo.
        if (root.name != name) return file.parent
        root = root.parent ?: return file.parent
    }
    return root
}

/** O JDK do módulo, o do projeto, qualquer um que a IDE conheça ou o que vem dentro dela, nessa ordem. */
private fun findJdk(project: Project, moduleSdk: Sdk?): Sdk? {
    val table = ProjectJdkTable.getInstance()
    fun Sdk.usable() = sdkType is JavaSdk && javacPath(this) != null
    listOf(moduleSdk, ProjectRootManager.getInstance(project).projectSdk).firstOrNull { it?.usable() == true }?.let { return it }
    table.allJdks.filter { it.usable() }.maxByOrNull { it.version() }?.let { return it }
    return JavaSdk.getInstance().createJdk("Code Scope", System.getProperty("java.home"), false).takeIf { it.usable() }
}

private fun Sdk.version(): JavaSdkVersion = JavaSdk.getInstance().getVersion(this) ?: JavaSdkVersion.JDK_1_0

private fun javacPath(sdk: Sdk): Path? =
    sdk.homePath?.let { Path.of(it, "bin", if (SystemInfo.isWindows) "javac.exe" else "javac") }?.takeIf(Files::isExecutable)

/** O que o javac reclamou, ou null se compilou. As mensagens saem em inglês: src/model/javacErrors.ts as explica. */
private fun javac(sdk: Sdk, layout: Layout, temp: Path, classes: Path, files: List<VirtualFile>): String? {
    fun quoted(path: String) = "\"${path.replace('\\', '/')}\""
    val args = mutableListOf(
        "-g", "-implicit:class", "-Xmaxerrs 100", "-encoding ${files.first().charset.name()}",
        "-d ${quoted(classes.toString())}",
        "-sourcepath ${quoted(layout.roots.joinToString(File.pathSeparator) { it.path })}",
        "-cp ${quoted((listOf(classes.toString()) + layout.libraries).joinToString(File.pathSeparator))}",
    )
    // Do 23 em diante o javac só roda os processadores de anotação (Lombok) quando se pede.
    if (layout.libraries.isNotEmpty() && sdk.version().isAtLeast(JavaSdkVersion.JDK_23)) args.add("-proc:full")
    files.mapTo(args) { quoted(it.path) }
    // Num arquivo, os argumentos não esbarram no tamanho máximo da linha de comando do Windows.
    Files.writeString(temp.resolve("args.txt"), args.joinToString("\n"))

    val utf8 = listOf("file.encoding", "stdout.encoding", "stderr.encoding").map { "-J-D$it=UTF-8" }
    val command = GeneralCommandLine(listOf(javacPath(sdk).toString(), "-J-Duser.language=en", "-J-XX:TieredStopAtLevel=1") + utf8 + "@args.txt")
        .withWorkingDirectory(temp)
        .withCharset(Charsets.UTF_8)
    val output = CapturingProcessHandler(command).runProcess(120_000)
    if (output.isTimeout) return "javac: timeout"
    return if (output.exitCode == 0) null else output.stderr + output.stdout
}

/** O nome, para a VM, da primeira classe do arquivo com um main. */
private fun mainClass(project: Project, file: VirtualFile, sdk: Sdk): String? {
    val classes = (PsiManager.getInstance(project).findFile(file) as? PsiJavaFile)?.classes ?: return null
    return classes.firstOrNull { c -> c.methods.any { isMain(it, sdk) } }?.let { ClassUtil.getJVMClassName(it) }
}

/** Pelo texto, sem resolver String: num projeto sem JDK a IDE não sabe o que é String. */
private fun isMain(method: PsiMethod, sdk: Sdk): Boolean {
    if (method.name != "main" || method.returnType != PsiTypes.voidType()) return false
    val parameters = method.parameterList.parameters
    val takesArgs = parameters.size == 1 && (parameters[0].type as? PsiArrayType)?.componentType?.presentableText == "String"
    if (takesArgs && method.hasModifierProperty(PsiModifier.PUBLIC) && method.hasModifierProperty(PsiModifier.STATIC)) return true
    // Do Java 25 em diante, o main pode dispensar public, static e os argumentos.
    return sdk.version().isAtLeast(JavaSdkVersion.JDK_25) && !method.hasModifierProperty(PsiModifier.PRIVATE) && (takesArgs || parameters.isEmpty())
}
