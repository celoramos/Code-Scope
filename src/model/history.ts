import { countStep, type Counts } from './focus';
import { sameThread } from './sameThread';
import { findStep, summarizeSession, type SessionSummary } from './session';
import type { Snapshot } from './snapshot';

/** Passos guardados por sessão. Um laço longo com F5 não deve encher a memória. */
export const MAX_STEPS = 1000;

export interface Step {
  snapshot: Snapshot;
  /** Os dois passos de antes, na mesma thread. */
  prev?: Snapshot;
  older?: Snapshot;
  /** Todos os passos até este, do mais antigo ao atual: base do teste de mesa. */
  past: readonly Snapshot[];
  /** As contas do algoritmo até este passo, com os que já saíram do histórico. */
  counts?: Counts;
  /** Posição a partir de 1, como o contador mostra. */
  index: number;
  total: number;
}

/**
 * Histórico de snapshots com um cursor. Navegar só muda o cursor: a execução
 * do programa não volta.
 */
export class History {
  private items: Snapshot[] = [];
  /** As contas até cada passo, somadas quando ele entra: quem sai do histórico continua contado. */
  private counts: Counts[] = [];
  private cursor = -1;

  /** Um passo novo sempre leva o cursor para o fim, mesmo se o aluno estava revendo. */
  push(snapshot: Snapshot) {
    this.items.push(snapshot);
    const own = sameThread(this.items);
    this.counts.push(countStep(this.counts.at(-1), snapshot, own.at(-2), own.at(-3)));
    if (this.items.length > MAX_STEPS) {
      this.items.shift();
      this.counts.shift();
    }
    this.cursor = this.items.length - 1;
  }

  /** O passo mais recente, onde quer que o cursor esteja. */
  last(): Snapshot | undefined {
    return this.items.at(-1);
  }

  /** Os passos desta thread (Snapshot.thread), do mais antigo ao mais recente. */
  of(thread: number | undefined): Snapshot[] {
    return this.items.filter((s) => s.thread === thread);
  }

  /** Cópia de todos os snapshots, do mais antigo ao mais novo. */
  all(): Snapshot[] {
    return [...this.items];
  }

  /** O que esta execução já fez, para pôr ao lado de outra. */
  summary(): SessionSummary {
    return summarizeSession(this.items, this.counts.at(-1));
  }

  /** Troca o histórico por uma sessão salva, com o cursor no primeiro passo. */
  load(snapshots: readonly Snapshot[]) {
    this.clear();
    snapshots.slice(-MAX_STEPS).forEach((s) => this.push(s));
    this.cursor = Math.min(this.cursor, 0);
  }

  /** Leva o cursor ao próximo passo que combina com a busca; false se não houver. */
  find(query: string, dir: 1 | -1): boolean {
    const found = findStep(this.items, this.cursor, query, dir);
    if (found === undefined) return false;
    this.cursor = found;
    return true;
  }

  clear() {
    this.items = [];
    this.counts = [];
    this.cursor = -1;
  }

  back(): boolean {
    if (this.cursor <= 0) return false;
    this.cursor--;
    return true;
  }

  forward(): boolean {
    if (this.cursor >= this.items.length - 1) return false;
    this.cursor++;
    return true;
  }

  /** Pula para o passo n (a partir de 1); valores fora do intervalo param na ponta. */
  goto(n: number): boolean {
    if (this.items.length === 0) return false;
    const target = Math.min(Math.max(Math.round(n), 1), this.items.length) - 1;
    if (target === this.cursor) return false;
    this.cursor = target;
    return true;
  }

  current(): Step | undefined {
    const snapshot = this.items[this.cursor];
    if (!snapshot) return undefined;
    const past = this.items.slice(0, this.cursor + 1);
    const own = sameThread(past);
    return {
      snapshot,
      prev: own.at(-2),
      older: own.at(-3),
      past,
      counts: this.counts[this.cursor],
      index: this.cursor + 1,
      total: this.items.length,
    };
  }
}
