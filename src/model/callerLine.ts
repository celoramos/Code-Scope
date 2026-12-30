import { sameFunction, stackSize, type CallChange } from './calls';
import { alignHeap } from './heapIdentity';
import type { Snapshot } from './snapshot';

/**
 * No gdb, a função termina e o programa já para na linha seguinte de quem chamou: o que a linha da chamada fez
 * com o resultado (total = soma(v)) acontece no mesmo passo. Este é o estado de quem chamou antes dessa linha,
 * já com o que a função mostrou enquanto rodava. undefined quando a linha da chamada ainda não terminou
 * (Java, JavaScript e Python param de novo nela).
 */
export function callerBefore(past: readonly Snapshot[], snapshot: Snapshot, calls: readonly CallChange[]): Snapshot | undefined {
  if (calls.length === 0 || calls.some((c) => c.kind !== 'return' || c.paused || c.what) || snapshot.jumped || snapshot.skipped) return undefined;
  const depth = stackSize(snapshot);
  let k = past.length - 1;
  while (k >= 0 && past[k] === snapshot) k--;
  const inside = past[k];
  const waiting = inside?.calls?.[depth - 1 - (inside.callsBelow?.total ?? 0)];
  if (!waiting || waiting.line === snapshot.line) return undefined;
  while (k >= 0 && stackSize(past[k]) > depth) k--;
  const before = past[k];
  if (!before || stackSize(before) !== depth || before.line !== waiting.line || before.file !== snapshot.file) return undefined;
  const state = { ...before, arrays: before.arrays.map((a) => shownInside(a, snapshot, inside)), ...mergedHeap(before, inside, snapshot) };
  // Enquanto a função rodava, o painel não via os objetos de quem chamou, e eles voltam com outro id inventado.
  const same = structuredClone(state);
  alignHeap(snapshot, same);
  return same;
}

/** A parada anterior na mesma chamada em que o último destes passos está. undefined quando ela acabou de começar. */
export function lastHere(past: readonly Snapshot[]): Snapshot | undefined {
  const now = past.at(-1);
  const top = now?.calls?.at(-1);
  for (let k = past.length - 2; now && k >= 0 && stackSize(past[k]) >= stackSize(now); k--) {
    if (stackSize(past[k]) > stackSize(now)) continue;
    const before = past[k].calls?.at(-1);
    return top && before && sameFunction(top, before) ? past[k] : undefined;
  }
  return undefined;
}

/**
 * A última parada com a chamada desta altura da pilha no topo, enquanto não se sabe que ela acabou. waiting: ela espera
 * outra, e por isso é a mesma ainda que tenha parado na chave do fim, onde o C++ chama os destrutores.
 */
export function lastStop(past: readonly Snapshot[], height: number, name: string, waiting = false): Snapshot | undefined {
  let k = past.length - 1;
  while (k >= 0 && stackSize(past[k]) > height) k--;
  const last = past[k];
  return last && stackSize(last) === height && last.calls?.at(-1)?.name === name && (waiting || !last.ends) ? last : undefined;
}

/** O array que a função deixou assim já foi contado lá dentro, com o nome que ele tinha lá. */
function shownInside(a: Snapshot['arrays'][number], snapshot: Snapshot, inside: Snapshot): Snapshot['arrays'][number] {
  const now = snapshot.arrays.find((x) => x.name === a.name);
  if (!now) return a;
  return leftSo(now, inside) ? now : a;
}

/** Um dos arrays da função ficou com estes itens. */
const leftSo = (now: Pick<Snapshot['arrays'][number], 'values' | 'rows'>, inside: Snapshot): boolean =>
  inside.arrays.some((x) => x.values.length === now.values.length && x.values.every((v, i) => v === now.values[i]) && JSON.stringify(x.rows) === JSON.stringify(now.rows));

/** Os objetos como estavam quando a função terminou. */
function mergedHeap(before: Snapshot, inside: Snapshot, snapshot: Snapshot): Pick<Snapshot, 'heap'> {
  if (!inside.heap && !before.heap) return {};
  const ids = new Set(inside.heap?.map((o) => o.id));
  const others = (before.heap ?? []).filter((o) => !ids.has(o.id)).map((o) => {
    const now = snapshot.heap?.find((x) => x.id === o.id);
    return { ...o, fields: o.fields.map((f) => {
      // O array que a função recebeu pode morar num campo: ordena(agenda.contatos, n).
      const is = f.items && now?.fields.find((x) => x.name === f.name);
      return is?.items && leftSo(is.items, inside) ? is : f;
    }) };
  });
  return { heap: [...(inside.heap ?? []), ...others] };
}
