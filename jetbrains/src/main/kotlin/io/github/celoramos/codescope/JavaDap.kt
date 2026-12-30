package io.github.celoramos.codescope

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.intellij.debugger.engine.DebugProcessImpl
import com.intellij.debugger.engine.JavaValue
import com.intellij.debugger.engine.SuspendContextImpl
import com.intellij.debugger.engine.events.SuspendContextCommandImpl
import com.intellij.debugger.jdi.StackFrameProxyImpl
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.xdebugger.XDebugSession
import com.intellij.xdebugger.XDebuggerManager
import com.intellij.xdebugger.breakpoints.XLineBreakpoint
import com.intellij.xdebugger.evaluation.XDebuggerEvaluator
import com.intellij.xdebugger.frame.XValue
import com.sun.jdi.ArrayReference
import com.sun.jdi.ObjectReference
import com.sun.jdi.PrimitiveValue
import com.sun.jdi.StringReference
import com.sun.jdi.Value
import com.sun.jdi.event.ExceptionEvent
import com.sun.jdi.event.StepEvent
import com.sun.jdi.request.StepRequest
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/*
 * Responde as requisições do Debug Adapter Protocol que o coletor do Code
 * Scope faz (threads, stackTrace, scopes, variables, evaluate, exceptionInfo)
 * lendo o depurador de Java da IDE. Vale para uma parada: cada parada ganha
 * um JavaDap novo, e os variablesReference só valem dentro dela.
 */
class JavaDap(
    private val project: Project,
    private val session: XDebugSession,
    private val process: DebugProcessImpl,
    private val context: SuspendContextImpl,
) {
    private sealed interface Node
    private class Locals(val frame: Int) : Node
    private class Children(val obj: ObjectReference, val expr: String?) : Node
    private class EntryNode(val entry: Entry, val expr: String?) : Node

    private val nodes = mutableListOf<Node>()
    private fun ref(node: Node): Int {
        nodes.add(node)
        return nodes.size
    }

    /**
     * "breakpoint" quando o programa correu até um: o painel avisa quando o F9 pulou várias linhas. O F8 que cai numa
     * linha com breakpoint chega com os dois eventos juntos, e é um passo como os outros.
     */
    fun reason(): String = jdi {
        when {
            exceptionEvent() != null -> "exception"
            context.eventSet?.any { it is StepEvent } == true -> "step"
            atBreakpoint() -> "breakpoint"
            else -> "step"
        }
    }

    /** Foi um F7 ou um F8, que param na linha seguinte. O Shift+F8 e o F9 podem ter passado por várias. */
    fun stepped(): Boolean = jdi {
        context.eventSet?.any { (it.request() as? StepRequest)?.depth() in setOf(StepRequest.STEP_INTO, StepRequest.STEP_OVER) } == true
    }

    /** A thread que parou: o painel só compara um passo com os da mesma. */
    fun thread(): Long? = jdi { context.thread?.threadReference?.uniqueID() }

    private fun atBreakpoint(): Boolean = ReadAction.computeBlocking<Boolean, Throwable> {
        val position = session.currentPosition ?: return@computeBlocking false
        XDebuggerManager.getInstance(project).breakpointManager.allBreakpoints.any {
            val line = it as? XLineBreakpoint<*>
            line != null && line.fileUrl == position.file.url && line.line == position.line
        }
    }

    fun handle(command: String, args: JsonObject?): JsonElement = when (command) {
        "threads" -> obj("threads" to JsonArray().apply { add(obj("id" to 1, "name" to "main")) })
        "stackTrace" -> jdi { stackTrace(args?.get("startFrame")?.asInt ?: 0, args?.get("levels")?.asInt ?: 20) }
        "scopes" -> {
            val frameId = args?.get("frameId")?.asInt ?: 1
            obj("scopes" to JsonArray().apply { add(obj("name" to "Local", "variablesReference" to ref(Locals(frameId - 1)), "expensive" to false)) })
        }
        "variables" -> jdi {
            val start = args?.get("start")?.asInt ?: 0
            val count = args?.get("count")?.asInt ?: 0
            obj("variables" to variables(args?.get("variablesReference")?.asInt ?: 0, start, count))
        }
        "evaluate" -> evaluate(args?.get("expression")?.asString.orEmpty())
        "exceptionInfo" -> jdi { exceptionInfo() }
        else -> throw IllegalArgumentException("requisição não suportada: $command")
    }

    private fun frames(): List<StackFrameProxyImpl> = context.thread?.frames().orEmpty()

    /** Os quadros pedidos, com o total: a recursão funda passa dos primeiros, e o painel precisa contar todos. */
    private fun stackTrace(start: Int, levels: Int): JsonObject {
        val list = JsonArray()
        val all = frames()
        all.asSequence().drop(start).take(levels).forEachIndexed { k, frame ->
            val i = start + k
            val location = frame.location()
            val method = location.method()
            val args = method.argumentTypeNames().joinToString(",") { simpleName(it) }
            val name = "${simpleName(location.declaringType().name())}.${method.name()}($args)"
            val file = ReadAction.computeBlocking<com.intellij.openapi.vfs.VirtualFile?, Throwable> {
                process.positionManager.getSourcePosition(location)?.file?.virtualFile
            }
            val inProject = file != null && ReadAction.computeBlocking<Boolean, Throwable> {
                ProjectFileIndex.getInstance(project).isInContent(file) || process.processHandler?.getUserData(PROGRAM)?.contains(file) == true
            }
            val source = JsonObject().apply {
                file?.let {
                    addProperty("name", it.name)
                    addProperty("path", it.path)
                }
            }
            val f = obj("id" to i + 1, "name" to name, "line" to location.lineNumber(), "column" to 1, "source" to source)
            // Código do JDK e de bibliotecas: o coletor para a pilha de chamadas aqui.
            if (!inProject) f.addProperty("presentationHint", "subtle")
            list.add(f)
        }
        return obj("stackFrames" to list, "totalFrames" to all.size)
    }

    private fun variables(reference: Int, start: Int, count: Int): JsonArray {
        val out = JsonArray()
        when (val node = nodes.getOrNull(reference - 1)) {
            is Locals -> {
                val frame = frames().getOrNull(node.frame) ?: return out
                for (local in frame.visibleVariables()) {
                    out.add(variable(local.name(), frame.getValue(local), local.typeName(), local.name()))
                }
                frame.thisObject()?.let { out.add(variable("this", it, null, "this")) }
            }
            is Children -> children(node, start, count).forEach(out::add)
            is EntryNode -> {
                out.add(variable("key", node.entry.key, null, null))
                out.add(variable("value", node.entry.value, null, null))
            }
            null -> {}
        }
        return out
    }

    private fun children(node: Children, start: Int, count: Int): List<JsonObject> {
        val obj = node.obj
        fun page(size: Int) = start until (if (count > 0) minOf(size, start + count) else size)
        if (obj is ArrayReference) {
            val range = page(obj.length())
            if (range.isEmpty()) return emptyList()
            val values = obj.getValues(range.first, range.last - range.first + 1)
            return range.mapIndexed { k, i -> variable("$i", values[k], null, node.expr?.let { "$it[$i]" }) }
        }
        mapEntries(obj)?.let { entries ->
            return page(entries.size).map { i -> entryVariable("$i", entries[i], obj, null) }
        }
        collectionItems(obj)?.let { items ->
            return page(items.size).map { i -> variable("$i", items[i], null, node.expr?.let { "$it.get($i)" }) }
        }
        return obj.referenceType().allFields().filterNot { it.isStatic }.map { f ->
            variable(f.name(), obj.getValue(f), f.typeName(), node.expr?.let { "$it.${f.name()}" })
        }
    }

    /** 'HashMap$Node@44 "sol":"1"'. A entrada de um Map.of não tem objeto próprio, e fica com o número do dicionário. */
    private fun entryVariable(name: String, e: Entry, owner: ObjectReference, expr: String?): JsonObject {
        val type = e.node?.let { simpleName(it.referenceType().name()) } ?: "Map\$Entry"
        return obj(
            "name" to name,
            "evaluateName" to expr,
            "value" to "$type@${(e.node ?: owner).uniqueID()} ${shortText(e.key)}:${shortText(e.value)}",
            "type" to type,
            "variablesReference" to ref(EntryNode(e, null)),
            "indexedVariables" to 0,
            "namedVariables" to 2,
        )
    }

    /** Uma variável no formato do Java Debugger do VS Code. */
    private fun variable(name: String, value: Value?, declared: String?, expr: String?): JsonObject {
        // O "e" do for (Map.Entry e : mapa.entrySet()): os campos internos do nó não são do programa.
        (value as? ObjectReference)?.let { node -> mapEntry(node)?.let { return entryVariable(name, it, node, expr) } }
        val v = JsonObject()
        v.addProperty("name", name)
        expr?.let { v.addProperty("evaluateName", it) }
        var reference = 0
        var indexed = 0
        val text: String = when (value) {
            null -> "null"
            is PrimitiveValue -> primitiveText(value)
            is StringReference -> "\"${value.value()}\""
            is ArrayReference -> {
                indexed = value.length()
                if (indexed > 0) reference = ref(Children(value, expr))
                val type = simpleName(value.referenceType().name())
                type.replaceFirst("[]", "[$indexed]") + "@${value.uniqueID()}"
            }
            is ObjectReference -> {
                val box = unboxed(value)
                val size = when {
                    box != null -> null
                    isMap(value) -> mapEntries(value)?.size
                    isCollection(value) -> collectionItems(value)?.size
                    else -> null
                }
                when {
                    box != null -> primitiveText(box)
                    size != null -> {
                        indexed = size
                        if (size > 0) reference = ref(Children(value, expr))
                        "${simpleName(value.referenceType().name())}@${value.uniqueID()} size=$size"
                    }
                    else -> {
                        reference = ref(Children(value, expr))
                        "${simpleName(value.referenceType().name())}@${value.uniqueID()}"
                    }
                }
            }
            else -> value.toString()
        }
        v.addProperty("value", text)
        typeName(value, declared)?.let { v.addProperty("type", it) }
        v.addProperty("variablesReference", reference)
        v.addProperty("indexedVariables", indexed)
        v.addProperty("namedVariables", 0)
        return v
    }

    /** Avalia no quadro atual com o avaliador da IDE (o mesmo do Evaluate Expression). */
    private fun evaluate(expression: String): JsonObject {
        val evaluator: XDebuggerEvaluator = session.currentStackFrame?.evaluator
            ?: throw IllegalStateException("sem quadro para avaliar")
        val future = CompletableFuture<XValue>()
        evaluator.evaluate(expression, object : XDebuggerEvaluator.XEvaluationCallback {
            override fun evaluated(result: XValue) { future.complete(result) }
            override fun errorOccurred(errorMessage: String) { future.completeExceptionally(IllegalStateException(errorMessage)) }
        }, null)
        val result = future.get(15, TimeUnit.SECONDS)
        val value = (result as? JavaValue)?.descriptor?.value
        // O tipo e o tamanho vão junto: sem eles, o painel não sabe ler o static String nem o static List.
        return jdi { variable("", value, null, null).apply { add("result", remove("value")) } }
    }

    private fun exceptionEvent(): ExceptionEvent? =
        context.eventSet?.firstOrNull { it is ExceptionEvent } as? ExceptionEvent

    private fun exceptionInfo(): JsonObject {
        val exception = exceptionEvent()?.exception() ?: return JsonObject()
        val type = exception.referenceType().name()
        val message = exception.referenceType().fieldByName("detailMessage")
            ?.let { exception.getValue(it) as? StringReference }?.value()
        return obj(
            "exceptionId" to type,
            "description" to (message ?: ""),
            "details" to obj("fullTypeName" to type, "message" to (message ?: "")),
        )
    }

    /**
     * Roda na thread do depurador, a única onde a JDI pode ser lida. O comando é o que espera a parada: enquanto
     * a IDE executa um toString do programa para mostrar uma variável, a thread do programa está andando, e um
     * comando comum entraria no meio e falharia com "Couldn't evaluate expression after 'Pause Program'".
     */
    private fun <T> jdi(block: () -> T): T {
        val future = CompletableFuture<T>()
        process.managerThread.schedule(object : SuspendContextCommandImpl(context) {
            override fun contextAction(suspendContext: SuspendContextImpl) {
                try {
                    future.complete(block())
                } catch (e: Throwable) {
                    future.completeExceptionally(e)
                }
            }

            override fun commandCancelled() {
                future.completeExceptionally(IllegalStateException("a parada acabou"))
            }
        })
        return future.get(30, TimeUnit.SECONDS)
    }
}

fun obj(vararg pairs: Pair<String, Any?>): JsonObject = JsonObject().apply {
    for ((k, v) in pairs) when (v) {
        null -> {}
        is JsonElement -> add(k, v)
        is Number -> addProperty(k, v)
        is Boolean -> addProperty(k, v)
        else -> addProperty(k, v.toString())
    }
}
