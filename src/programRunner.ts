import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings, uiLanguage } from './config';
import { blockingJava, findProblem } from './core/brokenProgram';
import { rustWrote } from './core/compiled';
import { ProgramPanel } from './core/programPanel';
import { listenDart } from './core/dartScreen';
import { nextOutside, onDisk, outsideProgram, sameRun } from './core/programPhase';
import { canRun, withoutDisassembly, withoutFolder } from './core/runConfig';
import { seenEditor } from './core/seenEditor';
import { missingDebugger } from './debuggers';
import type { History } from './model/history';
import type { Snapshot } from './model/snapshot';
import { explainFailed, explainMissingTool } from './model/missingTools';
import { explainBlocked, explainSyntax, explainTwin, explainWaiting, javaProblem, nodeProblem, placed, samePath, stopsJava, type SyntaxProblem } from './model/syntaxErrors';
import { closeOpening, dartError, dartMissing, openProgram, removeBreakpoint, type NotOpened, type Opening } from './programOpener';
import type { FromWebview, ToWebview } from './webview/scopeViewProvider';
import { runStrings } from './webview/strings';

/*
 * O "Ver rodando" no VS Code: abre o arquivo do editor parado na primeira linha e explica o programa que
 * não começou. Andar, tocar devagar, a tela do programa e o input() são de core/programPanel.ts.
 */

export interface RunnerHost {
  readonly history: History;
  readonly log: vscode.LogOutputChannel;
  /** Há uma sessão de debug aberta. */
  running(): boolean;
  post(msg: ToWebview): void;
  /** Esquece os passos da execução anterior. */
  clear(): void;
  /** Redesenha o passo em que o painel está. */
  show(): void;
  reveal(): Promise<void>;
}

const RUNNABLE_LANGUAGES = new Set(['python', 'javascript', 'java', 'php', 'ruby', 'rust', 'dart', 'lua']);

/** Passou disso, o debugger antigo não vai avisar que acabou. */
const STOPS_MS = 5000;

/** De quanto em quanto tempo o painel lê o arquivo com a saída do programa. */
const SCREEN_MS = 100;

/** O editor analisa o Java enquanto a pessoa digita: depois de salvar, a lista de erros ainda pode ser a de antes. */
const JAVA_SETTLES_MS = 1000;

/** Com um erro no projeto e o programa sem abrir até aqui, a extensão de Java está esperando uma resposta. */
const JAVA_ASKS_MS = 2500;

/** Passou disso sem abrir nem se saber por quê, o painel diz onde olhar. */
const JAVA_STUCK_MS = 8000;

/** node --check lê o arquivo e aponta o erro, sem rodar nada. */
const checkNode = (file: string) =>
  new Promise<string>((resolve) => {
    execFile('node', ['--check', file], { timeout: 10_000, windowsHide: true }, (_err, _out, errors) => resolve(errors));
  });

const programOf = (session: vscode.DebugSession) => {
  const program: unknown = session.configuration.program;
  return typeof program === 'string' ? program : '';
};

const wait = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

/** O editor do arquivo que está na tela. */
export function currentEditor(): vscode.TextEditor | undefined {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return seenEditor(vscode.window.activeTextEditor, vscode.window.visibleTextEditors, tab instanceof vscode.TabInputText ? tab.uri.toString() : undefined);
}

/** O mesmo arquivo, mesmo escrito de dois jeitos (nome curto do Windows, atalho de pasta do macOS). */
async function sameFile(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([realpath(a), realpath(b)]);
    return samePath(x, y);
  } catch {
    return true; // Sem como saber, não acusa.
  }
}

/** O que usamos da API da extensão de Java. */
interface JavaApi {
  serverMode?: string;
  serverReady?(): Promise<boolean>;
}

/** Passou disso, tenta abrir assim mesmo: o painel não pode ficar preso em "Abrindo o programa...". */
const JAVA_READY_MS = 60_000;

/** Nesses projetos, quem compila é o Maven ou o Gradle. */
async function hasBuildTool(): Promise<boolean> {
  return (await vscode.workspace.findFiles('**/{pom.xml,build.gradle,build.gradle.kts}', undefined, 1)).length > 0;
}

export class ProgramRunner implements vscode.Disposable {
  /** Os botões, a tela do programa e o input(), iguais em qualquer editor. */
  readonly panel: ProgramPanel;
  /** O último programa que dava para rodar: com o foco no painel, o editor ativo pode não ser nenhum. */
  private program?: vscode.TextDocument;
  /** A sessão que o botão abriu: rodar de novo encerra só ela. */
  private own?: vscode.DebugSession;
  private ownName?: string;
  /** O que foi preparado para o programa que o botão abriu, até ele acabar. */
  private opening?: Opening;
  /** Para de ler a saída do programa. */
  private deafen?: () => void;
  /** Muda a cada clique: o preparo de um programa que a pessoa já trocou é jogado fora. */
  private turn = 0;
  private readonly disposables: vscode.Disposable[] = [];
  /** O arquivo Java que o botão pediu, até o debugger parar nele pela primeira vez. */
  private asked?: string;
  private terminalPid?: number;
  /** Onde o programa que o painel mostra está parado. */
  private at?: { session: vscode.DebugSession; threadId: number };
  /** Paradas fora do programa desde o último passo que o painel mostrou. */
  private outside?: { last: Snapshot | undefined; times: number };

  constructor(private readonly host: RunnerHost) {
    this.panel = new ProgramPanel({
      history: host.history,
      running: () => host.running(),
      post: (msg) => host.post(msg),
      show: () => host.show(),
      speed: () => readSettings().animationSpeed,
      program: () => this.program && path.basename(this.program.fileName),
      step: (kind) => void this.command(kind === 'into' ? 'stepInto' : 'stepOver'),
      source: (file) => vscode.workspace.textDocuments.find((d) => d.fileName === file)?.getText(),
      keyboard: async () => {
        const terminal = await this.findTerminal();
        return terminal && ((line) => terminal.sendText(line, true));
      },
      wait,
    });
    this.disposables.push(
      // Este vem depois do provedor de cada extensão: a do Lua acrescenta o caminho da pasta aberta, e a do CodeLLDB, os ajustes dela.
      vscode.debug.registerDebugConfigurationProvider('*', {
        resolveDebugConfiguration: (folder, config) => {
          if (config.name !== this.ownName) return config;
          if (config.type === 'lldb') return withoutDisassembly(config);
          return !folder && config.type === 'lua' ? withoutFolder(config) : config;
        },
      }),
      vscode.debug.onDidReceiveDebugSessionCustomEvent(({ session, event, body }) => {
        if (event !== 'dart.debuggerUris' || session !== this.own || session.configuration.console !== 'terminal') return;
        const uri = (body as { vmServiceUri?: unknown } | undefined)?.vmServiceUri;
        if (typeof uri === 'string') this.deafen = listenDart(uri, (text) => this.panel.printed('stdout', text));
      }),
    );
    this.remember();
  }

  // ---------- O que o controlador avisa ----------

  editorChanged() {
    this.remember();
    this.panel.sendControls();
  }

  sessionStarted(session: vscode.DebugSession) {
    if (session.configuration.name === this.ownName) this.own ??= session;
    this.panel.sessionStarted(!session.parentSession);
  }

  /** A parada chegou, e é dela que o painel vai mostrar as variáveis. */
  stopped(session: vscode.DebugSession, threadId: number | undefined) {
    this.at = threadId === undefined ? undefined : { session, threadId };
    if (this.opening && sameRun(session, this.own)) removeBreakpoint(this.opening);
    this.panel.stopped();
  }

  /** Evento do debugger: "stopped", "exited", "terminated"... aside: o programa do painel continua sem esta sessão. */
  event(session: vscode.DebugSession, name: string, exitCode: number | undefined, aside: boolean) {
    // Antes de o painel saber da parada: o que a linha escreveu é do passo dela.
    this.readScreen();
    // O Ruby não diz como o programa acabou. Só dá para saber que foi bem quando um erro teria parado antes.
    const unknown = name === 'terminated' && session.type === 'rdbg' && !(session === this.own && readSettings().pauseOnErrors);
    if (!aside || name === 'stopped') this.panel.event(name, unknown ? 1 : exitCode);
    // O terminal é nosso. Se o Ruby sair dele com erro, o editor abre um aviso que só confunde.
    if (name === 'terminated' && session === this.own) this.opening?.terminal?.dispose();
  }

  private readScreen() {
    const { screen, errors } = this.opening ?? {};
    const text = screen?.read();
    if (text) this.panel.printed('stdout', text);
    const failed = errors?.read();
    if (!failed) return;
    this.panel.printed('stderr', failed);
    const wrote = rustWrote(failed);
    if (wrote) this.panel.printed('stdout', wrote);
  }

  /** O programa vai abrir: o painel passa a ler o que ele escreve. */
  private adopt(opening: Opening) {
    this.opening = opening;
    this.ownName = opening.config.name;
    if (!opening.screen) return;
    const timer = setInterval(() => this.readScreen(), SCREEN_MS);
    this.deafen = () => clearInterval(timer);
  }

  private release() {
    this.deafen?.();
    this.deafen = undefined;
    if (this.opening) void closeOpening(this.opening);
    this.opening = undefined;
  }

  /**
   * Pede um passo ao editor, no programa que o painel mostra. Sem dizer qual, ele anda na sessão em foco, que com
   * dois programas abertos é a primeira. O id da thread é o que o VS Code monta (debugModel.ts, Thread.getId);
   * se ele não reconhecer, vale o foco.
   */
  private command(name: 'stepOver' | 'stepInto' | 'continue'): Thenable<unknown> {
    // Depois do erro, o Ruby só aceita seguir, e aí o programa acaba.
    if (this.at?.session.type === 'rdbg' && this.host.history.last()?.exception) name = 'continue';
    const at = this.at && { sessionId: this.at.session.id, threadId: `thread:${this.at.session.id}:${this.at.threadId}` };
    return vscode.commands.executeCommand(`workbench.action.debug.${name}`, undefined, at);
  }

  /** aside: o programa do painel continua sem esta sessão. */
  sessionEnded(session: vscode.DebugSession, aside: boolean) {
    if (session === this.own) {
      this.readScreen();
      this.own = undefined;
      this.release();
    }
    if (session === this.at?.session) this.at = undefined;
    if (aside) return;
    if (!session.parentSession) this.terminalPid = undefined;
    this.panel.sessionEnded();
    if (!session.parentSession && !this.panel.everStopped) void this.explainEnd(session, this.panel.errors);
  }

  openedTerminal(pid: number | undefined) {
    this.terminalPid = pid;
  }

  /** O arquivo que o "Ver rodando" começaria. */
  get programFile(): string | undefined {
    return this.program?.fileName;
  }

  /** Encerra o programa que o botão começou; o que a pessoa abriu com o F5 fica como está. */
  async stopOwn() {
    this.turn++;
    this.panel.stop();
    const own = this.own;
    if (!own) return;
    await vscode.debug.stopDebugging(own);
    // O aviso do fim chega depois: sem esperar por ele, o fim deste programa apagaria o começo do próximo.
    for (const start = Date.now(); this.own === own && Date.now() - start < STOPS_MS; ) await new Promise((resolve) => setTimeout(resolve, 20));
    if (this.own !== own) return;
    this.own = undefined;
    this.release();
  }

  /** Pedidos dos botões; false quando a mensagem é de outra parte do painel. */
  message(msg: FromWebview): boolean {
    if (msg.type !== 'run') return this.panel.message(msg);
    void this.run();
    return true;
  }

  // ---------- Rodar ----------

  /** Começa o arquivo aberto, parado na primeira linha, sem breakpoint nem launch.json. */
  async run(): Promise<boolean> {
    const t = runStrings(uiLanguage());
    this.remember();
    let doc = this.program;
    if (!doc) {
      void vscode.window.showInformationMessage(t.cannotRun);
      return false;
    }
    if ((doc.isDirty || doc.isUntitled) && !(await doc.save())) return false;
    // Um arquivo novo só ganha nome e extensão ao salvar, e o editor troca de documento.
    if (doc.isUntitled) doc = currentEditor()?.document ?? doc;
    const file = doc.fileName;
    if (!canRun(file)) {
      void vscode.window.showInformationMessage(t.cannotRun);
      return false;
    }
    const need = missingDebugger(file, (id) => vscode.extensions.getExtension(id) !== undefined);
    if (need) {
      const picked = await vscode.window.showWarningMessage(t.needsDebugger(need.label), t.seeExtension);
      if (picked) void vscode.commands.executeCommand('extension.open', need.install);
      return false;
    }
    await this.stopOwn();
    const turn = this.turn;
    this.program = doc;
    this.panel.starting = true;
    this.panel.sendControls();
    await this.host.reveal();
    const problem = await this.errorsBefore(doc);
    const opening = problem ? { problem } : await openProgram(doc).catch((err: unknown) => ({ failed: String(err) }));
    if (turn !== this.turn) {
      if ('config' in opening) await closeOpening(opening);
      return false;
    }
    if (!('config' in opening)) {
      await this.explainNotOpened(opening, file);
      return false;
    }
    this.adopt(opening);
    const java = /\.java$/i.test(doc.fileName);
    const project = java && (await hasBuildTool());
    if (java && !project) await this.compileJava();
    this.asked = java ? file : undefined;
    const notices = [
      ...(project ? [wait(() => void this.explainQuestion(doc), JAVA_ASKS_MS)] : []),
      ...(java ? [wait(() => void this.explainStuck(file, true), JAVA_STUCK_MS)] : []),
    ];
    // O painel já é a tela do programa: a barra "Executar e Depurar" por cima dele só atrapalha.
    const started = await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(doc.uri), opening.config, { suppressDebugView: true });
    notices.forEach((cancel) => cancel());
    if (!started) {
      this.release();
      if (java) await this.explainStuck(file, false);
      // O editor analisa o Dart aos poucos: o erro pode ter aparecido depois do clique.
      const error = /\.dart$/i.test(file) ? (dartError(doc) ?? (dartMissing() ? 'dart' : undefined)) : undefined;
      if (error) await this.explainNotOpened(error === 'dart' ? { missing: error } : { problem: error }, file);
      this.panel.starting = false;
      this.panel.sendControls();
    }
    return started;
  }

  /**
   * A extensão de Java compila aos poucos, e o que foi salvo na hora do clique às vezes fica de fora: rodava
   * a versão antiga do arquivo, ou nenhuma. A compilação completa lê tudo de novo. Num projeto com Maven ou
   * Gradle ela pode demorar minutos, e ali quem cuida disso é o projeto.
   */
  private async compileJava() {
    try {
      // No primeiro clique o servidor dela ainda está ligando, e o comando não existe.
      const java = (await vscode.extensions.getExtension('redhat.java')?.activate()) as JavaApi | undefined;
      if (java?.serverMode !== 'LightWeight') await Promise.race([java?.serverReady?.(), new Promise((r) => setTimeout(r, JAVA_READY_MS))]);
      await vscode.commands.executeCommand('java.workspace.compile', true);
    } catch (err) {
      // Abre assim mesmo: o debugger do Java ainda faz a compilação dele.
      this.host.log.warn('não recompilou o Java', String(err));
    }
  }

  /**
   * Depois da última linha, o debugger do Java ainda para dentro do encerramento da JVM, e o do JavaScript, às
   * vezes, dentro do Node. Não é passo de ninguém: quem pergunta chama leaveOutside em seguida.
   */
  async isOutside(session: vscode.DebugSession, threadId: number | undefined): Promise<boolean> {
    if (!sameRun(session, this.own)) return false;
    const stack = (await session.customRequest('stackTrace', { threadId })) as { stackFrames?: { source?: { path?: string } }[] } | undefined;
    return outsideProgram(stack?.stackFrames ?? [], session.type);
  }

  /** O programa que o botão abriu sai da parada que não é dele. */
  leaveOutside(session: vscode.DebugSession): Thenable<unknown> {
    const last = this.host.history.last();
    const times = this.outside && this.outside.last === last ? this.outside.times + 1 : 0;
    this.outside = { last, times };
    return this.command(nextOutside(session.type, times));
  }

  /**
   * A extensão de Java acha o programa pelo nome da classe. Com um Main.java em cada pasta, ela abre um deles,
   * que pode não ser o da pessoa, e o editor vai junto. O painel não mostra o programa de outra pasta como se
   * fosse o dela: encerra e diz o que houve.
   */
  async openedTwin(session: vscode.DebugSession, file: string): Promise<boolean> {
    const mine = this.asked;
    if (!mine || session !== this.own || !onDisk(file)) return false;
    this.asked = undefined;
    if (path.basename(mine).toLowerCase() !== path.basename(file).toLowerCase() || (await sameFile(mine, file))) return false;
    await this.stopOwn();
    this.host.clear();
    this.panel.showBroken(() => explainTwin(mine, file, uiLanguage()));
    void vscode.window.showTextDocument(vscode.Uri.file(mine), { preview: false });
    return true;
  }

  // ---------- O programa que não começa ----------

  /** Acabou sem parar em linha nenhuma: se foi um erro no código, diz qual e onde. */
  private async explainEnd(session: vscode.DebugSession, errors: string) {
    const problem = await findProblem(errors, programOf(session), checkNode);
    if (!problem || this.panel.starting || this.host.running() || this.host.history.last()) return;
    await this.showBroken(problem);
  }

  /** O programa não chegou a abrir: diz o que falta ou onde está o erro. */
  private async explainNotOpened(why: NotOpened, file: string) {
    this.panel.starting = false;
    this.host.clear();
    if ('problem' in why) await this.showBroken(why.problem);
    else this.panel.showBroken(() => 'missing' in why ? explainMissingTool(why.missing, file, uiLanguage()) : explainFailed(why.failed, file, uiLanguage()));
  }

  /**
   * O js-debug parou no erro dentro do próprio Node, antes da primeira linha do aluno. Daqui o programa não
   * passa: encerra, e o fim da sessão mostra o erro.
   */
  async pausedOutside(session: vscode.DebugSession, threadId: number | undefined) {
    const root = session.parentSession ?? session;
    const info = (await session.customRequest('exceptionInfo', { threadId })) as { exceptionId?: string } | undefined;
    const text = info?.exceptionId ?? '';
    if (!(await findProblem(text, programOf(root), checkNode)) || this.host.history.last()) return;
    this.panel.printed('stderr', text);
    this.panel.everStopped = false;
    await vscode.debug.stopDebugging(root);
  }

  /**
   * O que dá para saber sem abrir o debugger: o Node confere o arquivo na hora, e o Java com erro nem chega
   * a rodar, então vale o que o editor já sublinhou. O Python conta o erro quando começa.
   */
  private async errorsBefore(doc: vscode.TextDocument): Promise<SyntaxProblem | undefined> {
    if (/\.[cm]?js$/i.test(doc.fileName)) return nodeProblem(await checkNode(doc.fileName));
    if (!/\.java$/i.test(doc.fileName)) return undefined;
    const first = () =>
      vscode.languages
        .getDiagnostics(doc.uri)
        .filter((d) => d.severity === vscode.DiagnosticSeverity.Error && stopsJava(d.message))
        .sort((a, b) => a.range.start.line - b.range.start.line)[0];
    if (!first()) return undefined;
    await new Promise((resolve) => setTimeout(resolve, JAVA_SETTLES_MS));
    const error = first();
    return error && javaProblem(doc.fileName, error.range.start.line + 1, error.message);
  }

  /**
   * Num projeto com Maven ou Gradle, um erro em qualquer classe faz a extensão de Java perguntar ("Build failed,
   * do you want to continue?"), e o programa só abre depois da resposta. Sem isto, o painel ficava em "Abrindo
   * o programa...". Fora desses projetos ela só olha o arquivo que vai rodar, e errorsBefore já olhou.
   */
  private async explainQuestion(doc: vscode.TextDocument) {
    const errors = vscode.languages.getDiagnostics().flatMap(([uri, list]) =>
      uri.scheme === 'file' && /\.java$/i.test(uri.fsPath)
        ? list.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).map((d) => ({ file: uri.fsPath, line: d.range.start.line + 1, message: d.message }))
        : [],
    );
    const error = blockingJava(errors, doc.fileName);
    if (!error) return;
    try {
      const text = (await vscode.workspace.openTextDocument(vscode.Uri.file(error.file))).getText();
      if (!this.panel.starting || this.host.running()) return;
      this.host.clear();
      this.panel.showBroken(() => explainBlocked(javaProblem(error.file, error.line, error.message), text.split(/\r?\n/), doc.fileName, uiLanguage()));
    } catch (err) {
      this.host.log.warn('não abriu o arquivo do erro', String(err));
    }
  }

  /**
   * O programa Java não abriu, e nenhum erro sublinhado diz por quê. Com outro arquivo de mesmo nome na pasta
   * aberta, é isso. Senão, enquanto o editor espera (waiting), sobra a pergunta dele, que a pessoa pode não ter visto.
   */
  private async explainStuck(file: string, waiting: boolean) {
    const twin = await this.findTwin(file);
    if ((!twin && !waiting) || !this.panel.starting || this.host.running() || (this.panel.isBroken && !twin)) return;
    this.host.clear();
    this.panel.showBroken(() => twin ? explainTwin(file, twin, uiLanguage(), false) : explainWaiting(file, uiLanguage()));
  }

  private async findTwin(file: string): Promise<string | undefined> {
    for (const { fsPath } of await vscode.workspace.findFiles(`**/${path.basename(file)}`, undefined, 20)) if (!(await sameFile(fsPath, file))) return fsPath;
    return undefined;
  }

  private async showBroken(found: SyntaxProblem) {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(found.file));
      const lines = doc.getText().split(/\r?\n/);
      const problem = placed(found, lines);
      this.panel.showBroken(() => explainSyntax(problem, lines, uiLanguage()));
      // O cursor já fica na linha, para a pessoa só corrigir.
      const line = doc.lineAt(Math.min(problem.line, doc.lineCount) - 1);
      void vscode.window.showTextDocument(doc, { selection: new vscode.Range(line.range.end, line.range.end), preview: false });
    } catch (err) {
      this.host.log.warn('não abriu o arquivo do erro', String(err));
    }
  }

  private remember() {
    const doc = currentEditor()?.document;
    // Sem arquivo na tela (o tour, uma imagem), vale o programa de antes.
    if (!doc) return;
    this.program = canRun(doc.fileName) || (doc.isUntitled && RUNNABLE_LANGUAGES.has(doc.languageId)) ? doc : undefined;
  }

  /**
   * Só o terminal que o próprio debug abriu: em qualquer outro, a resposta da pessoa viraria um
   * comando do sistema.
   */
  private async findTerminal(): Promise<vscode.Terminal | undefined> {
    if (this.own && this.opening?.terminal) return this.opening.terminal;
    if (this.terminalPid === undefined) return undefined;
    for (const terminal of vscode.window.terminals) if ((await terminal.processId) === this.terminalPid) return terminal;
    return undefined;
  }

  dispose() {
    this.release();
    this.disposables.forEach((d) => d.dispose());
    this.panel.dispose();
  }
}
