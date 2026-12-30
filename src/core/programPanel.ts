import type { AnimationSpeed } from '../animationSpeed';
import type { Frame } from '../model/frame';
import type { History } from '../model/history';
import { readsInput } from '../model/input';
import { outputView } from '../model/output';
import type { Snapshot } from '../model/snapshot';
import type { BrokenView } from '../model/syntaxErrors';
import type { FromWebview, ToWebview } from '../webview/scopeViewProvider';
import { InputWatch } from './inputWatch';
import { Player, readingTime } from './player';
import { ProgramOutput } from './programOutput';
import { ProgramPhase } from './programPhase';

/*
 * Os botões do painel que andam pelo programa, a tela dele e a resposta ao input(), sem saber em que editor
 * estão. Cada editor abre o programa do jeito dele e avisa aqui o que o debugger contou.
 */

export type StepKind = 'over' | 'into';

/** Uma leitura comum leva milésimos de segundo; uma coleção enorme numa máquina lenta, alguns segundos. */
const SLOW_MS = 10_000;

export interface ProgramHost {
  readonly history: History;
  /** Há uma sessão de debug aberta. */
  running(): boolean;
  post(msg: ToWebview): void;
  /** Redesenha o passo em que o painel está. */
  show(): void;
  speed(): AnimationSpeed;
  /** Nome do arquivo que o "Ver rodando" abriria. */
  program(): string | undefined;
  /** Pede um passo ao debugger. */
  step(kind: StepKind): void;
  /** Texto de um arquivo do programa, se já estiver à mão. */
  source(file: string): string | undefined;
  /** Por onde a resposta chega ao programa; sem isso, a pessoa responde no terminal. */
  keyboard(): Promise<((line: string) => void) | undefined>;
  /** Chama fn depois de ms; devolve como cancelar. */
  wait(fn: () => void, ms: number): () => void;
}

export class ProgramPanel {
  /** O programa foi pedido e ainda não parou na primeira linha. */
  starting = false;
  /** O programa parou em alguma linha desde que começou. */
  everStopped = false;
  private readonly output = new ProgramOutput();
  private readonly phase = new ProgramPhase();
  private readonly player: Player;
  private readonly input: InputWatch;
  /** A parada chegou, e as variáveis ainda estão sendo lidas. */
  private reading = false;
  /** Está demorando: o painel avisa, em vez de parecer travado. */
  private slow = false;
  private cancelSlow?: () => void;
  /** O erro que não deixou o programa começar, para o painel reaberto. */
  private broken?: () => BrokenView;
  /** Os arquivos que podem perguntar alguma coisa, para saber se a pergunta aberta é um input. */
  private readonly asks = new Map<string, boolean>();

  constructor(private readonly host: ProgramHost) {
    const wait = (fn: () => void, ms: number) => host.wait(fn, ms);
    this.player = new Player({ advance: () => this.advance(), changed: () => this.sendControls(), wait });
    this.input = new InputWatch({ asking: () => this.isAsking(), changed: (on) => void this.sendWaiting(on), wait });
  }

  // ---------- O que o editor avisa ----------

  /** root: a sessão que o editor abriu, e não uma filha dela (o js-debug abre uma). */
  sessionStarted(root: boolean) {
    if (root) this.everStopped = false;
    this.broken = undefined;
    this.output.clear();
    this.phase.reset();
    this.input.stopped();
    this.asks.clear();
    this.setReading(false);
    this.sendControls();
  }

  sessionEnded() {
    this.starting = false;
    this.setReading(false);
    this.input.stopped();
    const last = this.host.history.last();
    if (this.phase.finished && last && !last.exception && !last.finished) {
      last.finished = { printed: this.output.take() };
      this.host.show();
    }
    this.flushOutput();
    this.player.stop();
    this.sendControls();
  }

  /** A parada chegou; as variáveis ainda vão ser lidas. */
  stopped() {
    this.setReading(true);
    this.everStopped = true;
    if (this.input.asking && this.output.question) this.output.add('stdout', '\n');
    this.input.stopped();
  }

  /** O passo vai para o histórico: leva o que o programa escreveu até ele. */
  beforeStep(snapshot: Snapshot) {
    this.starting = false;
    this.setReading(false);
    const printed = this.output.take();
    if (printed) snapshot.printed = printed;
  }

  /** A leitura terminou, com passo ou não. */
  readDone() {
    this.setReading(false);
    this.flushOutput();
  }

  private setReading(on: boolean) {
    this.reading = on;
    this.cancelSlow?.();
    this.cancelSlow = on ? this.host.wait(() => this.setSlow(true), SLOW_MS) : undefined;
    this.setSlow(false);
  }

  private setSlow(slow: boolean) {
    if (this.slow === slow) return;
    this.slow = slow;
    this.sendControls();
  }

  /** Um passo foi desenhado. */
  shown(frame: Frame) {
    this.sendControls();
    this.player.shown(readingTime([...frame.explanation, ...(frame.error?.sentences ?? [])], this.host.speed()));
  }

  /** Pedido ao debugger, do painel ou do próprio editor: "next", "continue", "disconnect"... */
  request(command: string) {
    this.phase.request(command);
    if (this.phase.moving && !this.reading) this.input.moved();
  }

  /** Evento do debugger: "stopped", "exited", "terminated"... */
  event(name: string, exitCode?: number) {
    this.phase.event(name, exitCode);
  }

  printed(category: string | undefined, text: string | undefined) {
    if (!this.output.add(category, text)) return;
    this.input.printed();
    this.flushOutput();
  }

  /** As mensagens de erro da linguagem, que não são da tela do programa. */
  get errors(): string {
    return this.output.errors;
  }

  /** O painel abriu (ou reabriu) sem passos: manda de novo o que ele mostrava. */
  resend() {
    this.sendControls();
    if (this.broken && !this.host.history.last()) this.host.post({ type: 'broken', problem: this.broken() });
  }

  /** O painel foi limpo. */
  cleared() {
    this.broken = undefined;
    this.sendControls();
  }

  /** O programa não começou, e o painel diz por quê. Montado a cada envio, porque o idioma pode mudar no meio. */
  showBroken(problem: () => BrokenView) {
    this.broken = problem;
    this.host.post({ type: 'broken', problem: problem() });
  }

  /** O painel está mostrando por que o programa não começou. */
  get isBroken(): boolean {
    return this.broken !== undefined;
  }

  stop() {
    this.player.stop();
  }

  dispose() {
    this.player.stop();
    this.input.stopped();
  }

  /** Pedidos dos botões; false quando a mensagem é de outra parte do painel. */
  message(msg: FromWebview): boolean {
    if (msg.type === 'next') this.next('over');
    else if (msg.type === 'step-into') this.next('into');
    else if (msg.type === 'play') this.player.toggle();
    else if (msg.type === 'type') void this.type(msg.text);
    else return false;
    return true;
  }

  sendControls() {
    const running = this.host.running();
    const run = running ? undefined : this.host.program();
    this.host.post({
      type: 'controls',
      ...(run ? { run } : {}),
      live: running && this.host.history.last() !== undefined,
      playing: this.player.playing,
      page: true,
      ...(this.starting ? { starting: true } : {}),
      ...(this.slow ? { slow: true } : {}),
    });
  }

  // ---------- Andar ----------

  /** Revendo o passado, anda no histórico; no passo mais recente, no programa. */
  private next(kind: StepKind): boolean {
    if (this.host.history.forward()) {
      this.host.show();
      return true;
    }
    if (!this.host.running() || !this.host.history.last()) return false;
    // Um passo de cada vez: o clique que chega antes da hora não vira dois passos.
    if (!this.phase.moving && !this.reading) this.host.step(kind);
    return true;
  }

  /** O play entra nas funções do arquivo: é o que quem está começando quer ver. */
  private advance(): boolean {
    const last = this.host.history.last();
    const atEnd = this.host.history.current()?.snapshot === last;
    if (atEnd && last?.exception) return false;
    return this.next(atEnd && last?.enters ? 'into' : 'over');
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
    // A pergunta pode estar dentro de uma função que o passo rodou inteira.
    return this.output.leftOpen && this.fileAsks(last.file);
  }

  private fileAsks(file: string): boolean {
    let asks = this.asks.get(file);
    if (asks === undefined) {
      asks = this.host.source(file)?.split(/\r?\n/).some((line) => readsInput(line, file)) ?? false;
      this.asks.set(file, asks);
    }
    return asks;
  }

  private async sendWaiting(on: boolean) {
    const question = this.output.question;
    const canType = on && (await this.host.keyboard()) !== undefined;
    if (on !== this.input.asking) return;
    this.host.post({ type: 'waiting', on, ...(on ? { question, canType } : {}) });
  }

  private async type(text: string) {
    const keyboard = await this.host.keyboard();
    // Entre o clique e aqui o programa pode ter acabado, e o terminal voltado a ser do sistema.
    if (!keyboard || !this.input.asking || !this.host.running()) return;
    const line = text.replace(/[\r\n]+/g, ' ');
    keyboard(line);
    this.output.add('stdout', `${line}\n`);
    this.input.typed();
  }
}
