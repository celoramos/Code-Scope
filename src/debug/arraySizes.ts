import type { DapStackFrame, DapVariable } from './dap';
import type { LanguageAdapter } from './adapters/adapter';
import { hexAddress, itemsFrom, type Locate } from './places';
import type { ArrayParameter } from '../model/arrayParameters';
import { allocatedBy, type Done } from '../model/blocks';
import { stackSize } from '../model/calls';
import { lastStop } from '../model/callerLine';
import { addressesAt, parsePath } from '../model/cPath';
import { masked } from '../model/cTypes';
import { arithmetic } from '../model/indexExpr';
import { IDENT } from '../model/names';
import type { Snapshot } from '../model/snapshot';
import { isThrough } from '../model/through';
import { sumAt } from '../model/valueAt';

/*
 * Quantos itens tem o array a que um ponteiro do C leva. O debugger só diz o endereço. O tamanho é o que o malloc pediu, na
 * hora em que pediu, ou o que a função recebeu ao ser chamada: depois disso o n pode mudar, e o array continua como estava.
 * Por isso o tamanho da memória pedida fica guardado pelo endereço e passa de um passo para o outro.
 */

/** O que o código diz dos ponteiros, na linha em que uma chamada está. */
export interface PointerCode {
  /** Os parâmetros da função: null nos que não são array. */
  parameters: ReadonlyMap<string, ArrayParameter | null>;
  /** O ponteiro anda pelo array (p++): ele aponta para uma posição de cada vez, e não é o array. */
  walks: (name: string) => boolean;
  /** O que ela já fez quando chega ali. */
  done: () => Done;
}

/** Os tamanhos que o passo sabe, pelo endereço. */
export interface KnownBlocks {
  /** Quantos itens cabem na memória que o programa pediu. */
  sizes: Map<string, number>;
  /** A que acabou de ser pedida com um tamanho que ninguém sabe. */
  unknown: ReadonlySet<string>;
  /** Quem recebeu cada endereço neste passo. */
  given: ReadonlyMap<string, readonly string[]>;
}

/** Endereços guardados: um programa com uma matriz enorme não precisa de todos. */
const MAX_BLOCKS = 200;
/** Bytes de um item, para nem perguntar por um endereço longe do bloco. */
const MAX_ITEM = 4096;
/** Linhas em que um comando pode continuar. */
const MAX_LINES = 10;
const NAME = new RegExp(`(?<![\\p{L}\\p{N}_$.]|->)${IDENT}`, 'gu');

export interface BlocksNow {
  height: number;
  file: string;
  line: number;
  lines: readonly string[];
  /** O texto do programa, com as funções que a linha chama. */
  program: () => Promise<string>;
  /** Os endereços da memória que já foi liberada. */
  freed: ReadonlySet<string>;
  /** O endereço que um lugar do código (v, p->itens) guarda na função parada. */
  addressOf: (place: string) => Promise<string | undefined>;
  /** Os endereços que as primeiras posições de um array de ponteiros (m, p->grade) guardam. */
  addressesIn: (place: string, count: number) => Promise<readonly (string | undefined)[]>;
  /** Quanto dá uma conta do código na função parada. */
  numberOf: (sum: string) => Promise<number | undefined>;
}

/** O que a linha pediu para cada posição de um array: m[*]. */
const EACH = '[*]';
/** Linhas de uma matriz cujo tamanho fica guardado. */
const MAX_ROWS = 100;

/** A memória pedida até a parada de agora: a de prev, com o que a linha que rodou pediu. */
export async function blocksAfter(prev: Snapshot, now: BlocksNow): Promise<KnownBlocks> {
  // O que saiu da lista dos liberados pode ser de outra coisa agora.
  const sizes = new Map(Object.entries(prev.blocks ?? {}).filter(([address]) => !prev.freed?.includes(address) || now.freed.has(address)));
  const unknown = new Set<string>();
  const given = new Map<string, string[]>();
  const before = stackSize(prev);
  const returned = before > now.height;
  const waiting = returned ? prev.calls?.[now.height - 1 - (prev.callsBelow?.total ?? 0)]?.line : undefined;
  let code = '';
  if (returned) code = waiting === undefined || waiting === now.line ? '' : statementAt(now.lines, waiting);
  // Entrou numa função: a linha da chamada ainda não terminou. Num desvio, o que a linha faz já foi contado.
  else if (before === now.height && !prev.detour) code = prev.file === now.file ? statementAt(now.lines, prev.line) : (prev.code ?? '');
  const asked = allocatedBy(code, code.includes('(') ? await now.program() : '', returned ? undefined : prev.condition?.result);
  for (const { target, count, maybe } of asked.filter((a) => !a.target.includes(EACH))) {
    const address = await now.addressOf(target);
    if (address === undefined) continue;
    given.set(address, [...(given.get(address) ?? []), target]);
    const known = sizes.get(address);
    // O que se viu lá dentro, linha por linha, vale mais.
    if (returned && known !== undefined) continue;
    const path = maybe && parsePath(target);
    // Ninguém sabe se o pedido aconteceu, e o endereço é o mesmo: só se a conta já dava o tamanho antes ela ainda o dá.
    if (path && (known !== undefined ? sumAt(count ?? '', prev) !== known : addressesAt(prev, path).includes(address))) continue;
    const size = count === undefined ? undefined : await now.numberOf(count);
    if (size === undefined) {
      sizes.delete(address);
      unknown.add(address);
    } else {
      sizes.set(address, size);
      unknown.delete(address);
    }
  }
  // As linhas de uma matriz, pedidas num laço: depois de se saber quantas são.
  for (const { target, count, maybe } of asked.filter((a) => a.target.endsWith(EACH))) {
    const holder = target.slice(0, -EACH.length);
    const at = maybe || holder.includes(EACH) ? undefined : await now.addressOf(holder);
    const rows = at === undefined ? undefined : sizes.get(at);
    const size = rows === undefined || count === undefined ? undefined : await now.numberOf(count);
    for (const row of size === undefined ? [] : await now.addressesIn(holder, Math.min(rows as number, MAX_ROWS))) if (row !== undefined && !(returned && sizes.has(row))) sizes.set(row, size as number);
  }
  return { sizes, unknown, given };
}

/** Os endereços guardados que caem dentro de um destes blocos. */
export async function insideOf(starts: ReadonlySet<string>, { sizes }: KnownBlocks, vars: readonly DapVariable[], adapter: LanguageAdapter, sizeOf: (v: DapVariable) => Promise<number | undefined>): Promise<string[]> {
  const held = vars.flatMap((v) => {
    const to = adapter.pointsTo?.(v);
    return to ? [{ item: { ...v, type: to.type }, to: to.address }] : [];
  });
  const out: string[] = [];
  for (const start of starts) {
    const items = sizes.get(start);
    const from = BigInt(start);
    const near = items === undefined ? [] : held.filter(({ to }) => to > from && to - from < BigInt(items * MAX_ITEM));
    if (items === undefined || near.length === 0) continue;
    // O tamanho de cada item é o do tipo de quem guarda o começo.
    const bytes = await sizeOf((held.find(({ to }) => to === from) ?? near[0]).item);
    for (const { to } of near) if (bytes !== undefined && to - from < BigInt(items * bytes)) out.push(hexAddress(to));
  }
  return out;
}

/** O comando que começa nesta linha, com as de baixo enquanto um parêntese dele não fecha. */
function statementAt(lines: readonly string[], line: number): string {
  let text = lines[line - 1] ?? '';
  const open = () => {
    const code = masked(text);
    return code.split('(').length > code.split(')').length;
  };
  for (let k = line; k < Math.min(lines.length, line + MAX_LINES) && open(); k++) text += `\n${lines[k]}`;
  return text;
}

/** Os que cabem no passo, os mais novos primeiro. */
export const blocksToKeep = (sizes: ReadonlyMap<string, number>): Snapshot['blocks'] => (sizes.size > 0 ? Object.fromEntries([...sizes].slice(-MAX_BLOCKS)) : undefined);

export interface SizeSource {
  adapter: LanguageAdapter;
  /** As chamadas do programa, a parada primeiro. */
  frames: readonly DapStackFrame[];
  /** Quantas chamadas há dela até a mais de baixo. */
  heightOf: (f: DapStackFrame) => number;
  nameOf: (f: DapStackFrame) => string;
  /** As variáveis que já receberam valor. Na chamada parada, com as globais que ela usa. */
  filledOf: (f: DapStackFrame) => Promise<readonly DapVariable[]>;
  codeOf: (f: DapStackFrame) => Promise<PointerCode | undefined>;
  numberOf: (sum: string, f: DapStackFrame) => Promise<number | undefined>;
  /** Os endereços que as primeiras posições de um array de ponteiros guardam. */
  addressesIn: (v: DapVariable, count: number, f: DapStackFrame) => Promise<readonly (string | undefined)[]>;
  locate: Locate;
  isGlobal: (v: DapVariable) => boolean;
  isFreed: (address: string) => boolean;
  /** Os passos de antes. */
  past: readonly Snapshot[];
  /** A função parada começou neste passo: nada dela rodou ainda. */
  entered: boolean;
  blocks: KnownBlocks;
}

/** Quantos itens o painel mostra em cada ponteiro que é array. frame: a chamada da variável; undefined para uma global. */
export type LengthOf = (v: DapVariable, frame?: DapStackFrame) => Promise<number | undefined>;

export function arraySizes(source: SizeSource): LengthOf {
  const { adapter, frames, blocks, numberOf } = source;
  const top = frames[0];
  const addressIn = (v: DapVariable) => {
    const to = adapter.pointsTo?.(v);
    // O int (*)[3], a linha de uma matriz, não aponta para uma variável só.
    return to ? hexAddress(to.address) : /^0x[0-9a-f]+/i.exec(v.value)?.[0].toLowerCase();
  };
  const lastOf = (f: DapStackFrame) => lastStop(source.past, source.heightOf(f), source.nameOf(f), f !== top);
  const doneIn = async (f: DapStackFrame): Promise<Done | undefined> => (await source.codeOf(f))?.done();
  /** O array que a variável já mostrava neste endereço. */
  const shownAt = (s: Snapshot | undefined, v: DapVariable, address: string) => s?.arrays.find((a) => a.name === v.name && a.id === address)?.length;

  /** O tamanho da memória que alguma das funções de baixo pediu. */
  const askedBelow = async (address: string, f: DapStackFrame): Promise<number | undefined> => {
    for (const g of frames.slice(frames.indexOf(f) + 1)) if (!blocks.sizes.has(address)) await lengthsIn(g);
    return blocks.sizes.get(address);
  };

  /** Quantos itens a função recebeu num parâmetro. */
  const received = async (v: DapVariable, address: string, p: ArrayParameter, f: DapStackFrame): Promise<number | undefined> => {
    const now = p.size === undefined ? undefined : await numberOf(p.size, f);
    const sure = p.size !== undefined && !p.guessed;
    if (sure && (!p.changes || (f === top && source.entered) || !(await doneIn(f))?.changed.has(p.size as string))) return now;
    // O inteiro já pode ser outro: vale o que se viu nesta mesma chamada ou o array de quem chamou.
    const before = shownAt(lastOf(f), v, address);
    if (before !== undefined && !(sure && now !== undefined && now > before)) return before;
    const block = sure ? undefined : blocks.sizes.get(address);
    if (block !== undefined) return block;
    const at = await source.locate(v, frames.indexOf(f) + 1);
    return at ? itemsFrom(at) : ((await askedBelow(address, f)) ?? now);
  };

  /** Quantos itens cabem na memória pedida que começa neste endereço. */
  const blockAt = async (address: string, group: readonly DapVariable[], f: DapStackFrame): Promise<number | undefined> => {
    if (blocks.unknown.has(address)) return undefined;
    const known = blocks.sizes.get(address);
    if (known !== undefined) return known;
    for (const v of group) {
      // A global pode ter recebido a memória em qualquer função que ainda não acabou.
      for (const g of source.isGlobal(v) ? frames : [f]) {
        if (g !== f && source.isGlobal(v) && (await source.filledOf(g)).some((x) => x.name === v.name && !source.isGlobal(x))) continue;
        const asked = (await doneIn(g))?.asked ?? [];
        const count = asked.find((a) => a.target === v.name)?.count;
        const size = count === undefined ? undefined : await numberOf(count, g);
        if (size === undefined) continue;
        // As linhas da matriz, quando cada posição dela também recebeu memória.
        const each = asked.find((a) => a.target === `${v.name}${EACH}` && !a.maybe)?.count;
        const length = each === undefined ? undefined : await numberOf(each, g);
        for (const row of length === undefined ? [] : await source.addressesIn(v, Math.min(size, MAX_ROWS), g)) if (row !== undefined && !blocks.sizes.has(row)) blocks.sizes.set(row, length as number);
        return size;
      }
    }
    for (const v of group) {
      const before = shownAt(lastOf(f), v, address) ?? (source.isGlobal(v) ? shownAt(source.past.at(-1), v, address) : undefined);
      if (before !== undefined) return before;
    }
    return askedBelow(address, f);
  };

  const readIn = async (f: DapStackFrame): Promise<ReadonlyMap<string, number>> => {
    const out = new Map<string, number>();
    const code = await source.codeOf(f);
    /** Os ponteiros que não são parâmetro, pelo endereço. */
    const free = new Map<string, DapVariable[]>();
    for (const v of await source.filledOf(f)) {
      const address = adapter.pointerSequence?.(v, '1') && addressIn(v);
      if (!address || source.isFreed(address)) continue;
      const p = source.isGlobal(v) ? undefined : code?.parameters.get(v.name);
      if (p === null || code?.walks(v.name)) continue;
      if (p === undefined || (p.replaced && code?.done().asked.some((a) => a.target === v.name))) {
        free.set(address, [...(free.get(address) ?? []), v]);
        continue;
      }
      const length = await received(v, address, p, f);
      if (length !== undefined) out.set(v.name, length);
    }
    for (const [address, group] of free) {
      const size = await blockAt(address, group, f);
      if (size === undefined) continue;
      blocks.sizes.set(address, size);
      for (const v of group) out.set(v.name, size);
    }
    return out;
  };

  const read = new Map<DapStackFrame, Promise<ReadonlyMap<string, number>>>();
  const lengthsIn = (f: DapStackFrame): Promise<ReadonlyMap<string, number>> => {
    const lengths = read.get(f) ?? readIn(f);
    read.set(f, lengths);
    return lengths;
  };
  return async (v, frame) => {
    // *v, o ponteiro que mora em outra função: quem já tem nome aqui aparece por ele.
    if (frame && isThrough(v.name)) {
      const address = adapter.pointerSequence?.(v, '1') && addressIn(v);
      if (!address || source.isFreed(address) || (await source.filledOf(frame)).some((x) => addressIn(x) === address)) return undefined;
      return blockAt(address, [v, { ...v, name: `(${v.name})` }], frame);
    }
    if (!frame) {
      const address = adapter.pointerSequence?.(v, '1') && addressIn(v);
      return address && !source.isFreed(address) ? blockAt(address, [v], top) : undefined;
    }
    return (await lengthsIn(frame)).get(v.name);
  };
}

/** A conta com os valores que as variáveis já mostram. undefined quando falta algum, ou quando a divisão jogaria fora o resto. */
export function plainSum(sum: string, vars: readonly DapVariable[]): number | undefined {
  if (sum.includes('/')) return undefined;
  return arithmetic(sum.replace(NAME, (name) => /^-?\d+(?![\w.])/.exec(vars.find((v) => v.name === name)?.value ?? '')?.[0] ?? '?'));
}
