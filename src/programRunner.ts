import * as vscode from 'vscode';
import { InputWatch } from './core/inputWatch';
import { ProgramOutput } from './core/programOutput';
import { ProgramPhase } from './core/programPhase';
import type { History } from './model/history';
import { readsInput } from './model/input';
import { outputView } from './model/output';
import type { Snapshot } from './model/snapshot';
import type { FromWebview, ToWebview } from './webview/scopeViewProvider';

/*
 * O que o programa escreve na tela, quando ele espera a pessoa digitar e quando acaba.
 */

export interface RunnerHost {
  readonly history: History;
  /** Há uma sessão de debug aberta. */
  running(): boolean;
  post(msg: ToWebview): void;
  /** Redesenha o passo em que o painel está. */
  show(): void;
}

const wait = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

export class ProgramRunner implements vscode.Disposable {
  private readonly output = new ProgramOutput();
  private readonly phase = new ProgramPhase();
  private readonly input: InputWatch;
  /** A parada chegou, e as variáveis ainda estão sendo lidas. */
  private reading = false;
  private terminalPid?: number;
  /** Textos dos programas que podem perguntar alguma coisa, para saber se a pergunta aberta é um input. */
  private readonly asks = new Map<string, boolean>();

  constructor(private readonly host: RunnerHost) {
    this.input = new InputWatch({
      asking: () => this.isAsking(),
      changed: (on) => void this.sendWaiting(on),
      wait,
    });
  }

  // ---------- O que o controlador avisa ----------

  sessionStarted() {
    this.output.clear();
    this.phase.reset();
    this.input.stopped();
    this.asks.clear();
    this.reading = false;
  }

  sessionEnded(session: vscode.DebugSession) {
    // Só aqui: o terminal abre antes de o editor avisar que a sessão começou.
    if (!session.parentSession) this.terminalPid = undefined;
    this.reading = false;
    this.input.stopped();
    const last = this.host.history.last();
    if (this.phase.finished && last && !last.exception && !last.finished) {
      last.finished = { printed: this.output.take() };
      this.host.show();
    }
    this.flushOutput();
  }

  /** A parada chegou; as variáveis ainda vão ser lidas. */
  stopped() {
    this.reading = true;
    if (this.input.asking && this.output.question) this.output.add('stdout', '\n');
    this.input.stopped();
  }

  /** O passo vai para o histórico: leva o que o programa escreveu até ele. */
  beforeStep(snapshot: Snapshot) {
    this.reading = false;
    const printed = this.output.take();
    if (printed) snapshot.printed = printed;
  }

  /** A leitura terminou, com passo ou não. */
  readDone() {
    this.reading = false;
    this.flushOutput();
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

  /** Pedidos dos botões; false quando a mensagem é de outra parte do painel. */
  message(msg: FromWebview): boolean {
    if (msg.type === 'type') void this.type(msg.text);
    else return false;
    return true;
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
    this.input.stopped();
  }
}
