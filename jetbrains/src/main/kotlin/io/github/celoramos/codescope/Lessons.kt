package io.github.celoramos.codescope

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.PathManager
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileEditor.impl.NonProjectFileWritingAccessExtension
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.MessageDialogBuilder
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.openapi.ui.popup.JBPopupListener
import com.intellij.openapi.ui.popup.LightweightWindowEvent
import com.intellij.openapi.util.io.FileUtil
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.ColoredListCellRenderer
import com.intellij.ui.SimpleTextAttributes
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CompletableFuture
import javax.swing.JList

/* O que a trilha "Primeiros passos" (src/core/lessonTrail.ts) pede à IDE: abrir arquivos, escolher e confirmar. */

/** As lições são da pessoa, e não de um projeto: ficam junto das configurações da IDE. */
private val lessonsRoot: Path get() = PathManager.getConfigDir().resolve("code-scope").resolve("primeiros-passos")

/** Cria a lição, se ainda não existe, e a abre: o que a pessoa já mudou fica como está. */
fun openLesson(project: Project, folder: String, name: String, source: String) {
    require(listOf(folder, name).all { it.matches(Regex("[\\w.-]+")) && ".." !in it }) { "$folder/$name" }
    val path = lessonsRoot.resolve(folder).resolve(name)
    if (!Files.exists(path)) {
        Files.createDirectories(path.parent)
        Files.writeString(path, source)
    }
    openAt(project, path.toString(), null)
}

/** Abre o arquivo; com a linha (a partir de 1), o cursor fica no fim dela. */
fun openAt(project: Project, path: String, line: Int?) {
    val file = LocalFileSystem.getInstance().refreshAndFindFileByPath(FileUtil.toSystemIndependentName(path)) ?: error(path)
    ApplicationManager.getApplication().invokeAndWait {
        val offset = line?.let { n -> FileDocumentManager.getInstance().getDocument(file)?.takeIf { n in 1..it.lineCount }?.getLineEndOffset(n - 1) }
        OpenFileDescriptor(project, file, offset ?: -1).navigate(true)
    }
}

/** Troca o texto inteiro, e o Ctrl+Z traz de volta o que a pessoa tinha. */
fun replaceText(project: Project, path: String, source: String) {
    val file = LocalFileSystem.getInstance().refreshAndFindFileByPath(FileUtil.toSystemIndependentName(path)) ?: error(path)
    ApplicationManager.getApplication().invokeAndWait {
        val document = FileDocumentManager.getInstance().getDocument(file) ?: return@invokeAndWait
        WriteCommandAction.runWriteCommandAction(project) { document.setText(source.replace("\r\n", "\n")) }
        FileDocumentManager.getInstance().saveDocument(document)
    }
}

/** A posição escolhida, ou null se a pessoa fechou a lista. Espera por ela: chamar fora da thread da interface. */
fun pick(project: Project, title: String, items: List<Pair<String, String?>>): Int? {
    val answer = CompletableFuture<Int?>()
    ApplicationManager.getApplication().invokeLater {
        val popup = JBPopupFactory.getInstance().createPopupChooserBuilder(items.indices.toList())
            .setTitle(title)
            .setRenderer(object : ColoredListCellRenderer<Int>() {
                override fun customizeCellRenderer(list: JList<out Int>, value: Int, index: Int, selected: Boolean, hasFocus: Boolean) {
                    val (label, description) = items[value]
                    append(label)
                    description?.let { append("  $it", SimpleTextAttributes.GRAYED_ATTRIBUTES) }
                }
            })
            .setItemChosenCallback { answer.complete(it) }
            .createPopup()
        popup.addListener(object : JBPopupListener {
            override fun onClosed(event: LightweightWindowEvent) {
                if (!event.isOk) answer.complete(null)
            }
        })
        popup.showCenteredInCurrentWindow(project)
    }
    return answer.get()
}

fun confirm(project: Project, text: String, yes: String): Boolean {
    var answer = false
    ApplicationManager.getApplication().invokeAndWait { answer = MessageDialogBuilder.yesNo("Code Scope", text).yesText(yes).ask(project) }
    return answer
}

/** As lições ficam fora do projeto, e a IDE perguntaria se pode mesmo editar cada uma. */
class LessonAccess : NonProjectFileWritingAccessExtension {
    override fun isWritable(file: VirtualFile) = file.isInLocalFileSystem && file.toNioPath().startsWith(lessonsRoot)
}
