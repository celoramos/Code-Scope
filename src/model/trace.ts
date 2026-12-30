import { callChanges, callDepth, copiesOf, stackSize } from './calls';
import { arrayText, mapText, nullValues } from './held';
import type { Snapshot } from './snapshot';

/**
 * Teste de mesa: uma linha por passo, uma coluna por variável, como o
 * professor pede para fazer no papel. Cada célula diz o valor da variável
 * naquele passo; vazia quando ela ainda não existe ou já saiu de escopo.
 */
export interface TraceTable {
  columns: string[];
  /** Há recursão ou chamadas aninhadas: cada linha diz em que chamada estava. */
  showCalls: boolean;
  rows: TraceRow[];
  /** Passos mais antigos que ficaram de fora por causa do limite de linhas. */
  hidden: number;
}

export interface TraceRow {
  /** Número do passo no histórico, a partir de 1. */
  step: number;
  line: number;
  /** Função em que o passo parou; "fatorial #3" na terceira chamada empilhada dela. */
  call?: string;
  values: (string | undefined)[];
  /** A célula mudou em relação à linha anterior da mesma chamada: na volta, o que quem chamou já tinha não mudou. */
  changed: boolean[];
}

/** Linhas guardadas na tabela; o painel rola, mas mil linhas pesam no navegador. */
export const MAX_TRACE_ROWS = 200;
/** Entradas de um dicionário numa célula: cada uma tem a chave e o valor. */
const MAX_INLINE_MAP = 4;

/** Variáveis do passo como texto, na ordem em que o painel mostra. */
export function traceValues(s: Snapshot): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of s.pointers) out.set(p.name, String(p.value));
  for (const v of s.scalars ?? []) out.set(v.name, v.value);
  for (const a of s.arrays) if (!a.rows) out.set(a.name, arrayText(a));
  for (const m of s.maps ?? []) out.set(m.name, mapText(m, MAX_INLINE_MAP));
  return out;
}

/**
 * Os valores de cada passo. A que ora guarda um valor, ora null, diz null; a que só guarda objetos fica no desenho deles.
 * A matriz também, do começo ao fim: antes de ter linhas, e depois de o free as levar, ela é um array de endereços.
 */
export function traceSteps(snapshots: readonly Snapshot[]): Map<string, string>[] {
  const grids = new Set(snapshots.flatMap((s) => s.arrays.flatMap((a) => (a.rows ? [a.name] : []))));
  const steps = snapshots.map((s) => traceValues(s.arrays.some((a) => grids.has(a.name)) ? { ...s, arrays: s.arrays.filter((a) => !grids.has(a.name)) } : s));
  const names = new Set(steps.flatMap((values) => [...values.keys()]));
  steps.forEach((values, i) => nullValues(snapshots[i]).forEach(([name, value]) => names.has(name) && values.set(name, value)));
  return steps;
}

/** Tabela dos passos 1..snapshots.length; first é o número do primeiro snapshot. */
export function traceTable(snapshots: readonly Snapshot[], first = 1, max = MAX_TRACE_ROWS): TraceTable {
  const columns: string[] = [];
  const seen = new Set<string>();
  const perStep = traceSteps(snapshots);
  for (const values of perStep) {
    for (const name of values.keys()) {
      if (!seen.has(name)) {
        seen.add(name);
        columns.push(name);
      }
    }
  }

  // A coluna da chamada só aparece quando alguma vez houve duas funções do aluno em andamento, na mesma thread ou não.
  const showCalls = snapshots.some((s) => callDepth(s) > 1 || s.thread !== snapshots[0].thread);
  /** De cada thread, a última parada e os valores da última linha de cada chamada em andamento, de baixo para cima. */
  const threads = new Map<number | undefined, { last: Snapshot; open: Map<string, string>[] }>();
  const rows: TraceRow[] = perStep.map((values, k) => {
    const s = snapshots[k];
    const own = threads.get(s.thread);
    // Da chamada que saiu ou que acabou de entrar para cima, tudo é novo.
    const open = own?.open.slice(0, Math.min(...callChanges(own.last, s).map((c) => c.depth), own.open.length)) ?? [];
    const top = Math.max(0, stackSize(s) - 1);
    const prev = own && (open[top] ?? new Map<string, string>());
    open[top] = values;
    threads.set(s.thread, { last: s, open });
    const call = showCalls ? callLabel(snapshots[k]) : undefined;
    return {
      step: first + k,
      line: snapshots[k].line,
      ...(call ? { call } : {}),
      values: columns.map((c) => values.get(c)),
      changed: columns.map((c) => prev !== undefined && values.get(c) !== undefined && values.get(c) !== prev.get(c)),
    };
  });
  const hidden = Math.max(0, rows.length - max);
  return { columns, showCalls, rows: rows.slice(hidden), hidden };
}

/** "fatorial", ou "fatorial #3" quando há três chamadas dela empilhadas. */
function callLabel(s: Snapshot): string | undefined {
  const top = s.calls?.at(-1);
  if (!top || top.program) return undefined;
  if (top.kind && top.kind !== 'class') return 'ƒ';
  const copies = copiesOf(s, top);
  return copies > 1 ? `${top.name} #${copies}` : top.name;
}
