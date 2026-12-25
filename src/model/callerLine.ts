import type { CallChange } from './calls';
import { alignHeap } from './heapIdentity';
import type { Snapshot } from './snapshot';

const depthOf = (s: Snapshot) => (s.callsBelow?.total ?? 0) + (s.calls?.length ?? 0);

/**
 * No gdb, a função termina e o programa já para na linha seguinte de quem chamou: o que a linha da chamada fez
 * com o resultado (total = soma(v)) acontece no mesmo passo. Este é o estado de quem chamou antes dessa linha,
 * já com o que a função mostrou enquanto rodava. undefined quando a linha da chamada ainda não terminou
 * (Java, JavaScript e Python param de novo nela).
 */
export function callerBefore(past: readonly Snapshot[], snapshot: Snapshot, calls: readonly CallChange[]): Snapshot | undefined {
  if (calls.length === 0 || calls.some((c) => c.kind !== 'return' || c.paused || c.what) || snapshot.jumped || snapshot.skipped) return undefined;
  const depth = depthOf(snapshot);
  let k = past.length - 1;
  while (k >= 0 && past[k] === snapshot) k--;
  const inside = past[k];
  const waiting = inside?.calls?.[depth - 1 - (inside.callsBelow?.total ?? 0)];
  if (!waiting || waiting.line === snapshot.line) return undefined;
  while (k >= 0 && depthOf(past[k]) > depth) k--;
  const before = past[k];
  if (!before || depthOf(before) !== depth || before.line !== waiting.line || before.file !== snapshot.file) return undefined;
  const state = { ...before, arrays: before.arrays.map((a) => shownInside(a, snapshot, inside)), ...mergedHeap(before, inside) };
  // Enquanto a função rodava, o painel não via os objetos de quem chamou, e eles voltam com outro id inventado.
  const same = structuredClone(state);
  alignHeap(snapshot, same);
  return same;
}

/** O array que a função deixou assim já foi contado lá dentro, com o nome que ele tinha lá. */
function shownInside(a: Snapshot['arrays'][number], snapshot: Snapshot, inside: Snapshot): Snapshot['arrays'][number] {
  const now = snapshot.arrays.find((x) => x.name === a.name);
  if (!now) return a;
  const same = inside.arrays.some((x) => x.values.length === now.values.length && x.values.every((v, i) => v === now.values[i]) && JSON.stringify(x.rows) === JSON.stringify(now.rows));
  return same ? now : a;
}

/** Os objetos como estavam quando a função terminou. */
function mergedHeap(before: Snapshot, inside: Snapshot): Pick<Snapshot, 'heap'> {
  if (!inside.heap) return {};
  const ids = new Set(inside.heap.map((o) => o.id));
  return { heap: [...inside.heap, ...(before.heap ?? []).filter((o) => !ids.has(o.id))] };
}
