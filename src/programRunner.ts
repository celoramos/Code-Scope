import { execFile } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings, uiLanguage } from './config';
import { blockingJava, findProblem } from './core/brokenProgram';
import { InputWatch } from './core/inputWatch';
import { Player, readingTime } from './core/player';
import { ProgramOutput } from './core/programOutput';
import { outsideProgram, ProgramPhase } from './core/programPhase';
import { canRun, runConfig } from './core/runConfig';
import { missingDebugger } from './debuggers';
import type { Frame } from './model/frame';
import type { History } from './model/history';
import { readsInput } from './model/input';
import { outputView } from './model/output';
import type { Snapshot } from './model/snapshot';
import { explainBlocked, explainSyntax, javaProblem, nodeProblem, stopsJava, type BrokenView, type SyntaxProblem } from './model/syntaxErrors';
import type { FromWebview, ToWebview } from './webview/scopeViewProvider';
import { runStrings } from './webview/strings';

/*
 * Os botões do painel: rodar o arquivo aberto, ir para a próxima linha, entrar na função, tocar devagar
 * e responder ao input(). Também junta o que o programa escreve na tela e percebe quando ele acaba.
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

const RUNNABLE_LANGUAGES = new Set(['python', 'javascript', 'java']);

/** O editor analisa o Java enquanto a pessoa digita: depois de salvar, a lista de erros ainda pode ser a de antes. */
const JAVA_SETTLES_MS = 1000;

/** Com um erro no projeto e o programa sem abrir até aqui, a extensão de Java está esperando uma resposta. */
const JAVA_ASKS_MS = 2500;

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
  private readonly output = new ProgramOutput();
  private readonly phase = new ProgramPhase();
  private readonly player: Player;
  private readonly input: InputWatch;
  /** O último programa que dava para rodar: com o foco no painel, o editor ativo pode não ser nenhum. */
  private program?: vscode.TextDocument;
  /** A sessão que o botão abriu: rodar de novo encerra só ela. */
  private own?: vscode.DebugSession;
  private starting = false;
  /** A parada chegou, e as variáveis ainda estão sendo lidas. */
  private reading = false;
  private terminalPid?: number;
  /** O programa parou em alguma linha desde que começou. */
  private everStopped = false;
  /** O erro que não deixou o programa começar, para o painel reaberto. */
  private broken?: BrokenView;
  /** Textos dos programas que podem perguntar alguma coisa, para saber se a pergunta aberta é um input. */
  private readonly asks = new Map<string, boolean>();

  constructor(private readonly host: RunnerHost) {
    this.player = new Player({
      advance: () => this.advance(),
      changed: () => this.sendControls(),
      wait,
    });
    this.input = new InputWatch({
      asking: () => this.isAsking(),
      changed: (on) => void this.sendWaiting(on),
      wait,
    });
    this.remember(vscode.window.activeTextEditor);
  }

  // ---------- O que o controlador avisa ----------

  editorChanged(editor: vscode.TextEditor | undefined) {
    this.remember(editor);
    this.sendControls();
  }

  sessionStarted(session: vscode.DebugSession) {
    if (session.configuration.name === this.ownName) this.own ??= session;
    if (!session.parentSession) this.everStopped = false;
    this.broken = undefined;
    this.output.clear();
    this.phase.reset();
    this.input.stopped();
    this.asks.clear();
    this.reading = false;
    this.sendControls();
  }

  sessionEnded(session: vscode.DebugSession) {
    if (session === this.own) this.own = undefined;
    // Só aqui: o terminal abre antes de o editor avisar que a sessão começou.
    if (!session.parentSession) this.terminalPid = undefined;
    this.starting = false;
    this.reading = false;
    this.input.stopped();
    const last = this.host.history.last();
    if (this.phase.finished && last && !last.exception && !last.finished) {
      last.finished = { printed: this.output.take() };
      this.host.show();
    }
    this.flushOutput();
    this.player.stop();
    this.sendControls();
    if (!session.parentSession && !this.everStopped) void this.explainEnd(session, this.output.errors);
  }

  /** A parada chegou; as variáveis ainda vão ser lidas. */
  stopped() {
    this.reading = true;
    this.everStopped = true;
    if (this.input.asking && this.output.question) this.output.add('stdout', '\n');
    this.input.stopped();
  }

  /** O passo vai para o histórico: leva o que o programa escreveu até ele. */
  beforeStep(snapshot: Snapshot) {
    this.starting = false;
    this.reading = false;
    const printed = this.output.take();
    if (printed) snapshot.printed = printed;
  }

  /** A leitura terminou, com passo ou não. */
  readDone() {
    this.reading = false;
    this.flushOutput();
  }

  /** Um passo foi desenhado. */
  shown(frame: Frame) {
    this.sendControls();
    this.player.shown(readingTime([...frame.explanation, ...(frame.error?.sentences ?? [])], readSettings().animationSpeed));
  }

  request(command: string) {
    this.phase.request(command);
    if (this.phase.moving && !this.reading) this.input.moved();
  }

  event(name: string, exitCode: number | undefined) {
    this.phase.event(name, exitCode);
  }

  printed(category: string | undefined, text: string | undefined) {
    if (!this.output.add(category, text)) return;
    this.input.printed();
    this.flushOutput();
  }

  openedTerminal(pid: number | undefined) {
    this.terminalPid = pid;
  }

  /** O painel abriu (ou reabriu) sem passos: manda de novo o que ele mostrava. */
  resend() {
    this.sendControls();
    if (this.broken && !this.host.history.last()) this.host.post({ type: 'broken', problem: this.broken });
  }

  /** O painel foi limpo. */
  cleared() {
    this.broken = undefined;
    this.sendControls();
  }

  /** O arquivo que o "Ver rodando" começaria. */
  get programFile(): string | undefined {
    return this.program?.fileName;
  }

  /** Encerra o programa que o botão começou; o que a pessoa abriu com o F5 fica como está. */
  async stopOwn() {
    this.player.stop();
    if (this.own) await vscode.debug.stopDebugging(this.own);
  }

  /** Pedidos dos botões; false quando a mensagem é de outra parte do painel. */
  message(msg: FromWebview): boolean {
    if (msg.type === 'run') void this.run();
    else if (msg.type === 'next') this.next('stepOver');
    else if (msg.type === 'step-into') this.next('stepInto');
    else if (msg.type === 'play') this.player.toggle();
    else if (msg.type === 'type') void this.type(msg.text);
    else return false;
    return true;
  }

  // ---------- Rodar ----------

  /** Começa o arquivo aberto, parado na primeira linha, sem breakpoint nem launch.json. */
  async run(): Promise<boolean> {
    const t = runStrings(uiLanguage());
    let doc = this.program;
    if (!doc) {
      void vscode.window.showInformationMessage(t.cannotRun);
      return false;
    }
    if ((doc.isDirty || doc.isUntitled) && !(await doc.save())) return false;
    // Um arquivo novo só ganha nome e extensão ao salvar, e o editor troca de documento.
    if (doc.isUntitled) doc = vscode.window.activeTextEditor?.document ?? doc;
    const file = doc.fileName;
    const config = runConfig(file, doc.getText());
    if (!config) {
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
    this.program = doc;
    this.ownName = config.name;
    this.starting = true;
    this.sendControls();
    await this.host.reveal();
    const problem = await this.errorsBefore(doc);
    if (problem) {
      this.starting = false;
      this.host.clear();
      this.showBroken(problem, doc);
      return false;
    }
    const java = /\.java$/i.test(doc.fileName);
    const project = java && (await hasBuildTool());
    if (java && !project) await this.compileJava();
    // O painel já é a tela do programa: a barra "Executar e Depurar" por cima dele só atrapalha.
    const asked = project ? wait(() => void this.explainQuestion(doc), JAVA_ASKS_MS) : undefined;
    const started = await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(doc.uri), config, { suppressDebugView: true });
    asked?.();
    if (!started) {
      this.starting = false;
      this.sendControls();
    }
    return started;
  }

  private ownName?: string;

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
   * Depois do } do main, o debugger do Java ainda para dentro do encerramento da JVM, que não é passo de
   * ninguém: o programa que o botão abriu segue até o fim.
   */
  async finishOutside(session: vscode.DebugSession, threadId: number | undefined): Promise<boolean> {
    if (session !== this.own) return false;
    const stack = (await session.customRequest('stackTrace', { threadId })) as { stackFrames?: { source?: { path?: string } }[] } | undefined;
    if (!outsideProgram(stack?.stackFrames ?? [])) return false;
    await vscode.commands.executeCommand('workbench.action.debug.continue');
    return true;
  }

  // ---------- O programa que não começa ----------

  /** Acabou sem parar em linha nenhuma: se foi um erro no código, diz qual e onde. */
  private async explainEnd(session: vscode.DebugSession, errors: string) {
    const problem = await findProblem(errors, programOf(session), checkNode);
    if (!problem || this.starting || this.host.running() || this.host.history.last()) return;
    try {
      this.showBroken(problem, await vscode.workspace.openTextDocument(vscode.Uri.file(problem.file)));
    } catch (err) {
      this.host.log.warn('não abriu o arquivo do erro', String(err));
    }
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
    this.output.add('stderr', text);
    this.everStopped = false;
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
      if (!this.starting || this.host.running()) return;
      this.host.clear();
      this.postBroken(explainBlocked(javaProblem(error.file, error.line, error.message), text.split(/\r?\n/), doc.fileName, uiLanguage()));
    } catch (err) {
      this.host.log.warn('não abriu o arquivo do erro', String(err));
    }
  }

  private postBroken(problem: BrokenView) {
    this.broken = problem;
    this.host.post({ type: 'broken', problem });
  }

  private showBroken(problem: SyntaxProblem, doc: vscode.TextDocument) {
    this.postBroken(explainSyntax(problem, doc.getText().split(/\r?\n/), uiLanguage()));
    // O cursor já fica na linha, para a pessoa só corrigir.
    const line = doc.lineAt(Math.min(problem.line, doc.lineCount) - 1);
    void vscode.window.showTextDocument(doc, { selection: new vscode.Range(line.range.end, line.range.end), preview: false });
  }

  private remember(editor: vscode.TextEditor | undefined) {
    const doc = editor?.document;
    // Sem editor (o foco está no painel) ou no painel de saída, vale o programa de antes.
    if (!doc || (doc.uri.scheme !== 'file' && !doc.isUntitled)) return;
    this.program = canRun(doc.fileName) || (doc.isUntitled && RUNNABLE_LANGUAGES.has(doc.languageId)) ? doc : undefined;
  }

  sendControls() {
    const live = this.host.running() && this.host.history.last() !== undefined;
    this.host.post({
      type: 'controls',
      ...(this.program && !this.host.running() ? { run: path.basename(this.program.fileName) } : {}),
      live,
      playing: this.player.playing,
      page: true,
      ...(this.starting ? { starting: true } : {}),
    });
  }

  // ---------- Andar ----------

  /** Revendo o passado, anda no histórico; no passo mais recente, no programa. */
  private next(kind: 'stepOver' | 'stepInto'): boolean {
    if (this.host.history.forward()) {
      this.host.show();
      return true;
    }
    return this.step(kind);
  }

  private step(kind: 'stepOver' | 'stepInto'): boolean {
    if (!this.host.running() || !this.host.history.last()) return false;
    // Um passo de cada vez: o clique que chega antes da hora não vira dois passos.
    if (!this.phase.moving && !this.reading) void vscode.commands.executeCommand(`workbench.action.debug.${kind}`);
    return true;
  }

  /** O play entra nas funções do arquivo: é o que quem está começando quer ver. */
  private advance(): boolean {
    const last = this.host.history.last();
    const atEnd = this.host.history.current()?.snapshot === last;
    if (atEnd && last?.exception) return false;
    return this.next(atEnd && last?.enters ? 'stepInto' : 'stepOver');
  }

  // ---------- Tela do programa ----------

  /** Saída que chegou com o programa parado é da linha que já rodou: entra no último passo. */
  private flushOutput() {
    const { history } = this.host;
    const last = history.last();
    if (!last || this.phase.moving || this.reading) return;
    const text = this.output.take();
    if (!text) return;
    if (last.finished) last.finished.printed = (last.finished.printed ?? '') + text;
    else last.printed = (last.printed ?? '') + text;
    const step = history.current();
    if (step?.snapshot === last) this.host.post({ type: 'output', output: outputView(step.past) });
  }

  // ---------- input() ----------

  private isAsking(): boolean {
    const last = this.host.history.last();
    if (!last) return false;
    if (readsInput(last.code, last.file)) return true;
    // A pergunta pode estar dentro de uma função que o F10 rodou inteira.
    return this.output.question !== undefined && this.fileAsks(last.file);
  }

  private fileAsks(file: string): boolean {
    let asks = this.asks.get(file);
    if (asks === undefined) {
      const doc = vscode.workspace.textDocuments.find((d) => d.fileName === file);
      asks = doc?.getText().split(/\r?\n/).some((line) => readsInput(line, file)) ?? false;
      this.asks.set(file, asks);
    }
    return asks;
  }

  private async sendWaiting(on: boolean) {
    const question = this.output.question;
    const canType = on && (await this.findTerminal()) !== undefined;
    if (on !== this.input.asking) return;
    this.host.post({ type: 'waiting', on, ...(on ? { question, canType } : {}) });
  }

  /**
   * Só o terminal que o próprio debug abriu: em qualquer outro, a resposta da pessoa viraria um
   * comando do sistema.
   */
  private async findTerminal(): Promise<vscode.Terminal | undefined> {
    if (this.terminalPid === undefined) return undefined;
    for (const terminal of vscode.window.terminals) if ((await terminal.processId) === this.terminalPid) return terminal;
    return undefined;
  }

  private async type(text: string) {
    const terminal = await this.findTerminal();
    // Entre o clique e aqui o programa pode ter acabado, e o terminal voltado a ser do sistema.
    if (!terminal || !this.input.asking || !this.host.running()) return;
    const line = text.replace(/[\r\n]+/g, ' ');
    terminal.sendText(line, true);
    this.output.add('stdout', `${line}\n`);
    this.input.typed();
  }

  dispose() {
    this.player.stop();
    this.input.stopped();
  }
}
