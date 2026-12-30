import { stackSize } from './calls';
import { addressesAt, addressIn, ALL, field, named, objectAt, parsePath, rebuilt, textOf, waysTo, type Path } from './cPath';
import { objectNames } from './heapIdentity';
import { MESSAGES, type Language } from './messages';
import { usesName } from './names';
import { effectOf, type Release } from './release';
import type { Snapshot } from './snapshot';

/*
 * A memória que o programa de C ou C++ já devolveu. Depois do free(p) e do delete p, p continua com o endereço, mas o que
 * está lá é lixo: mostrar *p diria que o valor mudou. O debugger não avisa; quem diz é a linha que rodou. A lista guarda
 * endereços, e não nomes, porque outro ponteiro (q = p) ou quem chamou a função podem apontar para o mesmo lugar.
 */

/** Endereços guardados: um programa que libera uma lista enorme não precisa de todos. */
const MAX_FREED = 200;

export interface Now {
  /** Chamadas na pilha. */
  height: number;
  line: number;
  /** Texto do arquivo. */
  lines: readonly string[];
  /** O texto do arquivo com o dos outros em que as funções dele podem estar. */
  program: () => Promise<string>;
  /** O endereço que uma conta (p, l->prox) guarda na função parada. */
  addressOf: (expression: string) => Promise<string | undefined>;
}

/** Os endereços já devolvidos na parada de agora, vindos de um passo a partir de prev. */
export async function freedAddresses(prev: Snapshot, now: Now): Promise<string[]> {
  const before = stackSize(prev);
  // Entrou numa função: a linha da chamada ainda não terminou. Num desvio, o que a linha faz já foi contado.
  const ran = before < now.height || prev.detour ? '' : (prev.here?.code ?? prev.code ?? '');
  const effect = effectOf(ran, ran.includes('(') ? await now.program() : '', prev.condition?.result);
  // Rodou inteira uma função que pediu memória: qualquer endereço da lista pode estar em uso de novo.
  const freed = new Set(effect.allocates ? [] : prev.freed);
  if (!effect.allocates) {
    for (const r of effect.releases) {
      const found = released(prev, r);
      // O painel mostra um array pelos itens, sem o endereço.
      const place = textOf(r.path);
      const still = found.length === 0 && !r.links && !place.includes(`[${ALL}]`) && effect.kept(r.path) ? await now.addressOf(place) : undefined;
      for (const address of still ? [still] : found) freed.add(address);
    }
  }
  // Voltou para quem chamou, que já seguiu para outra linha: a da chamada (delete p) terminou. O que a função fez já se viu.
  const waiting = before > now.height ? prev.calls?.[now.height - 1 - (prev.callsBelow?.total ?? 0)]?.line : undefined;
  const finished = waiting !== undefined && waiting !== now.line ? effectOf(now.lines[waiting - 1] ?? '', '') : undefined;
  for (const r of finished?.releases ?? []) {
    const address = finished?.kept(r.path) ? await now.addressOf(textOf(r.path)) : undefined;
    if (address) freed.add(address);
  }
  for (const place of freed.size > 0 ? [...effect.fills, ...(finished?.fills ?? [])] : []) {
    const address = await now.addressOf(place);
    if (address === undefined) return [];
    freed.delete(address);
  }
  return [...freed].slice(-MAX_FREED);
}

/** Os endereços de um free, com os dos nós seguintes quando ele roda para todos. */
function released(s: Snapshot, { path, links, rest = [] }: Release): string[] {
  const inThis = rebuilt(path, (name) => field(named('this'), name), (at) => at) as Path;
  const starts = addressesAt(s, path);
  const waiting = starts.length > 0 ? starts : addressesAt(s, inThis);
  if (!links) return waiting;
  const nodes = new Set<string>();
  const next = (address: string, name: string): string[] => (objectAt(s, address)?.fields ?? []).flatMap((f) => (f.name === name ? (addressIn(f) ?? []) : []));
  for (let node = waiting.pop(); node !== undefined; node = waiting.pop()) {
    if (nodes.has(node)) continue;
    nodes.add(node);
    for (const link of links) waiting.push(...next(node, link));
  }
  return rest.reduce((found, name) => found.flatMap((address) => next(address, name)), [...nodes]);
}

/** O que se sabe da parada de agora quando se procura quem ficou para trás. */
export interface Reused {
  program: () => Promise<string>;
  /** Os endereços que continuam liberados. */
  freed: ReadonlySet<string>;
  /** Quem recebeu cada endereço neste passo. */
  given: ReadonlyMap<string, readonly string[]>;
}

/** As variáveis e os campos, com o nome que o código usa e o endereço que guardam. */
function pointersIn(s: Snapshot): { key: string; path: string; field?: string; address: string }[] {
  const ways = waysTo(s);
  return [
    ...(s.scalars ?? []).map((v) => ({ key: v.name, path: v.name, address: v.value })),
    ...(s.heap ?? []).flatMap((o) => {
      const way = ways.get(o.id);
      return way ? o.fields.map((f) => ({ key: `${o.id}.${f.name}`, path: `${way.path}${way.arrow ? '->' : '.'}${f.name}`, field: f.name, address: f.value })) : [];
    }),
  ];
}

/** Os campos que guardam o endereço de uma memória já liberada, na parada a que o F5 trouxe. places: o que o código acima dela liberou. */
export function goneFields(s: Snapshot, places: readonly string[]): Record<string, string> {
  const gone = places.length > 0 ? pointersIn(s).filter((h) => h.field !== undefined && places.includes(h.path) && /^0x[0-9a-f]*[1-9a-f]/.test(h.address)) : [];
  return Object.fromEntries(gone.map(({ key, address }) => [key, address]));
}

/** Quem continua com o endereço de uma memória que já foi liberada e que agora é de outro. last: a última parada nesta chamada. */
export async function staleHolders(last: Snapshot, { program, freed, given }: Reused): Promise<Record<string, string>> {
  const still = (key: string, address: string) => last.stale?.[key] === address || (last.freed?.includes(address) === true && !freed.has(address));
  const found = pointersIn(last).filter((h) => still(h.key, h.address));
  if (found.length === 0) return {};
  const code = last.here?.code ?? last.code ?? '';
  const effect = effectOf(code, code.includes('(') ? await program() : '', last.condition?.result);
  const kept = found.filter(({ path, field: name, address }) => {
    const at = parsePath(path);
    // O mesmo campo pode ser escrito por outro ponteiro: q->itens = ... muda p.itens.
    const same = (target: string) => target === path || (name !== undefined && usesName(target, name));
    return at && effect.kept(at) && !given.get(address)?.some(same) && !(name !== undefined && new RegExp(`(?:\\.|->)\\s*${name}\\s*=(?!=)`, 'u').test(code));
  });
  return Object.fromEntries(kept.map(({ key, address }) => [key, address]));
}

/** Os endereços liberados neste passo. */
export function justFreed(prev: Snapshot | undefined, next: Snapshot): ReadonlySet<string> {
  return new Set(next.freed?.filter((address) => !prev?.freed?.includes(address)));
}

/** Quem ainda guarda o endereço da memória que acabou de ser liberada. Se ninguém guarda mais, quem guardava. */
export function freedNote(prev: Snapshot, next: Snapshot, language: Language): string | undefined {
  const freed = justFreed(prev, next);
  const still = holders(next, freed);
  const names = still.length > 0 ? still : holders(prev, freed);
  return names.length > 0 ? MESSAGES[language].memoryFreed(names, still.length > 0) : undefined;
}

/** As variáveis, os campos e as posições que guardam um destes endereços. */
function holders(s: Snapshot, freed: ReadonlySet<string>): string[] {
  if (freed.size === 0) return [];
  const has = (address: string | null | undefined, holder?: string) => typeof address === 'string' && freed.has(address) && s.stale?.[holder ?? ''] !== address;
  const nameOf = objectNames(s);
  return [
    ...(s.refs ?? []).filter((r) => has(r.ref, r.name)).map((r) => r.name),
    ...(s.scalars ?? []).filter((v) => has(v.value, v.name)).map((v) => v.name),
    ...s.arrays.filter((a) => has(a.id)).map((a) => a.name),
    // O campo de um nó que também foi liberado não está mais lá.
    ...(s.heap ?? []).flatMap((o) => (has(o.id) || nameOf(o.id) === undefined ? [] : o.fields.filter((f) => has(f.at ?? f.ref ?? f.value, `${o.id}.${f.name}`)).map((f) => `${nameOf(o.id)}.${f.name}`))),
    ...s.arrays.flatMap((a) => a.values.flatMap((v, i) => (has(a.refs?.[i] ?? v) ? [`${a.name}[${i}]`] : []))),
  ];
}
