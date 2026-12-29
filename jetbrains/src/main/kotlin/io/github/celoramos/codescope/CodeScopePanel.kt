package io.github.celoramos.codescope

import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.ide.ui.LafManagerListener
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.util.Disposer
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.ui.jcef.JBCefBrowserBase
import com.intellij.ui.jcef.JBCefJSQuery
import com.intellij.util.concurrency.AppExecutorUtil
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.handler.CefLoadHandler
import org.cef.handler.CefLoadHandlerAdapter
import java.util.concurrent.TimeUnit
import javax.swing.JComponent

/** Quantas vezes carregar de novo a página que não dá sinal. */
private const val MAX_RETRIES = 5

/*
 * O painel do Code Scope num navegador embutido (JCEF). O HTML traz o painel,
 * o modelo e o coletor (src/host/standalone.ts); esta classe só leva os
 * eventos do depurador para ele e responde as requisições que ele faz.
 */
class CodeScopePanel(parent: Disposable, private val onRequest: (JsonObject) -> Any?) : Disposable {
    private val log = logger<CodeScopePanel>()
    private val gson = Gson()
    private val browser = JBCefBrowser()
    private val query = JBCefJSQuery.create(browser as JBCefBrowserBase)
    /** O script da página avisou que está rodando. */
    @Volatile private var loaded = false
    /** Quantas vezes a página foi carregada. É também o número dela: o que vem de uma página que já saiu não vale para a nova. */
    @Volatile private var loads = 0
    @Volatile private var retries = 0
    @Volatile private var loadError: String? = null
    @Volatile private var disposed = false
    /** Requisições que o painel já fez à IDE: zero quer dizer que o script da página não rodou. */
    private val requests = java.util.concurrent.atomic.AtomicInteger()
    /** Para o log e o diagnóstico do SelfTest. */
    val state get() = "página carregada: $loaded; cargas: $loads; último erro de carga: ${loadError ?: "nenhum"}; requisições do painel: ${requests.get()}"
    private val pending = mutableListOf<String>()
    /** Usado pelo SelfTest: a próxima carga traz uma página em branco no lugar da nossa. */
    @Volatile var blankNext = false

    val component: JComponent get() = browser.component

    init {
        Disposer.register(parent, this)
        Disposer.register(this, browser)
        Disposer.register(this, query)
        query.addHandler { payload ->
            requests.incrementAndGet()
            // Responde fora da thread do navegador: ler o depurador pode levar um tempo.
            ApplicationManager.getApplication().executeOnPooledThread { answer(payload) }
            null
        }
        // Quem diz que a página está pronta é o painel, pela ponte (que já vem no HTML). O fim da carga não diz:
        // a página de erro do navegador também termina de carregar, e os eventos guardados se perdiam nela.
        browser.jbCefClient.addLoadHandler(object : CefLoadHandlerAdapter() {
            override fun onLoadEnd(cefBrowser: CefBrowser, frame: CefFrame, httpStatusCode: Int) {
                if (frame.isMain) checkIn(1)
            }

            override fun onLoadError(cefBrowser: CefBrowser, frame: CefFrame, errorCode: CefLoadHandler.ErrorCode, errorText: String, failedUrl: String) {
                if (frame.isMain) loadError = errorText
            }
        }, browser.cefBrowser)
        ApplicationManager.getApplication().messageBus.connect(this)
            .subscribe(LafManagerListener.TOPIC, LafManagerListener { run(Theme.script()) })
        load()
    }

    /** Evento do depurador para o painel (HostEvent em src/host/bridge.ts). */
    fun send(event: JsonObject) {
        val js = "window.codeScope && window.codeScope.receive(${gson.toJson(event)})"
        if (loaded) run(js) else pending.add(js)
    }

    /** O idioma mudou: carrega a página do outro. O que vier antes de ela ficar pronta espera, como na primeira vez. */
    fun reload() {
        retries = 0
        load()
    }

    private fun load() {
        loaded = false
        loads++
        browser.loadHTML(if (blankNext) "<html></html>" else html())
        blankNext = false
        // No Linux sem tela (o CI), o aviso do fim da carga nem sempre chega.
        checkIn(20)
    }

    /**
     * Sem o aviso do painel até lá, carrega a página de novo. Na partida da IDE, o navegador embutido às vezes
     * abre antes de saber servir a nossa página e mostra a de erro dele; logo depois, já sabe.
     */
    private fun checkIn(seconds: Long) {
        val page = loads
        AppExecutorUtil.getAppScheduledExecutorService().schedule({
            ApplicationManager.getApplication().invokeLater({
                if (loaded || page != loads) return@invokeLater
                log.warn("o painel não abriu ($state)")
                if (retries++ < MAX_RETRIES) load()
            }, { disposed })
        }, seconds * (retries + 1), TimeUnit.SECONDS)
    }

    /** O script do painel está rodando nesta página: manda o que esperava (na thread da interface, como send). */
    private fun markReady(page: Int) {
        ApplicationManager.getApplication().invokeLater {
            if (loaded || page != loads) return@invokeLater
            loaded = true
            retries = 0
            pending.splice().forEach(::run)
        }
    }

    private fun answer(payload: String) {
        val message = JsonParser.parseString(payload).asJsonObject
        val id = message.get("id").asString
        val js = try {
            val request = JsonParser.parseString(message.get("request").asString).asJsonObject
            if (request.get("kind")?.asString == "ready") markReady(id.substringBefore('.').toInt())
            val result = onRequest(request)
            "window.__codeScopeResolve('$id', true, ${gson.toJson(gson.toJson(result))})"
        } catch (e: Throwable) {
            log.debug("requisição falhou: $payload", e)
            "window.__codeScopeResolve('$id', false, ${gson.toJson(e.message ?: e.toString())})"
        }
        run(js)
    }

    fun run(js: String) = browser.cefBrowser.executeJavaScript(js, browser.cefBrowser.url, 0)

    /**
     * Liga window.__codeScopeSend ao JBCefJSQuery, com respostas por id. Vai no <head>, antes do painel.
     * O id leva o número da página: a resposta que chega depois de ela sair não serve a um pedido da nova.
     */
    private fun bridgeScript() = """
        window.__csPending = {}; window.__csNext = 1;
        window.__codeScopeSend = function (request, ok, fail) {
          var id = '$loads.' + window.__csNext++;
          window.__csPending[id] = [ok, fail];
          var payload = JSON.stringify({ id: id, request: request });
          ${query.inject("payload")}
        };
        window.__codeScopeResolve = function (id, ok, text) {
          var p = window.__csPending[id];
          delete window.__csPending[id];
          if (p) ok ? p[0](text) : p[1](0, text);
        };
    """.trimIndent()

    /** Uma das páginas de jetbrains/bundle-panel.ts, no idioma escolhido. */
    fun resource(name: String): String {
        val language = if (inPortuguese()) "pt" else "en"
        return javaClass.getResourceAsStream("/codescope/$name-$language.html")!!.bufferedReader().readText()
    }

    private fun html(): String {
        return resource("panel").replace("<head>", "<head>\n<script>${bridgeScript()}</script>")
            .replace("style=\"/*theme*/\"", "style=\"${Theme.inlineStyle()}\"")
            .replace("<body", "<body class=\"${Theme.bodyClass()}\"")
    }

    override fun dispose() {
        disposed = true
    }
}

private fun <T> MutableList<T>.splice(): List<T> = toList().also { clear() }
