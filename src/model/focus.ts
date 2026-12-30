import { diff } from './diff';
import { afterAhead } from './forHeader';
import { indexAccesses, type IndexAccess } from './indexExpr';
import { MESSAGES, type Language } from './messages';
import { sameThread } from './sameThread';
import type { Snapshot } from './snapshot';

/*
 * O que os algoritmos de busca e ordenação fazem com o array, além de trocar
 * valores: comparar duas posições e ir estreitando o pedaço que ainda
 * interessa. Aqui sai o que destacar em cada array e as contas que se usam
 * para comparar algoritmos (quantas comparações, quantas trocas).
 */

export interface ArrayFocus {
  /** Posições que a condição da próxima linha compara. */
  compare?: number[];
  /** Pedaço que a busca ainda olha, entre duas variáveis como inicio e fim. */
  range?: { from: number; to: number; names: [string, string] };
}

/** Pares de variáveis que marcam as pontas de um intervalo. */
const RANGE_PAIRS: [RegExp, RegExp][] = [
  [/^(inicio|ini|comeco|começo)$/i, /^(fim|final)$/i],
  [/^(lo|low|baixo)$/i, /^(hi|high|alto)$/i],
  [/^(left|l|esq|esquerda)$/i, /^(right|r|dir|direita)$/i],
  [/^(start|begin)$/i, /^(end|stop)$/i],
];

export function arrayFocus(s: Snapshot): Record<string, ArrayFocus> {
  const out: Record<string, ArrayFocus> = {};
  const get = (name: string) => (out[name] ??= {});

  // Comparação: a condição que vai rodar lê posições de um array.
  if (s.condition) {
    for (const a of tested(s)) {
      const arr = s.arrays.find((x) => x.name === a.array);
      if (!arr || a.index === undefined || a.index < 0 || a.index >= arr.length) continue;
      const f = get(a.array);
      f.compare = [...new Set([...(f.compare ?? []), a.index])];
    }
  }

  // Intervalo: as duas pontas existem e cabem no array (fim pode ter passado do começo).
  for (const [startRe, endRe] of RANGE_PAIRS) {
    const start = s.pointers.find((p) => startRe.test(p.name));
    const end = s.pointers.find((p) => endRe.test(p.name));
    if (!start || !end) continue;
    for (const arr of s.arrays) {
      if (arr.rows || (arr.kind && arr.kind !== 'array' && arr.kind !== 'list')) continue;
      const n = arr.length;
      if (start.value < 0 || start.value > n || end.value < -1 || end.value >= n) continue;
      get(arr.name).range = { from: start.value, to: end.value, names: [start.name, end.name] };
    }
    break;
  }
  return out;
}

/**
 * Curvas de crescimento: quantas comparações faz um algoritmo log n, n, n log n
 * e n². O painel não diz qual o programa segue: os passos pulados com F5 não
 * são contados, então a contagem só vale como "até aqui".
 */
export type Growth = 'log' | 'n' | 'nlogn' | 'n2';

export interface AlgorithmStats {
  /** Vezes que o programa comparou posições de um array numa condição. */
  comparisons: number;
  swaps: number;
  /** O n: tamanho do maior array comparado. */
  size?: number;
  /** Valor de cada curva para o n do programa e para um n grande, onde a diferença aparece. */
  curves?: { size: number; values: Record<Growth, number> }[];
}

/** O n grande da comparação: com 1000 posições, n² já é um milhão. */
const BIG_N = 1000;

/** Posições que a condição lê. No for, com os valores que o começo ou o passo ainda vão deixar. */
function tested(s: Snapshot): IndexAccess[] {
  return s.condition ? indexAccesses(s.condition.text, s.condition.ahead ? afterAhead(s, s.condition.ahead) : s) : [];
}

/** O que o programa fez do começo até um passo; size é 0 enquanto nenhum array foi comparado. */
export interface Counts {
  steps: number;
  comparisons: number;
  swaps: number;
  size: number;
}

const NOTHING_YET: Counts = { steps: 0, comparisons: 0, swaps: 0, size: 0 };

/** Soma um passo às contas dos que vieram antes dele. */
export function countStep(before: Counts = NOTHING_YET, s: Snapshot, prev?: Snapshot, older?: Snapshot): Counts {
  let { comparisons, swaps, size } = before;
  // Num desvio do C++, a condição é a da parada anterior.
  const accesses = s.condition?.ahead?.again || s.detour ? [] : tested(s);
  if (accesses.length > 0) comparisons++;
  for (const a of accesses) size = Math.max(size, s.arrays.find((x) => x.name === a.array)?.length ?? 0);
  if (prev) swaps += diff(prev, s, older).filter((c) => c.kind === 'swap').length;
  return { steps: before.steps + 1, comparisons, swaps, size };
}

/** Contas do começo até o último destes passos. */
export const countSteps = (past: readonly Snapshot[]): Counts =>
  past.reduce((before, s, k) => {
    const own = sameThread(past.slice(0, k + 1));
    return countStep(before, s, own.at(-2), own.at(-3));
  }, NOTHING_YET);

export function algorithmStats({ comparisons, swaps, size }: Counts): AlgorithmStats {
  if (size === 0) return { comparisons, swaps };
  const curves = [size, BIG_N].map((n) => ({ size: n, values: growthTable(n) }));
  return { comparisons, swaps, size, curves };
}

/** O valor de cada curva para um n: o que o painel mostra lado a lado. */
export function growthTable(n: number): Record<Growth, number> {
  const log2 = Math.log2(n);
  return { log: Math.max(1, Math.round(log2)), n, nlogn: Math.round(n * log2), n2: n * n };
}

/** O intervalo encolheu: a busca descartou um pedaço. */
export function rangeNote(prev: Snapshot | undefined, next: Snapshot, language: Language): string | undefined {
  if (!prev) return undefined;
  const before = arrayFocus(prev);
  const after = arrayFocus(next);
  for (const [name, f] of Object.entries(after)) {
    const r = f.range;
    const p = before[name]?.range;
    if (!r || !p || (r.from === p.from && r.to === p.to)) continue;
    const m = MESSAGES[language];
    if (r.from > r.to) return m.rangeEmpty(name);
    const dropped = p.to - p.from + 1 - (r.to - r.from + 1);
    if (dropped > 0) return m.rangeNarrowed(name, r.from, r.to, dropped);
  }
  return undefined;
}
