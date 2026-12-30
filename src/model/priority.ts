import { everyArray } from './diff';
import { MESSAGES, type Language } from './messages';
import type { Snapshot } from './snapshot';

/*
 * Heap de prioridade (PriorityQueue, heapq). Por dentro é um array em que cada
 * posição i tem os filhos em 2i + 1 e 2i + 2. Uma entrada ou saída mexe em
 * várias posições, então a frase conta o que importa: quem entrou ou saiu e
 * quem ficou na raiz.
 */

/** Valores de a que sobram depois de tirar um de cada valor de b. */
function missing(a: string[], b: string[]): string[] {
  const rest = [...b];
  return a.filter((v) => {
    const i = rest.indexOf(v);
    if (i < 0) return true;
    rest.splice(i, 1);
    return false;
  });
}

/** Tira um e põe outro de uma vez: heapreplace e heappushpop. */
const REPLACE = /\bheap(?:replace|pushpop)\s*\(/;

/** O que dizer de cada heap. Sem entrada para um heap que mudou de outro jeito: valem as mudanças de um array. */
function told(prev: Snapshot, next: Snapshot, language: Language): Map<string, string[]> {
  const m = MESSAGES[language];
  const out = new Map<string, string[]>();
  const before = new Map(everyArray(prev).map((a) => [a.name, a]));
  for (const a of everyArray(next)) {
    const p = before.get(a.name);
    if (a.kind !== 'heap' || !p) continue;
    const added = missing(a.values, p.values);
    const removed = missing(p.values, a.values);
    const entered = added.map((v) => m.priorityIn(a.name, v, a.values[0]));
    const left = removed.map((v) => m.priorityOut(a.name, v, a.values[0]));
    if (added.length > 1 && removed.length === 0) out.set(a.name, [m.priorityManyIn(a.name, added, a.values[0])]);
    else if (added.length + removed.length === 1 || (added.length === 1 && removed.length === 1 && REPLACE.test(prev.code ?? ''))) out.set(a.name, [...left, ...entered]);
  }
  return out;
}

export function priorityNotes(prev: Snapshot, next: Snapshot, language: Language): string[] {
  return [...told(prev, next, language).values()].flat();
}

/** Heaps que já têm a própria frase: o array por dentro não precisa ser contado posição por posição. */
export function priorityNames(prev: Snapshot | undefined, next: Snapshot): Set<string> {
  return new Set(prev ? told(prev, next, 'pt').keys() : []);
}
