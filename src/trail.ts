import * as vscode from 'vscode';
import { uiLanguage } from './config';
import { LessonTrail, type LessonHost } from './core/lessonTrail';
import { LESSON_LANGUAGES, type TrailProgress } from './model/trail';
import { sampleStrings } from './webview/strings';

/* "Primeiros passos" no VS Code: as lições ficam na pasta da extensão, e o progresso, no estado global. */

const KEY = 'codeScope.trail';

export function editorTrail(context: vscode.ExtensionContext, panel: Pick<LessonHost, 'programFile' | 'clear' | 'reveal' | 'post'>): LessonTrail {
  return new LessonTrail({
    ...panel,
    languages: LESSON_LANGUAGES,
    language: uiLanguage,
    needs: (id) => sampleStrings(uiLanguage()).debugger[id],
    progress: () => context.globalState.get<TrailProgress>(KEY) ?? { done: [] },
    save: async (progress) => context.globalState.update(KEY, progress),
    pick: async (title, items) => {
      const picked = await vscode.window.showQuickPick(items.map((item, index) => ({ ...item, index })), { title, placeHolder: title });
      return picked?.index;
    },
    confirm: async (text, yes) => (await vscode.window.showWarningMessage(text, { modal: true }, yes)) === yes,
    open: async ({ folder, name, source }) => {
      // O VS Code entrega esta pasta como "vscode-userdata:", que o debugger não abre: aqui vai o caminho do disco.
      const dir = vscode.Uri.joinPath(vscode.Uri.file(context.globalStorageUri.fsPath), 'primeiros-passos', folder);
      const file = vscode.Uri.joinPath(dir, name);
      const exists = await vscode.workspace.fs.stat(file).then(() => true, () => false);
      if (!exists) {
        await vscode.workspace.fs.createDirectory(dir);
        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(source));
      }
      await vscode.window.showTextDocument(file, { preview: false });
    },
    restore: async (file, source) => {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      const edit = new vscode.WorkspaceEdit();
      edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), source);
      await vscode.workspace.applyEdit(edit);
      await doc.save();
    },
  });
}
