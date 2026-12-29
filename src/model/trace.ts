import { callDepth, copiesOf } from './calls';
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
  /** A célula mudou em relação à linha anterior. */
  changed: boolean[];
}

/** Linhas guardadas na tabela; o painel rola, mas mil linhas pesam no navegador. */
export const MAX_TRACE_ROWS = 200;
/**
 * Arrays maiores que isto mostram só os primeiros itens e "…": a célula precisa caber.
 * O tamanho entre colchetes ("[9]") seria lido como um array com o 9 dentro.
 */
const MAX_INLINE_ARRAY = 8;
const MAX_INLINE_MAP = 4;

/** "[1, 2, …]": os primeiros itens e reticências quando há mais. */
const inline = (items: string[], total: number, max: number, open: string, close: string) =>
  `${open}${items.slice(0, max).join(', ')}${total > Math.min(items.length, max) ? ', …' : ''}${close}`;

/** Variáveis do passo como texto, na ordem em que o painel mostra. */
export function traceValues(s: Snapshot): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of s.pointers) out.set(p.name, String(p.value));
  for (const v of s.scalars ?? []) out.set(v.name, v.value);
  for (const a of s.arrays) {
    if (a.rows) continue;
    if (a.kind === 'text') {
      out.set(a.name, `"${a.values.map((v) => v.slice(1, -1)).join('')}"`);
      continue;
    }
    out.set(a.name, inline(a.values, a.length, MAX_INLINE_ARRAY, '[', ']'));
  }
  for (const m of s.maps ?? []) {
    out.set(m.name, inline(m.entries.map((e) => `${e.key}: ${e.value}`), m.length, MAX_INLINE_MAP, '{', '}'));
  }
  return out;
}

/** Tabela dos passos 1..snapshots.length; first é o número do primeiro snapshot. */
export function traceTable(snapshots: readonly Snapshot[], first = 1, max = MAX_TRACE_ROWS): TraceTable {
  const columns: string[] = [];
  const seen = new Set<string>();
  const perStep = snapshots.map(traceValues);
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
  /** Os valores da última linha de cada thread. */
  const before = new Map<number | undefined, Map<string, string>>();
  const rows: TraceRow[] = perStep.map((values, k) => {
    const prev = before.get(snapshots[k].thread);
    before.set(snapshots[k].thread, values);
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
