import * as vscode from 'vscode';
import type { Snapshot } from './model/snapshot';
import type { LessonLanguage } from './model/trail';
import { registerSamples } from './samples';
import { ScopeController } from './scopeController';
import { ScopeViewProvider, type FromWebview, type ToWebview } from './webview/scopeViewProvider';

/** O que activate devolve. Só os testes de integração usam. */
export interface CodeScopeApi {
  snapshots(): Snapshot[];
  lastRaw(): unknown;
  panelVisible(): boolean;
  /** Paradas lidas até agora, com passo publicado ou não. */
  stopsRead(): number;
  /** Clica num botão do painel. */
  click(msg: FromWebview): void;
  onPost: vscode.Event<ToWebview>;
  openLesson(language: LessonLanguage, index: number): Promise<void>;
  /** O que "Salvar página" grava, sem perguntar onde. */
  page(): Promise<string>;
  /** O último erro ao montar um passo, com a pilha: o log não aparece no CI. */
  lastError(): string | undefined;
}

export function activate(context: vscode.ExtensionContext): CodeScopeApi {
  const log = vscode.window.createOutputChannel('Code Scope', { log: true });
  const provider = new ScopeViewProvider(context.extensionUri);
  const controller = new ScopeController(context, provider, log);
  context.subscriptions.push(
    log,
    vscode.window.registerWebviewViewProvider(ScopeViewProvider.viewId, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    controller,
    registerSamples(context),
  );
  return {
    snapshots: () => controller.history.all(),
    lastRaw: () => controller.lastRaw,
    panelVisible: () => provider.visible,
    stopsRead: () => controller.stopsRead,
    click: (msg) => provider.request(msg),
    onPost: provider.onPost,
    openLesson: (language, index) => controller.trail.open(language, index),
    page: () => controller.page(),
    lastError: () => controller.lastError,
  };
}

export function deactivate() {}
