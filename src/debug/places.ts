import type { DapStackFrame, DapVariable } from './dap';
import type { LengthOf } from './arraySizes';
import type { Session } from './dapCollector';
import type { LanguageAdapter, PointedPlace } from './adapters/adapter';
import type { Snapshot } from '../model/snapshot';
import { waysTo } from '../model/cPath';
import { IDENT, usesName } from '../model/names';

/*
 * O nome do lugar para onde um ponteiro do C aponta: &x, &v[2], &p->topo, &turma[1].idade. O debugger só diz o endereço.
 * Quem mora nele sai de perguntar o endereço das variáveis ("&x"), na função parada e nas que esperam por ela, e de ver
 * em que pedaço da variável, ou do struct para onde ela aponta, o endereço cai. Memória a que nenhuma variável leva fica
 * sem nome, e o painel mostra o endereço.
 */

/** Perguntas por passo: cada uma é uma ida ao debugger. */
const MAX_QUESTIONS = 24;
/** Um struct dentro do outro: turma.alunos[2].nascimento.ano. */
const MAX_DEPTH = 3;
/** Depois de muitos nós (lista->prox->prox->prox...), o nome diz menos do que o endereço. */
const MAX_PATH = 80;

export interface Place {
  /** &x, &v[2], &m[1][2], &p->topo ou, quando a função parada tem outra variável com o nome, &x (main). */
  label: string;
  /** Como se escreve o que está lá: x, v[2], p->topo. */
  path: string;
  /** A variável em que o caminho começa, e a chamada em que ela vive; uma global não vive em nenhuma. */
  root: DapVariable;
  frame?: DapStackFrame;
  /** Quantos itens há dali até o fim do array. Em 0, o lugar vem logo depois do último, e não guarda nada. */
  left: number;
  /** O lugar é uma posição de um array, ainda que de um item só. */
  array: boolean;
}

export interface PlaceSource {
  session: Session;
  adapter: LanguageAdapter;
  /** As chamadas do programa, a parada primeiro. */
  frames: readonly DapStackFrame[];
  nameOf: (f: DapStackFrame) => string;
  localsOf: (f: DapStackFrame) => Promise<readonly DapVariable[]>;
  /** As que já receberam valor: o endereço que está nas outras é lixo. */
  filledOf: (f: DapStackFrame) => Promise<readonly DapVariable[]>;
  open: (v: DapVariable) => Promise<DapVariable[]>;
  /** O tipo é um struct ou uma classe do programa. */
  isStruct: (type: string) => boolean;
  /** Quantos itens tem o array a que um ponteiro leva. */
  lengthOf: LengthOf;
  /** O texto da linha em que cada chamada está. */
  codeOf: (f: DapStackFrame) => Promise<string>;
  /** As globais que o programa declara, e as que o passo já leu. */
  globals: readonly string[];
  outer: readonly DapVariable[];
  previous?: Snapshot;
}

/** Um pedaço da memória que o programa conhece: o que uma variável guarda, ou o que está onde um ponteiro aponta. */
interface Block {
  /** Um valor que começa neste endereço, para abrir os campos dele, e a chamada em que perguntar por eles. */
  v: DapVariable;
  frame: DapStackFrame;
  base: bigint;
  type: string;
  /** As medidas do array; vazio quando é um valor só. */
  sizes: readonly number[];
  /** Chega-se nele por um ponteiro: p->topo, e não p.topo. */
  pointed?: boolean;
}

/** O resto do caminho dentro de um pedaço: "[1].notas[2]", "->topo". */
type Spot = Pick<Place, 'left' | 'array'> & { tail: string };

/** Onde o lugar pode estar. rank: a ordem da procura: 0 é a do passo anterior; 1, a que está escrita na linha; 2, as outras. */
interface Candidate {
  rank: number;
  find: () => Promise<Place | undefined>;
}

/** O lugar que o painel já mostrou: "&p->topo", "&v (main)". */
const LABEL = /^&(.+?)(?: \((.+)\))?$/u;
/** A variável em que o caminho começa: p em "p->topo", l em "(*l)->prox". */
const ROOT = new RegExp(IDENT, 'u');
/** O struct de um campo escrito na linha, quando mais de uma seta leva até ele: aux->prox em &aux->prox->valor. */
const WRITTEN = new RegExp(`(?<=(?<!&)&\\s*)${IDENT}(?:\\s*(?:->|\\.)\\s*${IDENT}|\\s*\\[\\s*(?:\\d+|${IDENT})\\s*\\])+(?=\\s*->)`, 'gu');

export const hexAddress = (address: bigint): string => `0x${address.toString(16)}`;

/** Quantos itens há do lugar até o fim do array. undefined quando ali mora uma variável só. */
export const itemsFrom = (at: Place): number | undefined => (at.array ? at.left : undefined);

/** O lugar para onde a variável aponta. from: a chamada a partir da qual procurar (0 é a parada). */
export type Locate = (v: DapVariable, from?: number) => Promise<Place | undefined>;

export interface PlaceFinder {
  locate: Locate;
  /** O lugar dentro de um dos objetos do desenho, quando só um campo de outro leva até ele: p.topo->valor. */
  locateIn: (v: DapVariable, step: Pick<Snapshot, 'heap' | 'refs' | 'arrays'>) => Promise<Pick<Place, 'label' | 'path'> | undefined>;
  /** O endereço de uma variável da função parada. */
  addressOf: (v: DapVariable) => Promise<string | undefined>;
  /** O endereço de um campo de um struct que mora em address. */
  fieldAddress: (type: string, address: string, field: DapVariable) => Promise<string | undefined>;
  /** Quantos bytes a variável ocupa. */
  sizeOf: (v: DapVariable) => Promise<number | undefined>;
  /** Onde mora o primeiro dos itens, se eles moram um depois do outro, com este tamanho. home: o endereço do array, quando já se sabe. */
  startOf: (array: DapVariable, items: readonly DapVariable[], size: number, home?: string) => Promise<bigint | undefined>;
}

export function placeFinder(source: PlaceSource): PlaceFinder {
  const { session, adapter, frames, previous, isStruct, lengthOf } = source;
  const top = frames[0];
  const answers = new Map<string, Promise<DapVariable | undefined>>();
  let questions = 0;
  const shown = (name: string) => previous?.scalars?.find((s) => s.name === name)?.value;

  const ask = (expression: string, frame: DapStackFrame, limited = true): Promise<DapVariable | undefined> => {
    const key = `${frame.id}:${expression}`;
    const known = answers.get(key);
    if (known) return known;
    if (limited && ++questions > MAX_QUESTIONS) return Promise.resolve(undefined);
    const answer = evaluate(session, expression, frame.id);
    answers.set(key, answer);
    return answer;
  };
  const addressAt = async (expression: string, frame: DapStackFrame, limited = true): Promise<bigint | undefined> => {
    const text = /0x[0-9a-f]+/i.exec((await ask(`&${expression}`, frame, limited))?.value ?? '')?.[0];
    return text === undefined ? undefined : BigInt(text);
  };
  const addressOf = (v: DapVariable, frame: DapStackFrame, limited = true) => addressAt(v.evaluateName ?? v.name, frame, limited);
  /** Os tipos que só têm nome com a palavra struct na frente: os do C sem typedef. */
  const tagged = new Set<string>();
  const bytesOf = async (type: string): Promise<bigint | undefined> => {
    const known = adapter.sizeOf?.(type);
    if (known !== undefined) return BigInt(known);
    for (const name of [type, `struct ${type}`]) {
      const bytes = Number((await ask(`sizeof(${name})`, top))?.value);
      if (Number.isInteger(bytes) && bytes > 0) {
        if (name !== type) tagged.add(type);
        return BigInt(bytes);
      }
      if (type.includes(' ')) return undefined;
    }
    return undefined;
  };

  /** Onde moram os itens de um std::vector. */
  const itemsOf = async (v: DapVariable, frame: DapStackFrame, limited = true): Promise<{ first: DapVariable; start: bigint; count: number } | undefined> => {
    const away = adapter.itemsAway?.(v);
    for (const [first, end] of away?.ends ?? []) {
      const [a, b] = [await ask(first, frame, limited), await ask(end, frame, limited)];
      const [start, after] = [a && adapter.pointsTo?.(a), b && adapter.pointsTo?.(b)];
      const bytes = start && after && (await bytesOf(start.type));
      if (a && bytes) return { first: { ...a, evaluateName: `(${first})` }, start: start.address, count: Number((after.address - start.address) / bytes) };
      // Vazio: os dois são NULL, e a outra biblioteca não tem o que dizer.
      if (a) return undefined;
    }
    return undefined;
  };

  /** Os campos de cada tipo, abertos no primeiro valor dele que apareceu, e a que distância do começo cada um fica. */
  const layouts = new Map<string, Promise<{ block: Block; fields: DapVariable[] }>>();
  const starts = new Map<string, bigint>();
  const fieldsIn = async (v: DapVariable): Promise<DapVariable[]> => {
    const all = await source.open(v);
    const fields: DapVariable[] = [];
    for (const f of adapter.objectFields?.(all) ?? all) fields.push(...(adapter.baseClass?.(f) === undefined ? [f] : await fieldsIn(f)));
    return fields;
  };
  const layoutOf = (b: Block) => {
    const read = async () => {
      const v = b.sizes.length > 0 && !b.pointed ? await firstItem(b.v, b.sizes.length) : b.v;
      return { block: b, fields: v ? await fieldsIn(v) : [] };
    };
    const layout = layouts.get(b.type) ?? read();
    layouts.set(b.type, layout);
    return layout;
  };
  const firstItem = async (v: DapVariable, depth: number): Promise<DapVariable | undefined> => {
    const item: DapVariable | undefined = (await source.open(v))[0];
    return item && depth > 1 ? firstItem(item, depth - 1) : item;
  };
  const startOf = async (type: string, f: DapVariable, block: Block, limited = true): Promise<bigint | undefined> => {
    const key = `${type}.${f.name}`;
    const known = starts.get(key);
    if (known !== undefined) return known;
    // Pelo endereço do struct: o nome que o CodeLLDB dá aos campos de *raiz (raiz.*raiz.esq) nem ele entende.
    const owner = `((${tagged.has(type) ? 'struct ' : ''}${type} *)${hexAddress(block.base)})`;
    const at = (await addressAt(`${owner}->${f.name}`, block.frame, limited)) ?? (await addressOf(f, block.frame, limited));
    if (at !== undefined) starts.set(key, at - block.base);
    return starts.get(key);
  };

  /** O que há a tantos bytes do começo de um pedaço: ele mesmo, uma posição dele ou um campo de um struct. */
  const spotIn = async (b: Block, to: PointedPlace, distance: bigint, depth = 0): Promise<Spot | undefined> => {
    const own = b.type === to.type || (to.type === 'void' && depth === 0);
    if (distance < 0n || (own ? to.text && b.sizes.length > 0 : to.type === 'void' || depth > MAX_DEPTH || !isStruct(b.type))) return undefined;
    if (own && b.sizes.length === 0) return distance === 0n ? { tail: '', left: 1, array: false } : undefined;
    const bytes = await bytesOf(b.type);
    if (!bytes) return undefined;
    const length = b.sizes.reduce((x, y) => x * y, 1);
    const index = Number(distance / bytes);
    const rest = distance % bytes;
    // Logo depois do fim de um campo começa o campo seguinte, e não um lugar do array.
    if (own) return rest === 0n && index <= length && (depth === 0 || index < length) ? { tail: indexes(b.sizes, index), left: length - index, array: true } : undefined;
    if (index >= length) return undefined;
    const { block, fields } = await layoutOf(b);
    for (const f of fields) {
      const field = adapter.storage?.(f);
      if (!field || (field.type !== to.type && !isStruct(field.type))) continue;
      const start = await startOf(b.type, f, block);
      if (start === undefined || start > rest) continue;
      const found = await spotIn({ v: f, frame: block.frame, base: block.base + start, ...field }, to, rest - start, depth + 1);
      if (found) return { ...found, tail: `${indexes(b.sizes, index)}${b.pointed && b.sizes.length === 0 ? '->' : '.'}${f.name}${found.tail}` };
    }
    return undefined;
  };

  const placeAt = async (path: string, root: DapVariable, frame: DapStackFrame | undefined, spot: Spot): Promise<Place> => {
    const hidden = frame && frame !== top && (await source.localsOf(top)).some((x) => x.name === root.name);
    const whole = `${path}${spot.tail}`;
    return { label: `&${whole}${hidden ? ` (${source.nameOf(frame)})` : ''}`, path: whole, root, frame, left: spot.left, array: spot.array };
  };

  /** O nome do lugar de cada ponteiro para ponteiro já procurado. Dois que apontam um para dentro do outro não têm fim. */
  const located = new Map<DapVariable, Place | undefined>();
  const placeOf = async (v: DapVariable, k: number): Promise<Place | undefined> => {
    if (located.has(v)) return located.get(v);
    located.set(v, undefined);
    const place = await locate(v, k);
    located.set(v, place);
    return place;
  };

  const pointsToStruct = (type: string) => type.endsWith(' *') && isStruct(type.slice(0, -2));
  /** O struct para onde uma conta do programa aponta: lista->prox, tabela[3]. */
  const structAt = async (expression: string, frame: DapStackFrame): Promise<Block | undefined> => {
    const answer = await ask(expression, frame);
    const v = answer && { ...answer, evaluateName: `(${expression})` };
    const to = v && adapter.pointsTo?.(v);
    return to && isStruct(to.type) ? { v, frame, base: to.address, type: to.type, sizes: [], pointed: true } : undefined;
  };

  /** Onde o lugar pode estar, na ordem em que vale a pena perguntar. */
  const candidatesFor = async (v: DapVariable, to: PointedPlace, from: number): Promise<Candidate[]> => {
    const [, path = '', holder] = LABEL.exec(shown(v.name) ?? '') ?? [];
    const before = ROOT.exec(path)?.[0];
    const found: Candidate[] = [];
    const rankOf = (name: string, code: string) => (name === before ? 0 : name === 'this' || usesName(code, name) ? 1 : 2);
    const inside = async (b: Block | undefined, name: string, root: DapVariable, frame?: DapStackFrame): Promise<Place | undefined> => {
      const spot = b && (await spotIn(b, to, to.address - b.base));
      return spot && placeAt(name, root, frame, spot);
    };

    /** A variável c, com os campos dela. */
    const add = (c: DapVariable, code: string, frame?: DapStackFrame) => {
      const own = adapter.storage?.(c);
      if (!own || (own.type !== to.type && to.type !== 'void' && !isStruct(own.type)) || (to.text && own.type === to.type && own.sizes.length > 0)) return;
      const find = async () => {
        const base = await addressOf(c, frame ?? top);
        return base === undefined ? undefined : inside({ v: c, frame: frame ?? top, base, ...own }, c.name, c, frame);
      };
      // A referência (int &x) mora no mesmo endereço da variável de verdade, que dá o nome quando aparece.
      found.push({ rank: rankOf(c.name, code) + (/&$/.test((c.type ?? '').trim()) ? 3 : 0), find });
    };
    /** Um item do std::vector c. */
    const addItems = (c: DapVariable, code: string, frame?: DapStackFrame) => {
      const away = adapter.itemsAway?.(c);
      if (!away || (away.type !== to.type && !isStruct(away.type))) return;
      const find = async () => {
        const range = await itemsOf(c, frame ?? top);
        return range && inside({ v: range.first, frame: frame ?? top, base: range.start, type: away.type, sizes: [range.count], pointed: true }, c.name, c, frame);
      };
      found.push({ rank: rankOf(c.name, code), find });
    };
    /** O que está onde o ponteiro c aponta: o array que ele percorre, o struct, ou o struct a que outro ponteiro leva. */
    const addPointed = async (c: DapVariable, code: string, k: number, frame?: DapStackFrame) => {
      const start = adapter.pointsTo?.(c);
      if (!start || to.type === 'void') return;
      const rank = rankOf(c.name, code);
      const block = { v: c, frame: frame ?? top, base: start.address, type: start.type, pointed: true };
      if (start.type === to.type || isStruct(start.type)) {
        const find = async () => {
          const length = await lengthOf(c, frame);
          return length || start.type !== to.type ? inside({ ...block, sizes: length ? [length] : [] }, c.name, c, frame) : undefined;
        };
        found.push({ rank, find });
      }
      if (!pointsToStruct(start.type)) return;
      const find = async () => {
        const [child] = await source.open(c);
        const at = child && adapter.pointsTo?.(child);
        const spot = at && at.type !== to.type && (await spotIn({ ...block, v: child, base: at.address, type: at.type, sizes: [] }, to, to.address - at.address));
        if (!spot) return undefined;
        const known = frame && (await placeOf(c, k));
        return known ? placeAt(known.path, known.root, known.frame, spot) : placeAt(`(*${c.name})`, c, frame, spot);
      };
      found.push({ rank, find });
    };

    /** O struct a que uma conta leva, na primeira chamada em que a variável dela existe. */
    const follow = (expression: string, calls: readonly DapStackFrame[]) => async () => {
      const name = ROOT.exec(expression)?.[0];
      for (const frame of calls) {
        const root = (await source.localsOf(frame)).find((x) => x.name === name);
        if (root) return inside(await structAt(expression, frame), expression, root, frame);
      }
      const root = source.outer.find((x) => x.name === name);
      return root && inside(await structAt(expression, top), expression, root);
    };
    // O ponteiro andou um passo (fim = &(*fim)->prox) ou continua onde estava: o caminho de antes leva até lá.
    if (before && path !== before) {
      const calls = frames.slice(from).filter((f) => !holder || source.nameOf(f) === holder);
      const container = path.slice(0, Math.max(path.lastIndexOf('->'), 0));
      if (container && container !== before) found.push({ rank: 0, find: follow(container, calls) });
      if (pointsToStruct(to.type)) found.push({ rank: 0.5, find: follow(path, calls) });
    }
    const lines: string[] = [];
    for (let k = from; k < frames.length; k++) {
      const code = k === 0 ? (previous?.here?.code ?? previous?.code ?? '') : await source.codeOf(frames[k]);
      lines.push(code);
      const filled = new Set((await source.filledOf(frames[k])).map((c) => c.name));
      for (const c of await source.localsOf(frames[k])) {
        if (c === v || (k === 0 && c.name === v.name)) continue;
        add(c, code, frames[k]);
        if (!filled.has(c.name)) continue;
        addItems(c, code, frames[k]);
        await addPointed(c, code, k, frames[k]);
      }
      const vars = await source.localsOf(frames[k]);
      for (const [written] of to.type === 'void' ? [] : code.matchAll(WRITTEN)) {
        const plain = written.replace(/\s+/g, '').replace(/\[([^\d\]]+)\]/g, (at, name: string) => `[${vars.find((x) => x.name === name)?.value ?? name}]`);
        found.push({ rank: 1, find: follow(plain, [frames[k]]) });
      }
    }
    const code = lines.join('\n');
    const addGlobal = async (c: DapVariable) => {
      add(c, code);
      addItems(c, code);
      await addPointed(c, code, 0);
    };
    const known = new Set(source.outer.map((c) => c.name));
    for (const c of source.outer) if (c.name !== v.name) await addGlobal(c);
    // A global que só quem chamou usa: perguntar por todas custaria uma ida ao debugger para cada.
    for (const name of source.globals) {
      if (known.has(name) || !usesName(code, name)) continue;
      const c = await ask(name, top);
      if (c) await addGlobal({ ...c, name, evaluateName: name });
    }
    return found.sort((a, b) => a.rank - b.rank);
  };

  const locate: Locate = async (v, from = 0) => {
    const to = adapter.pointsTo?.(v);
    if (!to) return undefined;
    if (to.symbol && source.globals.includes(to.symbol.name)) {
      const { name, offset } = to.symbol;
      const holder = source.outer.find((x) => x.name === name) ?? (await ask(name, top));
      const own = holder && adapter.storage?.(holder);
      if (!holder || !own) return undefined;
      const c = { ...holder, name, evaluateName: name };
      const spot = await spotIn({ v: c, frame: top, base: to.address - BigInt(offset), ...own }, to, BigInt(offset));
      return spot && placeAt(name, c, undefined, spot);
    }
    // Já se sabia que ali não mora variável nenhuma: perguntar de novo dá o mesmo.
    if (from === 0 && shown(v.name) === hexAddress(to.address)) return undefined;
    /** Logo depois do fim de um array pode morar outra variável, e o nome dela vale mais, a não ser que nada fale dela. */
    let after: { place: Place; rank: number } | undefined;
    for (const { rank, find } of await candidatesFor(v, to, from)) {
      if (after && rank > after.rank) break;
      const place = await find();
      if (place && place.path.length > MAX_PATH) continue;
      if (place && place.left > 0) return place;
      if (place) after ??= { place, rank };
    }
    return after?.place;
  };
  const locateIn: PlaceFinder['locateIn'] = async (v, step) => {
    const to = adapter.pointsTo?.(v);
    if (!to || to.type === 'void') return undefined;
    const ways = waysTo(step);
    for (const o of step.heap ?? []) {
      const base = /^0x[0-9a-f]+/.exec(o.id)?.[0];
      const way = ways.get(o.id);
      const distance = base === undefined ? -1n : to.address - BigInt(base);
      if (!way || o.type === to.type || distance < 0n || distance >= ((await bytesOf(o.type)) ?? 0n)) continue;
      const block = await structAt(`(${tagged.has(o.type) ? 'struct ' : ''}${o.type} *)${base}`, top);
      const spot = block && (await spotIn(block, to, distance));
      const path = spot && `${way.path}${way.arrow ? '->' : '.'}${spot.tail.slice(2)}`;
      if (path && path.length <= MAX_PATH) return { path, label: `&${path}` };
    }
    return undefined;
  };
  return {
    locate,
    locateIn,
    addressOf: async (v) => {
      const address = await addressOf(v, top, false);
      return address === undefined ? undefined : hexAddress(address);
    },
    fieldAddress: async (type, address, field) => {
      const base = BigInt(address);
      const start = await startOf(type, field, { v: field, frame: top, base, type, sizes: [] }, false);
      return start === undefined ? undefined : hexAddress(base + start);
    },
    sizeOf: async (v) => {
      const type = adapter.storage?.(v).type;
      const bytes = type === undefined ? undefined : await bytesOf(type);
      return bytes === undefined ? undefined : Number(bytes);
    },
    startOf: async (array, items, size, home) => {
      const to = adapter.pointsTo?.(array);
      if (to) return to.address;
      if (adapter.storage?.(array).sizes.length) return home === undefined ? addressOf(array, top, false) : BigInt(home);
      if (adapter.itemsAway?.(array)) return (await itemsOf(array, top, false))?.start;
      // O std::deque guarda os itens em vários pedaços.
      const first = await addressOf(items[0], top, false);
      const last = items.length > 1 ? await addressOf(items[items.length - 1], top, false) : first;
      return first !== undefined && last === first + BigInt(size * (items.length - 1)) ? first : undefined;
    },
  };
}

/** [1][2]: a posição número index de um array com estas medidas. */
function indexes(sizes: readonly number[], index: number): string {
  let rest = index;
  return sizes
    .map((_, d) => {
      const each = sizes.slice(d + 1).reduce((a, b) => a * b, 1);
      const i = Math.floor(rest / each);
      rest -= i * each;
      return `[${i}]`;
    })
    .join('');
}

export async function evaluate(session: Session, expression: string, frameId: number): Promise<DapVariable | undefined> {
  try {
    const { result, ...rest } = (await session.customRequest('evaluate', { expression, frameId, context: 'watch' })) as { result?: string; type?: string; variablesReference?: number };
    return result === undefined ? undefined : { ...rest, name: expression, value: result, variablesReference: rest.variablesReference ?? 0 };
  } catch {
    // register, variável que o compilador tirou: ela não tem endereço.
    return undefined;
  }
}
