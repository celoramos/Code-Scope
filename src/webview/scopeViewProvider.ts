import * as vscode from 'vscode';
import { uiLanguage, type AnimationSpeed } from '../config';
import type { Frame } from '../model/frame';
import type { Language } from '../model/messages';
import type { OutputView } from '../model/output';
import type { BrokenView } from '../model/syntaxErrors';
import type { TrailView } from '../model/trail';
import { panelHtml } from './html';
import { fileSaved } from './strings';

/** Mensagens que a extensão envia para o painel. */
export type ToWebview =
  | { type: 'render'; frame: Frame }
  | { type: 'session'; state: 'idle' | 'running' | 'ended' }
  | { type: 'settings'; animationSpeed: AnimationSpeed }
  | { type: 'reset' }
  | { type: 'error'; text: string }
  /** O que os botões de rodar e andar podem fazer agora. run: o arquivo que começaria; page: dá para salvar a página. */
  | { type: 'controls'; run?: string; live: boolean; playing: boolean; starting?: boolean; page?: boolean; slow?: boolean }
  /** O programa nem começou: um erro de digitação no código. */
  | { type: 'broken'; problem: BrokenView }
  /** O programa está parado esperando alguém digitar. */
  | { type: 'waiting'; on: boolean; question?: string; canType?: boolean }
  /** Saída que chegou depois da parada: só a tela do programa muda. */
  | { type: 'output'; output?: OutputView }
  /** Os "Primeiros passos": o progresso e a lição aberta no editor. */
  | { type: 'trail'; trail: TrailView }
  /** Nenhum passo combina com a busca. */
  | { type: 'find-miss'; query: string }
  /** O arquivo aberto precisa de um debugger que não está instalado. */
  | { type: 'debugger'; missing?: { id: string; label: string } };

/** Mensagens que o painel envia para a extensão. */
export type FromWebview =
  | { type: 'ready' }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'goto'; step: number }
  /** Começa o arquivo aberto, já parado na primeira linha. */
  | { type: 'run' }
  /** Próxima linha: no histórico, enquanto houver passo à frente; depois, no programa. */
  | { type: 'next' }
  | { type: 'step-into' }
  /** Liga e desliga o andar sozinho. */
  | { type: 'play' }
  /** A resposta para o programa que espera alguém digitar. */
  | { type: 'type'; text: string }
  /** Próxima lição, a lista de lições ou o arquivo da lição como era. */
  | { type: 'trail'; go: 'next' | 'list' | 'restore' }
  /** Depois do palpite, o foco volta ao editor para o F10 funcionar. */
  | { type: 'focus-editor' }
  /** O painel quer o CSS para montar a imagem do passo. */
  | { type: 'export-css' }
  /** Imagem do passo pronta, em PNG base64. */
  | { type: 'save-image'; data: string; step: number }
  /** A execução em GIF, em base64. */
  | { type: 'save-gif'; data: string }
  | { type: 'save-session' }
  /** A execução numa página que abre em qualquer navegador. */
  | { type: 'save-page' }
  /** Abre uma sessão salva; com compare, ela só entra na comparação. */
  | { type: 'open-session'; compare: boolean }
  | { type: 'compare-close' }
  /** Abre no navegador a página de abrir uma issue. */
  | { type: 'feedback' }
  /** A pessoa trocou o idioma no painel. */
  | { type: 'language'; language: Language }
  | { type: 'install-debugger'; id: string }
  /** Próximo (dir 1) ou anterior (dir -1) passo que combina com a busca. */
  | { type: 'find'; query: string; dir: 1 | -1 };

/** Respostas que só o painel que perguntou recebe. */
type Reply = { type: 'css'; text: string };

export class ScopeViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'codeScope.panel';
  readonly viewId = ScopeViewProvider.viewId;

  private view?: vscode.WebviewView;
  /** Modo apresentação: o mesmo painel, grande, na área do editor. */
  private presentation?: vscode.WebviewPanel;

  get visible(): boolean {
    return (this.view?.visible ?? false) || (this.presentation?.visible ?? false);
  }
  private readonly messages = new vscode.EventEmitter<FromWebview>();
  /** O painel avisa "ready" ao carregar; quem escuta reenvia o estado atual. */
  readonly onMessage = this.messages.event;

  private readonly posted = new vscode.EventEmitter<ToWebview>();
  /** Tudo o que vai para o painel; os testes de integração olham por aqui. */
  readonly onPost = this.posted.event;

  constructor(private readonly extensionUri: vscode.Uri) {}

  /** O script do painel, empacotado de media/src pelo esbuild.js. */
  private get dist() {
    return vscode.Uri.joinPath(this.extensionUri, 'dist');
  }

  private get media() {
    return vscode.Uri.joinPath(this.extensionUri, 'media');
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.media, this.dist] };
    view.webview.html = this.html(view.webview, false);
    view.webview.onDidReceiveMessage((msg: FromWebview) => this.receive(view.webview, msg));
    view.onDidDispose(() => (this.view = undefined));
  }

  /** Abre (ou traz para a frente) o modo apresentação ao lado do código. */
  openPresentation() {
    if (this.presentation) {
      this.presentation.reveal(vscode.ViewColumn.Beside);
      return;
    }
    const panel = vscode.window.createWebviewPanel('codeScope.presentation', 'Code Scope', vscode.ViewColumn.Beside, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [this.media, this.dist],
    });
    panel.iconPath = vscode.Uri.joinPath(this.media, 'icon.svg');
    panel.webview.html = this.html(panel.webview, true);
    panel.webview.onDidReceiveMessage((msg: FromWebview) => this.receive(panel.webview, msg));
    panel.onDidDispose(() => (this.presentation = undefined));
    this.presentation = panel;
  }

  /** O idioma mudou: a página é montada de novo, avisa "ready" e recebe o estado atual. */
  reload() {
    if (this.view) this.view.webview.html = this.html(this.view.webview, false);
    if (this.presentation) this.presentation.webview.html = this.html(this.presentation.webview, true);
  }

  post(msg: ToWebview) {
    this.posted.fire(msg);
    void this.view?.webview.postMessage(msg);
    void this.presentation?.webview.postMessage(msg);
  }

  /** O texto de um arquivo de dist/. */
  async bundled(name: string): Promise<string> {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(this.dist, name)));
  }

  /** Um pedido como se viesse do painel, para os testes de integração. */
  request(msg: FromWebview) {
    this.messages.fire(msg);
  }

  /** Pedidos da imagem ficam aqui; o resto vai para o controlador. */
  private receive(webview: vscode.Webview, msg: FromWebview) {
    if (msg.type === 'export-css') void this.sendCss(webview);
    else if (msg.type === 'save-image') void saveFile(Buffer.from(msg.data, 'base64'), `code-scope-passo-${msg.step}.png`, { PNG: ['png'] });
    else if (msg.type === 'save-gif') void saveFile(Buffer.from(msg.data, 'base64'), 'code-scope.gif', { GIF: ['gif'] });
    else this.messages.fire(msg);
  }

  private async sendCss(webview: vscode.Webview) {
    const reply: Reply = { type: 'css', text: await this.bundled('main.css') };
    void webview.postMessage(reply);
  }

  private html(webview: vscode.Webview, present: boolean): string {
    return panelHtml({
      cspSource: webview.cspSource,
      cssUri: webview.asWebviewUri(vscode.Uri.joinPath(this.dist, 'main.css')).toString(),
      jsUri: webview.asWebviewUri(vscode.Uri.joinPath(this.dist, 'webview.js')).toString(),
      nonce: makeNonce(),
      present,
      language: uiLanguage(),
    });
  }
}

/** Pergunta onde salvar e grava o arquivo. */
export async function saveFile(bytes: Uint8Array, name: string, filters: Record<string, string[]>) {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const target = await vscode.window.showSaveDialog({
    defaultUri: folder ? vscode.Uri.joinPath(folder, name) : vscode.Uri.file(name),
    filters,
  });
  if (!target) return;
  await vscode.workspace.fs.writeFile(target, bytes);
  void vscode.window.showInformationMessage(fileSaved(uiLanguage(), target.fsPath));
}

function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}
