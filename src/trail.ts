import * as vscode from 'vscode';
import { uiLanguage } from './config';
import type { Frame } from './model/frame';
import { LESSON_LANGUAGES, doneKey, lessonAt, lessonFile, lessonsOf, trailView, type LessonLanguage, type TrailProgress } from './model/trail';
import type { ToWebview } from './webview/scopeViewProvider';
import { sampleStrings, trailStrings } from './webview/strings';

/*
 * "Primeiros passos" no editor: cada lição é um arquivo de verdade, guardado na pasta da extensão, que a
 * pessoa muda e roda. O progresso fica no VS Code, e o arquivo que ela mudou nunca é trocado sem ela pedir.
 */

const KEY = 'codeScope.trail';
const LABEL: Record<LessonLanguage, string> = { python: 'Python', javascript: 'JavaScript', java: 'Java' };

export interface TrailHost {
  /** O programa que está no editor, mesmo com o foco no painel. */
  programFile(): string | undefined;
  /** Uma lição nova começa com o painel limpo. */
  clear(): Promise<void>;
  reveal(): Promise<void>;
  post(msg: ToWebview): void;
}

export class Trail {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly host: TrailHost,
  ) {}

  private get progress(): TrailProgress {
    return this.context.globalState.get<TrailProgress>(KEY) ?? { done: [] };
  }

  send() {
    this.host.post({ type: 'trail', trail: trailView(this.progress, this.host.programFile(), uiLanguage()) });
  }

  /** O passo desenhado cumpriu o desafio da lição? */
  async shown(frame: Frame) {
    const place = lessonAt(frame.snapshot.file);
    if (!place || frame.exercise?.doneAt === undefined) return;
    const key = doneKey(place.language, place.index);
    const progress = this.progress;
    if (progress.done.includes(key)) return;
    await this.context.globalState.update(KEY, { ...progress, done: [...progress.done, key] });
    this.send();
  }

  async go(where: 'next' | 'list' | 'restore') {
    const place = lessonAt(this.host.programFile());
    if (where === 'restore') {
      if (place) await this.restore();
      return;
    }
    const language = place?.language ?? this.progress.language ?? (await this.pickLanguage());
    if (!language) return;
    if (where === 'list') {
      await this.list(language);
      return;
    }
    const next = trailView({ ...this.progress, language }, this.host.programFile(), uiLanguage()).next;
    if (next) await this.open(language, next.n - 1);
    else await this.list(language);
  }

  private async pickLanguage(): Promise<LessonLanguage | undefined> {
    const t = trailStrings(uiLanguage());
    const needs = sampleStrings(uiLanguage()).debugger;
    const pick = await vscode.window.showQuickPick(
      LESSON_LANGUAGES.map((id) => ({ id, label: LABEL[id], description: needs[id] })),
      { title: t.pickLanguage, placeHolder: t.pickLanguage },
    );
    return pick?.id;
  }

  private async list(language: LessonLanguage) {
    const ui = uiLanguage();
    const t = trailStrings(ui);
    const { done } = this.progress;
    const pick = await vscode.window.showQuickPick(
      [
        ...lessonsOf(language).map((l, k) => ({ index: k, label: `${k + 1}. ${l.title[ui]}`, description: done.includes(doneKey(language, k)) ? t.done : '' })),
        { index: -1, label: t.change, description: LABEL[language] },
      ],
      { title: `${t.lessons}: ${LABEL[language]}`, placeHolder: t.lessons },
    );
    if (!pick) return;
    if (pick.index >= 0) return this.open(language, pick.index);
    const other = await this.pickLanguage();
    if (other) await this.list(other);
  }

  async open(language: LessonLanguage, index: number) {
    const { folder, name, source } = lessonFile(language, index, uiLanguage());
    // O VS Code entrega esta pasta como "vscode-userdata:", que o debugger não abre: aqui vai o caminho do disco.
    const dir = vscode.Uri.joinPath(vscode.Uri.file(this.context.globalStorageUri.fsPath), 'primeiros-passos', folder);
    const file = vscode.Uri.joinPath(dir, name);
    const exists = await vscode.workspace.fs.stat(file).then(() => true, () => false);
    if (!exists) {
      await vscode.workspace.fs.createDirectory(dir);
      await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(source));
    }
    await this.context.globalState.update(KEY, { ...this.progress, language });
    await this.host.clear();
    await vscode.window.showTextDocument(file, { preview: false });
    this.send();
    await this.host.reveal();
  }

  /** O arquivo da lição volta ao que era: quem apagou algo sem querer recomeça dali. */
  private async restore() {
    const t = trailStrings(uiLanguage());
    const file = this.host.programFile();
    const place = lessonAt(file);
    if (!file || !place) return;
    const yes = await vscode.window.showWarningMessage(t.restore, { modal: true }, t.restoreYes);
    if (yes !== t.restoreYes) return;
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), lessonFile(place.language, place.index, place.ui).source);
    await vscode.workspace.applyEdit(edit);
    await doc.save();
    await this.host.clear();
  }
}
