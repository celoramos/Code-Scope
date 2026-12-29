import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings, saveLanguage, uiLanguage } from './config';
import { missingDebugger } from './debuggers';
import { collectStep, toSource, type Source, type Step } from './core/collectStep';
import { DebugSessions } from './core/debugSessions';
import { MOVES, onDisk } from './core/programPhase';
import type { Collected } from './debug/dapCollector';
import { registerPauseOnErrors } from './debug/pauseOnErrors';
import { registerDebugTracker } from './debug/trackerFactory';
import { frameOrLine } from './model/frame';
import { History } from './model/history';
import { sameError, stillPanicking, stopsAgain } from './model/sameStop';
import { parseSession, serializeSession, summarizeSession, type SessionSummary } from './model/session';
import { currentEditor, ProgramRunner } from './programRunner';
import type { LessonTrail } from './core/lessonTrail';
import { editorTrail } from './trail';
import { saveFile, type FromWebview, type ScopeViewProvider } from './webview/scopeViewProvider';
import { StopSequence } from './core/stopSequence';
import { Threads } from './core/threads';
import { ProjectDeclarations } from './projectDeclarations';
import { viewerHtml } from './webview/viewerPage';
import { FEEDBACK_URL, invalidSession, pickSession, readError } from './webview/strings';

type SessionState = 'idle' | 'running' | 'ended';

/** Quantas paradas iguais seguidas o painel passa por conta própria: um laço vazio não pode andar sem fim. */
const MAX_REPEATED = 8;

/** Liga o debug ao painel: cada "stopped" vira um passo no histórico. */
export class ScopeController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  readonly history = new History();
  /** Resposta crua do adaptador na última parada; os testes de integração leem daqui. */
  lastRaw: unknown;
  /**
   * Paradas cuja leitura terminou, com passo publicado ou não (código sem arquivo não vira passo).
   * Os testes de integração esperam por ele para dar o próximo F10.
   */
  stopsRead = 0;
  /** O último erro ao montar um passo, com a pilha, para os testes de integração mostrarem. */
  lastError: string | undefined;
  private state: SessionState = 'idle';
  /** O último passo pedido, para repetir quando o debugger para de novo no mesmo ponto. */
  private lastStep?: 'next' | 'stepIn';
  private repeated = 0;
  /** Quantas vezes o debugger jogou fora as referências das variáveis. */
  private renewals = 0;
  /** Cada parada ganha um número; uma coleta só publica se ainda for a mais recente. */
  private readonly stops = new StopSequence();
  private readonly sessions = new DebugSessions();
  private readonly threads = new Threads();
  /** Abrir o painel na próxima parada (configuração codeScope.revealOnDebug). */
  private revealPending = false;
  /** O arquivo que estava na tela na última vez que o painel soube. */
  private seen?: vscode.TextDocument;
  /** Sessão salva ao lado da atual, depois de "Comparar". */
  private compared?: SessionSummary;
  /** Os botões de rodar e andar, a tela do programa e o input(). */
  readonly runner: ProgramRunner;
  /** Os "Primeiros passos". */
  readonly trail: LessonTrail;
  /** Classes dos outros arquivos do programa, lidas uma vez por sessão de debug. */
  private readonly declarations = new ProjectDeclarations((file) => vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file))?.uri.fsPath);

  constructor(
    context: vscode.ExtensionContext,
    private readonly view: ScopeViewProvider,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.runner = new ProgramRunner({
      history: this.history,
      log,
      running: () => this.state === 'running',
      post: (msg) => view.post(msg),
      clear: () => this.clearHistory(),
      show: () => this.showCurrent(),
      reveal: () => this.reveal(),
    });
    this.trail = editorTrail(context, {
      programFile: () => this.runner.programFile,
      clear: async () => {
        await this.runner.stopOwn();
        this.clearHistory();
      },
      reveal: () => this.reveal(),
      post: (msg) => view.post(msg),
    });
    this.disposables.push(
      this.runner,
      registerDebugTracker({
        starting: (session) => this.onSessionStart(session),
        stopped: (session, threadId, reason, text) => void this.onStopped(session, threadId, reason, text),
        request: (command, session) => {
          if (MOVES.has(command)) this.lastStep = command === 'next' || command === 'stepIn' ? command : undefined;
          // Parar um processo que o programa abriu não é parar o programa.
          else if (this.sessions.goesOnWithout(session)) return;
          this.runner.panel.request(command);
        },
        renewed: () => void this.renewals++,
        event: (name, exitCode, session) => {
          const aside = this.sessions.goesOnWithout(session);
          // O aviso do editor vem depois, e até lá o programa reiniciado já pode ter começado.
          if (name === 'terminated') this.sessions.ended(session);
          this.runner.event(session, name, exitCode, aside);
        },
        output: (category, text) => this.runner.panel.printed(category, text),
        terminal: (pid) => this.runner.openedTerminal(pid),
      }),
      registerPauseOnErrors(() => readSettings().pauseOnErrors, log),
      view.onMessage((msg) => this.onMessage(msg)),
      vscode.debug.onDidTerminateDebugSession((session) => {
        const aside = this.sessions.goesOnWithout(session);
        this.sessions.ended(session);
        if (!aside) {
          this.stops.reset();
          this.setState('ended');
        }
        this.runner.sessionEnded(session, aside);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration('codeScope')) return;
        if (e.affectsConfiguration('codeScope.language')) this.view.reload();
        this.sendSettings();
        this.showCurrent();
      }),
      vscode.window.onDidChangeActiveTextEditor(() => this.editorChanged()),
      // Com a aba Saída aberta, trocar de arquivo não muda o editor ativo: só a aba e os editores visíveis.
      vscode.window.onDidChangeVisibleTextEditors(() => this.fileChanged()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.fileChanged()),
      vscode.extensions.onDidChange(() => this.sendMissingDebugger()),
      vscode.commands.registerCommand('codeScope.show', () => this.reveal()),
      vscode.commands.registerCommand('codeScope.run', () => this.runner.run()),
      vscode.commands.registerCommand('codeScope.trail', () => this.trail.go('list')),
      vscode.commands.registerCommand('codeScope.present', () => this.view.openPresentation()),
      vscode.commands.registerCommand('codeScope.openSession', () => this.openSession(false)),
      vscode.commands.registerCommand('codeScope.compareSession', () => this.openSession(true)),
      vscode.commands.registerCommand('codeScope.clearHistory', () => this.clearHistory()),
    );
  }

  private clearHistory() {
    this.history.clear();
    this.view.post({ type: 'reset' });
    // Sem passos e com a sessão encerrada, o painel diria que o programa não parou.
    this.setState(this.state === 'ended' ? 'idle' : this.state);
    this.runner.panel.cleared();
  }

  private onSessionStart(session: vscode.DebugSession) {
    this.log.info(`sessão iniciada: ${session.name} (type=${session.type})`);
    // Um processo que o programa abriu: os passos dele continuam no painel.
    if (!this.sessions.starts(session)) return;
    // O histórico da sessão anterior fica disponível até aqui. Aqui não se descarta leitura nenhuma:
    // a parada de outro programa, aberto junto com este, pode estar sendo lida.
    this.history.clear();
    this.threads.clear();
    this.declarations.clear();
    this.setState('running');
    this.view.post({ type: 'reset' });
    this.runner.sessionStarted(session);
    // Abrir aqui não adianta: logo depois o VS Code troca a barra lateral para
    // "Run and Debug" e cobre o painel. Abre na primeira parada.
    this.revealPending = readSettings().revealOnDebug;
  }

  /** Mostra o painel sem tirar o foco do editor, para o F10 continuar funcionando. */
  private async revealOnFirstStop() {
    if (!this.revealPending) return;
    this.revealPending = false;
    if (this.view.visible) return;
    await this.reveal();
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  }

  private async onStopped(session: vscode.DebugSession, threadId: number | undefined, reason?: string, text?: string) {
    const gen = this.stops.start();
    this.sessions.stopped(session);
    const thread = this.threads.of(session, threadId);
    // O painel deu o programa por encerrado quando outra sessão acabou, e esta continua.
    if (this.state !== 'running') this.setState('running');
    this.runner.stopped(session, threadId);
    const started = Date.now();
    try {
      let step: Step | undefined;
      try {
        step = await collectStep(session, threadId, {
          debugType: session.type,
          limits: readSettings().limits,
          readSource,
          projectDeclarations: (file, extensions) => this.declarations.get(file, extensions),
          thread,
          previous: this.history.lastOf(thread),
          missed: this.stops.missed,
          reason,
          errorText: text ?? (session.type === 'lldb' ? this.runner.panel.errors : undefined),
          stepped: this.lastStep !== undefined,
          renewed: () => this.renewals,
          dropped: () => !this.stops.isCurrent(gen),
        });
      } finally {
        // Sem await daqui até o push: quem olha vê o contador e o passo novo juntos, nunca um sem o outro.
        // A leitura descartada não conta: quem espera por ela quer a parada que veio depois.
        if (this.stops.isCurrent(gen)) this.stopsRead++;
      }
      // O Ruby do botão para antes do programa, e chama isso de pausa.
      if ((reason === 'step' || (reason === 'pause' && session.type === 'rdbg')) && !onDisk(step?.snapshot.file) && this.stops.isCurrent(gen) && (await this.runner.isOutside(session, threadId))) {
        // A leitura acabou: a parada que vem agora não pode contar esta como perdida.
        this.stops.finish(gen);
        await this.runner.leaveOutside(session);
        return;
      }
      if (!step) {
        if (reason === 'exception' && !this.history.last()) await this.runner.pausedOutside(session, threadId);
        return;
      }
      const collected = step.collected;
      if (!this.stops.isCurrent(gen)) return;
      if ((reason === 'step' || reason === 'breakpoint') && this.walksOn(session, threadId, collected, gen)) return;
      // O erro já apareceu: daqui o programa só tem de acabar.
      const failed = this.history.lastOf(thread);
      if (session.type === 'php' ? sameError(failed, collected.snapshot) : reason === 'step' && stillPanicking(failed, collected.snapshot)) {
        this.stops.finish(gen);
        await session.customRequest('continue', { threadId });
        return;
      }
      if (await this.runner.openedTwin(session, collected.snapshot.file)) return;
      const lost = this.stops.takeLost();
      if (lost > 0) collected.snapshot.skipped = lost;
      this.log.debug(`adaptador: ${collected.adapter.id} (sessão ${session.type}), coleta em ${Date.now() - started} ms`);
      this.log.debug('scopes', JSON.stringify(collected.raw.scopes));
      this.log.debug('locals', JSON.stringify(collected.raw.locals));
      this.log.debug('snapshot', JSON.stringify(collected.snapshot));
      this.lastRaw = collected.raw;
      this.runner.panel.beforeStep(collected.snapshot);
      this.history.push(collected.snapshot);
      // O passo já está no histórico. Abrir o painel demora, e a parada que vem nesse meio não pode contar este como perdido.
      this.stops.finish(gen);
      this.showCurrent();
      await this.revealOnFirstStop();
    } catch (err) {
      // O processo pode ter acabado no meio da leitura.
      if (this.stops.isCurrent(gen) && this.sessions.isOpen(session)) this.failed('falha ao ler variáveis', err);
    } finally {
      if (this.stops.isCurrent(gen)) this.runner.panel.readDone();
      this.stops.finish(gen);
    }
  }

  /** Parou de novo na mesma linha sem nada mudar: pede o mesmo passo outra vez, em vez de mostrar dois iguais. */
  private walksOn(session: vscode.DebugSession, threadId: number | undefined, { adapter, snapshot }: Collected, gen: number): boolean {
    const same = threadId !== undefined && !this.stops.missed && stopsAgain(adapter.repeatsStops, this.history.lastOf(snapshot.thread), snapshot);
    if (!same || !this.lastStep || this.repeated >= MAX_REPEATED) {
      this.repeated = 0;
      return false;
    }
    this.repeated++;
    this.stopsRead--;
    // A leitura acabou: a parada que vem agora não pode contar esta como perdida.
    this.stops.finish(gen);
    session.customRequest(this.lastStep, { threadId }).then(undefined, (err) => this.log.warn('não repetiu o passo', String(err)));
    return true;
  }

  private onMessage(msg: FromWebview) {
    if (this.runner.message(msg)) return;
    switch (msg.type) {
      case 'trail':
        void this.trail.go(msg.go);
        break;
      case 'ready':
        // Painel aberto (ou reaberto) depois dos eventos: manda o estado atual.
        this.sendSettings();
        this.sendMissingDebugger();
        this.view.post({ type: 'session', state: this.state });
        this.runner.panel.resend();
        this.trail.send();
        this.showCurrent();
        break;
      case 'back':
        if (this.history.back()) this.showCurrent();
        break;
      case 'forward':
        if (this.history.forward()) this.showCurrent();
        break;
      case 'goto':
        if (this.history.goto(msg.step)) this.showCurrent();
        break;
      case 'install-debugger':
        void vscode.commands.executeCommand('extension.open', msg.id);
        break;
      case 'language':
        void saveLanguage(msg.language);
        break;
      case 'feedback':
        void vscode.env.openExternal(vscode.Uri.parse(FEEDBACK_URL));
        break;
      case 'find':
        if (this.history.find(msg.query, msg.dir)) this.showCurrent();
        else this.view.post({ type: 'find-miss', query: msg.query });
        break;
      case 'save-session':
        void this.session().then((text) => saveFile(new TextEncoder().encode(text), 'code-scope.session.json', { JSON: ['json'] }));
        break;
      case 'save-page':
        void this.savePage();
        break;
      case 'open-session':
        void this.openSession(msg.compare);
        break;
      case 'compare-close':
        this.compared = undefined;
        this.showCurrent();
        break;
      case 'focus-editor':
        void vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
        break;
    }
  }

  /** A execução para compartilhar, com o texto dos arquivos por onde o programa passou. */
  private async session(): Promise<string> {
    const snapshots = this.history.all();
    const files = [...new Set(snapshots.map((s) => s.file))];
    const texts = await Promise.all(files.map(async (file) => [file, (await readSource(file))?.text] as const));
    return serializeSession(snapshots, Object.fromEntries(texts.filter((e): e is [string, string] => e[1] !== undefined)));
  }

  /** A execução num arquivo que abre em qualquer navegador, sem instalar nada. */
  async page(): Promise<string> {
    const [session, css, js] = await Promise.all([this.session(), this.view.bundled('viewer.css'), this.view.bundled('viewer.js')]);
    return viewerHtml({ language: uiLanguage(), css, js, session });
  }

  private async savePage() {
    const name = path.parse(this.history.last()?.file ?? '').name || 'code-scope';
    await saveFile(new TextEncoder().encode(await this.page()), `${name}.html`, { HTML: ['html'] });
  }

  /** Abre uma sessão salva para rever, ou só para comparar com a atual. */
  private async openSession(compare: boolean) {
    const language = uiLanguage();
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { JSON: ['json'] }, title: pickSession(language, compare) });
    if (!picked?.[0]) return;
    const snapshots = parseSession(new TextDecoder().decode(await vscode.workspace.fs.readFile(picked[0])));
    if (!snapshots) {
      void vscode.window.showErrorMessage(invalidSession(language));
      return;
    }
    if (compare) {
      this.compared = summarizeSession(snapshots);
    } else {
      this.stops.reset();
      this.history.load(snapshots);
      this.view.post({ type: 'reset' });
      this.setState('ended');
      await this.reveal();
    }
    this.showCurrent();
  }

  private async reveal() {
    await vscode.commands.executeCommand(`${this.view.viewId}.focus`);
  }

  private setState(state: SessionState) {
    this.state = state;
    this.view.post({ type: 'session', state });
  }

  private editorChanged() {
    this.seen = currentEditor()?.document;
    this.sendMissingDebugger();
    this.runner.editorChanged();
    this.trail.send();
  }

  private fileChanged() {
    if (currentEditor()?.document !== this.seen) this.editorChanged();
  }

  /** Na tela inicial, avisa se o arquivo aberto precisa de um debugger que não está instalado. */
  private sendMissingDebugger() {
    const file = currentEditor()?.document.fileName ?? '';
    const need = missingDebugger(file, (id) => vscode.extensions.getExtension(id) !== undefined);
    this.view.post({ type: 'debugger', missing: need && { id: need.install, label: need.label } });
  }

  private sendSettings() {
    this.view.post({ type: 'settings', animationSpeed: readSettings().animationSpeed });
  }

  private showCurrent() {
    const step = this.history.current();
    if (!step) return;
    const compare = this.compared && { current: this.history.summary(), saved: this.compared };
    const { frame, failure } = frameOrLine(step, readSettings().frame);
    this.view.post({ type: 'render', frame: { ...frame, ...(compare ? { compare } : {}) } });
    if (failure) this.failed('falha ao desenhar o passo', failure);
    this.runner.panel.shown(frame);
    void this.trail.shown(frame);
  }

  /** O passo que não deu para ler ou desenhar avisa no painel. */
  private failed(what: string, err: unknown) {
    this.lastError = err instanceof Error ? (err.stack ?? err.message) : String(err);
    this.log.error(what, err instanceof Error ? err : String(err));
    this.view.post({ type: 'error', text: readError(uiLanguage(), err) });
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }
}

/** Texto do arquivo; sem arquivo legível, o painel só mostra o número da linha. */
async function readSource(file: string): Promise<Source | undefined> {
  if (!file) return undefined;
  try {
    return toSource((await vscode.workspace.openTextDocument(vscode.Uri.file(file))).getText());
  } catch {
    return undefined;
  }
}
