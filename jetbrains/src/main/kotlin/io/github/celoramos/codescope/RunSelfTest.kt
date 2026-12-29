package io.github.celoramos.codescope

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.execution.runners.ExecutionUtil
import com.intellij.execution.ui.RunContentManager
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.project.DumbService
import com.intellij.openapi.project.Project
import com.intellij.openapi.projectRoots.ProjectJdkTable
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.WindowManager
import com.intellij.util.ui.UIUtil
import com.intellij.xdebugger.XDebuggerManager
import com.intellij.xdebugger.XDebuggerUtil
import com.intellij.xdebugger.breakpoints.XLineBreakpoint
import com.intellij.xdebugger.evaluation.XDebuggerEvaluator
import com.intellij.xdebugger.frame.XValue
import java.io.File
import java.nio.file.Files
import java.util.concurrent.CompletableFuture
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import javax.swing.JList

/*
 * -PselfTest=Run:0:0 usa o painel como uma pessoa usaria, pelos botões dele: "Ver rodando" num arquivo solto,
 * a resposta digitada, o fim, rodar de novo, um erro de compilação, "Salvar página" e uma lição.
 * Antes, confere se o painel volta sozinho quando a página que abre não é a dele.
 */

private const val OLA = """import java.util.Scanner;

public class Ola {
    public static void main(String[] args) {
        int idade = 18;
        Scanner teclado = new Scanner(System.in);
        System.out.print("Nome? ");
        String nome = teclado.nextLine();
        System.out.println("Olá, " + nome + "!");
        Dobro d = new Dobro(idade);
        System.out.println(d.valor);
    }
}
"""
// O toString demorado dá tempo de ler o programa enquanto a IDE o executa (readWhileEvaluating).
private const val DOBRO = "public class Dobro {\n    int valor;\n\n    Dobro(int n) {\n        valor = n * 2;\n    }\n\n" +
    "    public String toString() {\n        try { Thread.sleep(1500); } catch (InterruptedException e) { }\n        return \"dobro \" + valor;\n    }\n}\n"

internal fun checkRun(project: Project) {
    // Fora do projeto, numa pasta com acento; no projeto há outro Ola.java, que não pode ser confundido com este.
    val folder = Files.createTempDirectory("code-scope-solto").resolve("Lição de casa").toFile().apply { mkdirs() }
    val ola = folder.resolve("Ola.java").apply { writeText(OLA) }
    folder.resolve("Dobro.java").writeText(DOBRO)
    File(project.basePath!!, "Ola.java").writeText("public class Ola {\n    public static void main(String[] args) {\n        int outro = 1;\n    }\n}\n")
    DumbService.getInstance(project).waitForSmartMode()

    val panel = PanelProbe(project)
    try {
        openAt(project, ola.path, null)
        panel.show()
        val ready = "!document.getElementById('run-first').hidden && document.getElementById('run-file').textContent.includes('Ola.java')"
        panel.waitFor("o botão Ver rodando", ready)
        // Na partida da IDE, o navegador embutido às vezes mostra a página de erro dele no lugar da nossa.
        // O painel tem de voltar sozinho e receber o que esperava, como o arquivo do editor.
        panel.openBlank()
        panel.waitFor("o painel de volta depois da página em branco", ready)

        // Sem nenhum JDK cadastrado, vale o que vem dentro da IDE.
        ApplicationManager.getApplication().invokeAndWait {
            WriteAction.run<Throwable> { ProjectJdkTable.getInstance().run { allJdks.forEach(::removeJdk) } }
        }
        panel.click("run")
        panel.stop(5).let { s ->
            val file = s.get("file").asString
            check(File(file).canonicalFile == ola.canonicalFile) { "parou no arquivo errado: $file" }
        }
        panel.click("next")
        check(panel.stop(6).toString().contains("\"idade\"")) { "a variável idade não apareceu" }
        panel.click("next")
        panel.stop(7)
        panel.click("next")
        panel.stop(8)
        panel.click("next")
        panel.waitFor("o campo para digitar", "!document.getElementById('ask').hidden && !document.getElementById('ask-form').hidden")
        panel.eval("(document.getElementById('ask-input').value = 'Zoé', document.getElementById('ask-form').requestSubmit(), true)")
        check(panel.stop(9).toString().contains("Zoé")) { "o programa não recebeu o que foi digitado" }
        panel.click("next")
        panel.stop(10)
        panel.waitFor("o texto na tela do programa", "document.getElementById('screen-text').textContent.includes('Olá, Zoé!')")
        // O F8 que cai num breakpoint andou uma linha: não é "o programa correu até o breakpoint".
        toggleBreakpoint(project, ola, 11)
        panel.click("next")
        check(!panel.stop(11).has("jumped")) { "o passo que caiu num breakpoint virou um salto" }
        toggleBreakpoint(project, ola, 11)
        readWhileEvaluating(project)
        panel.click("next")
        panel.stop(12)
        panel.click("next")
        panel.waitFor("o fim do programa", "!document.getElementById('ended').hidden")

        panel.click("next")
        panel.stop(5)
        lateinit var html: String
        project.service<CodeScopeService>().onSave = { name, bytes -> check(name == "Ola.html") { name }; html = String(bytes); panel.saved.add(name) }
        panel.click("save-page")
        panel.saved.poll(30, TimeUnit.SECONDS) ?: error("Salvar página não salvou")
        check("id=\"session\"" in html && "teclado.nextLine()" in html) { "a página salva não tem a execução" }

        // O Rerun da IDE compila de novo: a linha nova aparece.
        ola.writeText(OLA.replace("int idade = 18;", "int idade = 20;"))
        val content = RunContentManager.getInstance(project).selectedContent ?: error("a IDE não mostra a execução")
        ApplicationManager.getApplication().invokeAndWait { ExecutionUtil.restart(content) }
        check(panel.stop(5).get("code").asString.contains("20")) { "o Rerun da IDE rodou o código antigo" }

        ola.writeText(OLA.replace("int idade = 18;", "int idade = 18"))
        project.service<CodeScopeService>().command("run")
        panel.waitFor("a explicação do erro", "!document.getElementById('broken').hidden && document.getElementById('broken-code').textContent.includes('int idade = 18')")
        ApplicationManager.getApplication().invokeAndWait {
            val line = FileEditorManager.getInstance(project).selectedTextEditor?.caretModel?.logicalPosition?.line
            check(line == 4) { "o cursor ficou na linha ${line?.plus(1)}, e o erro é na 5" }
        }
        // O arquivo mudou fora da IDE, com nada rodando: o javac lê o disco, e o painel tem de mostrar a mesma linha.
        ola.writeText(OLA.replace("int idade = 18;", "int idade = 1900"))
        project.service<CodeScopeService>().command("run")
        panel.waitFor("a linha que mudou fora da IDE", "document.getElementById('broken-code').textContent.includes('int idade = 1900')")

        panel.click("trail-go")
        panel.waitFor("a lição", "!document.getElementById('lesson').hidden")
        val lesson = FileEditorManager.getInstance(project).selectedFiles.first()
        check(LessonAccess().isWritable(lesson)) { "a IDE não deixa editar ${lesson.path}" }
        panel.click("run")
        check(panel.stop(null).get("file").asString.endsWith(lesson.name)) { "a lição não rodou" }
        // A troca de idioma carrega outra página: com o programa parado, a parada volta nas palavras do outro.
        val other = if (inPortuguese()) "en" else "pt"
        panel.eval("(document.querySelector('[data-language=$other]').click(), true)")
        panel.stop(null)
        panel.waitFor("o painel no outro idioma", "document.documentElement.lang.startsWith('$other') && !document.getElementById('toolbar').hidden")
        check(inPortuguese() == (other == "pt")) { "a IDE não guardou o idioma: ${CodeScopeSettings.current.language}" }
        CodeScopeSettings.current.language = "auto"
        panel.click("lesson-list")
        choose(project, 1)
        panel.waitFor("a segunda lição", "document.getElementById('lesson-title').textContent.includes('2')")
        check(FileEditorManager.getInstance(project).selectedFiles.first().name.endsWith("02.java")) { "a lista abriu ${FileEditorManager.getInstance(project).selectedFiles.first().name}" }
        check(project.service<CodeScopeService>().panelErrors.isEmpty()) { "erros do painel: ${project.service<CodeScopeService>().panelErrors}" }
    } catch (e: Throwable) {
        throw IllegalStateException("${e.message}\npainel: ${panel.describe()}\nerros: ${project.service<CodeScopeService>().panelErrors}", e)
    } finally {
        folder.parentFile.deleteRecursively()
    }
}

/**
 * A IDE chama o toString dos objetos para mostrá-los nas variáveis dela, e enquanto ele roda o programa não
 * está parado: a leitura do painel tem de esperar, e não falhar com "Couldn't evaluate expression after 'Pause Program'".
 */
private fun readWhileEvaluating(project: Project) {
    val dap = project.service<CodeScopeService>().dap ?: error("o programa não está parado")
    val evaluator = XDebuggerManager.getInstance(project).currentSession?.currentStackFrame?.evaluator ?: error("sem avaliador")
    val answer = CompletableFuture<Long>()
    evaluator.evaluate("d.toString()", object : XDebuggerEvaluator.XEvaluationCallback {
        override fun evaluated(result: XValue) { answer.complete(System.nanoTime()) }
        override fun errorOccurred(errorMessage: String) { answer.completeExceptionally(IllegalStateException(errorMessage)) }
    }, null)
    Thread.sleep(500)
    val before = !answer.isDone
    val frames = dap.handle("stackTrace", null).asJsonObject.getAsJsonArray("stackFrames")
    check(frames.size() > 0) { "a pilha veio vazia" }
    answer.get(20, TimeUnit.SECONDS)
    check(before) { "o toString acabou antes da leitura: o teste não provou nada" }
}

/**
 * Põe ou tira o breakpoint, e só volta quando ele mudou: a IDE faz isso em segundo plano, e numa máquina lenta
 * o programa passaria pela linha antes de o breakpoint existir.
 */
internal fun toggleBreakpoint(project: Project, source: File, line: Int) {
    val file = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(source) ?: error(source.path)
    val exists = {
        ReadAction.computeBlocking<Boolean, Throwable> {
            XDebuggerManager.getInstance(project).breakpointManager.allBreakpoints.any { it is XLineBreakpoint<*> && it.fileUrl == file.url && it.line == line - 1 }
        }
    }
    val before = exists()
    ApplicationManager.getApplication().invokeAndWait { XDebuggerUtil.getInstance().toggleLineBreakpoint(project, file, line - 1) }
    val until = System.currentTimeMillis() + 60_000
    while (exists() == before) {
        check(System.currentTimeMillis() < until) { "o breakpoint da linha $line não mudou" }
        Thread.sleep(100)
    }
}

/** Escolhe um item da lista que a IDE abriu por cima do editor. */
private fun choose(project: Project, index: Int) {
    val until = System.currentTimeMillis() + 20_000
    var chosen = false
    while (!chosen && System.currentTimeMillis() < until) {
        Thread.sleep(150)
        ApplicationManager.getApplication().invokeAndWait {
            val frame = WindowManager.getInstance().getFrame(project) ?: return@invokeAndWait
            val popup = JBPopupFactory.getInstance().getChildPopups(frame).firstOrNull { it.isVisible } ?: return@invokeAndWait
            val list = UIUtil.findComponentOfType(popup.content, JList::class.java) ?: return@invokeAndWait
            list.selectedIndex = index
            popup.closeOk(null)
            chosen = true
        }
    }
    check(chosen) { "a lista de lições não abriu" }
}

/** Olha e clica na página do painel. */
private class PanelProbe(private val project: Project) {
    private val service = project.service<CodeScopeService>()
    private val answers = LinkedBlockingQueue<String>()
    private val stops = LinkedBlockingQueue<String>()
    val saved = LinkedBlockingQueue<String>()

    init {
        service.onAnswer = { answers.add(it) }
        service.onSnapshot = { stops.add(it) }
    }

    fun show() {
        ApplicationManager.getApplication().invokeAndWait {
            com.intellij.openapi.wm.ToolWindowManager.getInstance(project).getToolWindow("Code Scope")!!.show(null)
        }
        waitLoaded()
    }

    fun openBlank() {
        service.reloadBlank()
        ApplicationManager.getApplication().invokeAndWait { }
        waitLoaded()
    }

    private fun waitLoaded() {
        val until = System.currentTimeMillis() + 60_000
        while (!service.panelState.contains("carregada: true") && System.currentTimeMillis() < until) Thread.sleep(200)
    }

    fun eval(js: String): String {
        answers.clear()
        service.runScript("window.__codeScopeSend(JSON.stringify({ kind: 'self-test', text: (function () { try { return String($js) } catch (e) { return 'erro: ' + e } })() }), function () {}, function () {})")
        return answers.poll(20, TimeUnit.SECONDS) ?: error("a página não respondeu a: $js (${service.panelState})")
    }

    fun click(id: String) = check(eval("(document.getElementById('$id').click(), true)") == "true") { "não deu para clicar em $id" }

    fun waitFor(what: String, js: String) {
        val until = System.currentTimeMillis() + 60_000
        var last = ""
        while (System.currentTimeMillis() < until) {
            last = eval(js)
            if (last == "true") return
            Thread.sleep(150)
        }
        error("esperava $what ($last)")
    }

    /** A próxima parada que o painel desenhou, que tem de ser nesta linha. */
    fun stop(line: Int?): JsonObject {
        val snapshot = JsonParser.parseString(stops.poll(60, TimeUnit.SECONDS) ?: error("esperava a parada na linha $line")).asJsonObject
        check(line == null || snapshot.get("line").asInt == line) { "esperava a linha $line, parou na ${snapshot.get("line")} de ${snapshot.get("file")}" }
        return snapshot
    }

    fun describe() = runCatching {
        eval("['empty-title','counter','explanation','status','next','broken-title','broken-code','broken-raw','screen-text'].map(function (id) { var e = document.getElementById(id); return id + '=' + (e ? e.textContent.trim() : '?') }).join(' | ') + ' | broken=' + !document.getElementById('broken').hidden")
    }.getOrElse { it.message }
}
