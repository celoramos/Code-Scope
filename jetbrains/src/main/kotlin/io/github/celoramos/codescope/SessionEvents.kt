package io.github.celoramos.codescope

import com.intellij.execution.process.ProcessEvent
import com.intellij.execution.process.ProcessListener
import com.intellij.execution.process.ProcessOutputType
import com.intellij.openapi.util.Key
import com.intellij.util.concurrency.AppExecutorUtil
import com.intellij.xdebugger.XDebugProcess
import com.intellij.xdebugger.XDebugSession
import com.intellij.xdebugger.XDebugSessionListener
import java.util.concurrent.TimeUnit

/** Um programa que escreve sem parar manda só o fim de cada pedaço. */
private const val MAX_OUTPUT = 8_000

/**
 * O que acontece numa sessão de debug, na ordem em que o painel precisa saber: as paradas, o que o programa
 * escreveu até cada uma e o fim. Cada aviso sai de uma thread diferente da IDE; a fila do serviço os alinha.
 */
class SessionEvents(private val service: CodeScopeService, debug: XDebugProcess) : XDebugSessionListener, ProcessListener {
    val session: XDebugSession = debug.session
    // Pelo debug, e não pela sessão: quando este aviso chega, ela ainda não sabe qual é o processo.
    private val process = debug.processHandler
    private val written = linkedMapOf<String, StringBuilder>()
    private var flushing = false

    fun listen() {
        session.addSessionListener(this)
        process.addProcessListener(this)
    }

    override fun sessionPaused() = service.paused(this)
    override fun sessionResumed() = service.resumed(this)

    override fun sessionStopped() = service.queue.execute {
        // O programa ainda está saindo: espera o resto da saída e o código com que ele terminou.
        process.waitFor(3_000)
        service.stopped(this, process.exitCode)
    }

    override fun onTextAvailable(event: ProcessEvent, outputType: Key<*>) {
        val category = if (ProcessOutputType.isStdout(outputType)) "stdout" else if (ProcessOutputType.isStderr(outputType)) "stderr" else return
        synchronized(written) {
            val text = written.getOrPut(category) { StringBuilder() }.append(event.text)
            if (text.length > MAX_OUTPUT) text.delete(0, text.length - MAX_OUTPUT)
            if (flushing) return
            flushing = true
        }
        AppExecutorUtil.getAppScheduledExecutorService().schedule({ service.queue.execute { service.written(this) } }, 30, TimeUnit.MILLISECONDS)
    }

    /** O que o programa escreveu desde a última vez. */
    fun takeOutput(): List<Pair<String, String>> = synchronized(written) {
        flushing = false
        written.map { it.key to it.value.toString() }.also { written.clear() }
    }

    /** Uma linha para o programa que lê do teclado. */
    fun type(line: String) {
        val input = process.processInput ?: return
        input.write((line + "\n").toByteArray())
        input.flush()
    }
}
