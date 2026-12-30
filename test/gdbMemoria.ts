import { DEFAULT_FRAME_OPTIONS, makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Language } from '../src/model/messages';
import type { Snapshot } from '../src/model/snapshot';
import { LiveSession, stepOf, type Raw } from './debuggerFalso';

/*
 * Um gdb de mentira com a memória do programa: as variáveis de cada chamada, o que elas apontam e as respostas de "&x"
 * e de "*(int (*)[3])v". Os formatos são os do cppdbg real com o gdb do w64devkit.
 */

/** Os campos de um struct. A parte herdada é o campo "Animal (base)". */
export interface Fields {
  [name: string]: Var;
}
/** Tipo como o gdb escreve, valor e endereço. Num array, os itens separados por vírgula; num struct, os campos. */
export type Var = [type: string, value: string | Fields, at?: number];

export interface Call {
  fn: string;
  line: number;
  vars: Record<string, Var>;
}

export interface Memory {
  /** O que o malloc e o new deram: tipo e valor em cada endereço. Num struct, os campos. */
  heap?: Record<number, Var | Fields>;
  globals?: Record<string, Var>;
  /** Arrays de structs, pelo endereço do começo: o array da variável, cujo valor aqui é vazio. */
  structs?: Record<number, { type: string; items: Fields[] }>;
  /** O que um ponteiro de outro tipo mostra no mesmo endereço: por um Animal *, só os campos de Animal. */
  seenAs?: Record<string, Record<number, Fields>>;
  /** O que cada nome de tipo do programa é: o gdb segue o Lista até os campos, mas escreve "Lista". */
  types?: Record<string, string>;
  /** Bytes de cada struct. */
  sizes?: Record<string, number>;
  /** Os itens de cada std::vector, pelo nome dele: onde o primeiro mora e quantos são. O que há em cada um está em structs ou em heap. */
  vectors?: Record<string, { item: string; at: number; count: number }>;
  /** O CodeLLDB dá a *raiz um nome que ele mesmo não entende: raiz.*raiz. */
  oddPaths?: true;
  /** O debugger não lê a memória crua. */
  noBytes?: true;
  /** Respostas a outras contas. */
  ask?: Record<string, Var>;
  /** O F5 trouxe o programa até aqui: ninguém viu as linhas do meio. */
  jump?: true;
}

/** Uma parada: as chamadas, a do topo primeiro, e o resto da memória. */
export type Stop = [Call[], Memory?];

const VECTOR = /^(?:const )?std::vector</;
const SIZE: Record<string, number> = { char: 1, 'unsigned char': 1, 'signed char': 1, uint8_t: 1, int8_t: 1, int: 4, float: 4, double: 8 };
export const hex = (n: number) => `0x${n.toString(16)}`;

/** As respostas do gdb para as variáveis de cada chamada. */
function gdb(calls: Call[], { heap = {}, globals = {}, structs = {}, seenAs = {}, types = {}, sizes = {}, vectors = {}, oddPaths, noBytes, ask = {} }: Memory) {
  const real = (type: string) => types[type] ?? type;
  const plain = (type: string) => real(type).replace(/\b(?:const|struct)\s+|\s+const$/g, '');
  const sizeOf = (type: string) => SIZE[type.replace(/^const /, '')] ?? sizes[type.replace(/^const /, '')] ?? 8;
  /** O que está em cada endereço. Um struct e o primeiro campo dele moram no mesmo. */
  const cells = new Map<number, Var[]>();
  const put = (at: number, v: Var) => void cells.set(at, [...(cells.get(at) ?? []), v]);
  const cellAt = (at: number, type: string): Var | undefined => {
    const all = cells.get(at);
    return all?.find((v) => plain(v[0]) === plain(type)) ?? all?.[0];
  };
  /** Quantos bytes a variável ocupa, e os do maior número dentro dela. */
  const bytesOf = ([type, value]: Var): { size: number; align: number } => {
    const array = /^(.*?) ?((?:\[\d+\])+)$/.exec(real(type));
    const count = array ? [...array[2].matchAll(/\d+/g)].reduce((n, d) => n * Number(d[0]), 1) : 1;
    const each = array ? array[1] : type;
    if (typeof value === 'string') return { size: count * sizeOf(real(each)), align: sizeOf(real(each)) };
    const { size, align } = layout(value);
    return { size: sizes[each] ?? size, align };
  };
  /** Onde fica cada campo, como o compilador arruma: um depois do outro, num endereço múltiplo do tamanho dele. */
  const layout = (fields: Fields): { at: Record<string, number>; size: number; align: number } => {
    const at: Record<string, number> = {};
    let [end, widest] = [0, 1];
    for (const [name, v] of Object.entries(fields)) {
      const { size, align } = bytesOf(v);
      at[name] = Math.ceil(end / align) * align;
      end = at[name] + size;
      widest = Math.max(widest, align);
    }
    return { at, size: Math.ceil(end / widest) * widest, align: widest };
  };
  const place = ([type, value, at]: Var) => {
    if (at === undefined) return;
    const array = /^(.*?) ?((?:\[\d+\])+)$/.exec(real(type));
    if (array && structs[at]) return;
    if (array && typeof value === 'string') return value.split(',').forEach((v, i) => put(at + i * sizeOf(array[1]), [array[1], v]));
    put(at, [type, value]);
    if (typeof value !== 'string') inside(value, at);
  };
  const inside = (fields: Fields, at: number) => {
    const { at: offsets } = layout(fields);
    for (const [name, [type, value]] of Object.entries(fields)) place([type, value, at + offsets[name]]);
  };
  for (const v of [...calls.flatMap((c) => Object.values(c.vars)), ...Object.values(globals)]) place(v);
  for (const [at, { type, items }] of Object.entries(structs)) items.forEach((v, i) => place([type, v, Number(at) + i * sizeOf(type)]));
  for (const [at, v] of Object.entries(heap)) place(Array.isArray(v) ? [v[0] as string, v[1] as string, Number(at)] : ['', v, Number(at)]);

  /** Os campos, com a conta que chega a cada um. A da parte herdada é a do objeto inteiro. */
  const kidsOf = (fields: Fields, path: string, via: string): Raw[] =>
    Object.entries(fields).map(([name, v]) => (name.endsWith(' (base)') ? { name, type: v[0], value: v[0], evaluateName: path, kids: kidsOf(v[1] as Fields, path, via) } : raw(name, v, `${via}${name}`)));

  const raw = (name: string, [type, value, place]: Var, path = name): Raw => {
    if (VECTOR.test(type)) return { name, type, value: '{...}', evaluateName: path, kids: [{ name: 'std::_Vector_base (base)', type: 'std::_Vector_base', value: '' }] };
    const items = / ?\[\d+\]$/.test(type) ? structs[place ?? -1]?.items : undefined;
    if (items) return { name, type, value: `[${items.length}]`, evaluateName: path, kids: items.map((v, i) => raw(`[${i}]`, [structs[place!].type, v], `(${path})[${i}]`)) };
    if (typeof value !== 'string') return { name, type, value: '{...}', evaluateName: path, kids: kidsOf(value, path, `(${path}).`) };
    const is = real(type);
    const array = /^(.*?) ?\[(\d+)\]((?:\[\d+\])*)$/.exec(is);
    if (array) {
      const items = value.split(',');
      const each = items.length / Number(array[2]);
      const inner = `${array[1]}${array[3] ? ` ${array[3]}` : ''}`;
      return { name, type, value: `[${array[2]}]`, evaluateName: path, kids: Array.from({ length: Number(array[2]) }, (_, i) => raw(`[${i}]`, [inner, items.slice(i * each, (i + 1) * each).join(',')], `(${path})[${i}]`)) };
    }
    const to = /^(.*?)\s*\*(?: const)?$/.exec(is)?.[1];
    if (to === undefined || to.includes('(')) return { name, type, value, evaluateName: path };
    const at = Number(value.split(' ')[0]);
    const symbol = Object.entries(globals).find(([, g]) => g[2] === at)?.[0];
    const text = symbol ? `${value} <${symbol}>` : value;
    if (/^(?:const )?void$/.test(to)) return { name, type, value: text, evaluateName: path };
    // O NULL de um nome de tipo abre assim mesmo, e o de um "No *", não.
    if (!at && is === type) return { name, type, value: text, evaluateName: path };
    const view = seenAs[type]?.[at];
    const found: Var | undefined = view ? [type, view] : cellAt(at, to);
    // O gdb segue o ponteiro para struct direto até os campos.
    if (found && typeof found[1] !== 'string') return { name, type, value: text, evaluateName: path, kids: kidsOf(found[1], path, oddPaths ? `${path}.` : is === type ? `((${type.replace(/ const$/, '')})${hex(at)})->` : `(${path}).`) };
    if (!SIZE[to.replace(/^(?:const|unsigned|signed) /, '')] && !to.endsWith('*') && !types[to] && !to.startsWith('std::')) return { name, type, value: text, evaluateName: path, kids: at ? [{ name: '_ptr', value: '0x0', type: 'char *' }, { name: '_cnt', value: '0', type: 'int' }] : [] };
    // O que ninguém escreveu é lixo.
    return { name, type, value: text, evaluateName: path, kids: [raw(`*${name}`, [to, found?.[1] ?? '-1163005939'], oddPaths ? `${path}.*${name}` : `*(${path})`)] };
  };

  /** Uma conta do C sobre a memória: p->topo, &(pilha).topo, (*raiz)->esq, ((Pilha *)0x5ffe30)->topo, (turma)[1]. */
  const compute = (text: string, vars: Record<string, Var>): Var | undefined => {
    let rest = text;
    const take = (re: RegExp): RegExpExecArray | undefined => {
      const m = new RegExp(`^\\s*(?:${re.source})`, 'u').exec(rest);
      if (m) rest = rest.slice(m[0].length);
      return m ?? undefined;
    };
    const follow = (v: Var | undefined, index = 0): Var | undefined => {
      if (!v || typeof v[1] !== 'string') return undefined;
      const to = /^(.*?)\s*\*(?: const)?$/.exec(real(v[0]))?.[1];
      const at = Number(v[1].split(' ')[0]);
      if (to === undefined || !at) return undefined;
      const place = at + index * sizeOf(to);
      return [to, cellAt(place, to)?.[1] ?? '-1163005939', place];
    };
    const many = (type: string, at: number, count: number): Var => [`${type} [${count}]`, structs[at] ? '' : Array.from({ length: count }, (_, i) => cellAt(at + i * sizeOf(type), type)?.[1] ?? '-1163005939').join(','), at];
    const field = (v: Var | undefined, name: string): Var | undefined => {
      if (!v || typeof v[1] === 'string' || !v[1][name]) return undefined;
      const [type, value] = v[1][name];
      return [type, value, v[2] === undefined ? undefined : v[2] + layout(v[1]).at[name]];
    };
    const item = (v: Var | undefined, i: number): Var | undefined => {
      const array = v && /^(.*?) ?\[\d+\]((?:\[\d+\])*)$/.exec(real(v[0]));
      if (!v || !array) return follow(v, i);
      const inner = `${array[1]}${array[2] ? ` ${array[2]}` : ''}`;
      const items = structs[v[2] ?? -1]?.items;
      const at = v[2] === undefined ? undefined : v[2] + i * (items ? sizeOf(array[1]) : bytesOf([inner, '']).size);
      if (items) return items[i] && [array[1], items[i], at];
      const each = (array[2].match(/\d+/g) ?? []).reduce((n, d) => n * Number(d), 1);
      return [inner, String(v[1]).split(',').slice(i * each, (i + 1) * each).join(','), at];
    };
    const unary = (): Var | undefined => {
      if (take(/&/)) {
        const v = unary();
        return v?.[2] === undefined ? undefined : [`${v[0]} *`, hex(v[2])];
      }
      if (take(/\*/)) {
        // *(Aluno (*)[3])v e *turma._M_impl._M_start@3: os três de uma vez.
        const row = take(/\(([\w ]+?\**) \(\*\)\[(\d+)\]\)/);
        const from = unary();
        const count = row?.[2] ?? take(/@(\d+)/)?.[1];
        const to = count && from && (row?.[1] ?? from[0].replace(/ \*$/, ''));
        return to ? many(to, Number(from[1]), Number(count)) : follow(from);
      }
      const as = take(/\(([^()]*\*)\)\s*(?=[\p{L}_])/u);
      if (as) {
        const from = unary();
        return from && [as[1], from[1]];
      }
      const cast = take(/\(([^()]*\*)\)\s*(0x[0-9a-f]+)/);
      const inside = take(/(\w+)\._M_impl\._M_(start|finish)/);
      const vector = vectors[inside?.[1] ?? ''];
      let v: Var | undefined;
      if (cast) v = [cast[1], cast[2]];
      else if (inside) v = vector && [`${vector.item} *`, hex(vector.at + (inside[2] === 'finish' ? vector.count * sizeOf(vector.item) : 0))];
      else if (take(/\(/)) {
        v = sum();
        if (!take(/\)/)) return undefined;
      } else if (/^\s*\d/.test(rest)) v = ['int', take(/\d+/)?.[0] ?? ''];
      else v = vars[take(/[\p{L}_][\p{L}\p{N}_]*/u)?.[0] ?? ''];
      for (;;) {
        const step = take(/(->|\.)([\w]+)|\[(\w+)\]/);
        if (!step) return v;
        v = step[3] !== undefined ? item(v, Number(/^\d/.test(step[3]) ? step[3] : vars[step[3]]?.[1])) : field(step[1] === '->' ? follow(v) : v, step[2]);
      }
    };
    /** n + 1, 2 * n e, num ponteiro, w + 1. */
    const calc = (a: Var | undefined, op: string, b: Var | undefined): Var | undefined => {
      if (!a || !b || typeof a[1] !== 'string') return undefined;
      const to = /^(.*?)\s*\*$/.exec(real(a[0]))?.[1];
      const [x, y] = [Number(a[1].split(' ')[0]), Number(b[1]) * (to === undefined ? 1 : sizeOf(to))];
      const n = op === '+' ? x + y : op === '-' ? x - y : x * y;
      return [a[0], to === undefined ? String(n) : hex(n)];
    };
    const chain = (part: () => Var | undefined, signs: RegExp) => (): Var | undefined => {
      let v = part();
      for (let op = take(signs); op; op = take(signs)) v = calc(v, op[0].trim(), part());
      return v;
    };
    const sum = chain(chain(unary, /\*/), /[-+]/);
    const v = sum();
    return rest.trim() === '' ? v : undefined;
  };

  const evaluate: Record<string, Raw | string> = Object.fromEntries(Object.entries(ask).map(([expression, v]) => [expression, raw('', v, expression)]));
  for (const [type, n] of Object.entries(sizes)) evaluate[`sizeof(${type})`] = String(n);
  const answers = (vars: Record<string, Var>, suffix: string) => {
    for (const [name, v] of Object.entries(vars)) {
      const [type, value, at] = v;
      if (at !== undefined) evaluate[`&${name}${suffix}`] = { name: '', type: `${type} *`, value: hex(at) };
      evaluate[`${name}${suffix}`] = raw(name, v);
      const to = /^(?:const )?([\w ]+) \*$/.exec(real(type))?.[1];
      if (to && sizes[to]) evaluate[`sizeof(*${name})${suffix}`] = String(sizes[to]);
      if (!to || !SIZE[to] || typeof value !== 'string') continue;
      for (let n = 1; n <= 8; n++) {
        const items = Array.from({ length: n }, (_, i) => cellAt(Number(value) + i * sizeOf(to), to)?.[1] ?? '-1163005939');
        evaluate[`*(${type.replace(/\s*\*$/, '')} (*)[${n}])${name}${suffix}`] = raw('', [`${to} [${n}]`, items.join(',')]);
      }
    }
  };
  answers(globals, '');
  calls.forEach((c, k) => answers(c.vars, `@${k + 1}`));
  const locals = calls.map((c) => ({ Locals: Object.entries(c.vars).map(([name, v]) => raw(name, v)) }));
  // As contas que ninguém escreveu acima, como o gdb faria: a chamada em que ela é feita vem depois do @.
  const any = new Proxy(evaluate, {
    get: (known, key: string) => {
      if (key in known) return known[key];
      const [, expression, k] = /^(.*)@(\d+)$/s.exec(key) ?? [];
      const vector = vectors[/^(\w+)\._M_impl\._M_finish - /.exec(expression ?? '')?.[1] ?? ''];
      if (vector) return String(vector.count);
      const size = /^sizeof\(([\w ]+)\)$/.exec(expression ?? '')?.[1];
      if (size && SIZE[size]) return String(SIZE[size]);
      const v = expression && !(expression in known) ? compute(expression, { ...globals, ...calls[Number(k) - 1]?.vars }) : undefined;
      return v && raw('', v, expression);
    },
  });
  /** Os bytes dos arrays de structs: os mesmos campos dão os mesmos bytes, e do ponteiro só entra o endereço. */
  const memory = (address: number, count: number): string | undefined => {
    for (const [at, { type, items }] of Object.entries(structs)) {
      const size = sizeOf(type);
      const from = address - Number(at);
      if (from < 0 || from + count > size * items.length) continue;
      const near = (_: string, v: unknown) => (Array.isArray(v) && typeof v[1] === 'string' && String(v[0]).includes('*') ? [v[0], v[1].split(' ')[0]] : v);
      return items
        .map((item) => {
          let hash = 7;
          for (const ch of JSON.stringify(item, near)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
          return Array.from({ length: size }, (_, i) => String.fromCharCode((hash >>> (8 * (i % 4))) & 255)).join('');
        })
        .join('')
        .slice(from, from + count);
    }
    return undefined;
  };
  return { evaluate: any, scopes: locals[0], below: locals.slice(1), ...(noBytes ? {} : { memory }) };
}

export interface Walked {
  frames: Frame[];
  snapshots: Snapshot[];
  /** As perguntas de endereço de cada parada, e todas as contas. */
  asked: string[][];
  evaluated: string[][];
  /** Quantas vezes o painel abriu uma variável em cada parada. */
  opened: number[];
}

export interface WalkOptions {
  file?: string;
  reason?: string;
  /** Os outros arquivos do programa. */
  others?: Record<string, string>;
  language?: Language;
}

/** O programa parada por parada, com o que o painel conta em cada uma. */
export async function walk(source: string, stops: Stop[], { file = '/c/a.c', reason = 'step', others, language = 'pt' }: WalkOptions = {}): Promise<Walked> {
  const history = new History();
  const live = new LiveSession();
  const out: Walked = { frames: [], snapshots: [], asked: [], evaluated: [], opened: [] };
  for (const [calls, memory = {}] of stops) {
    const { snapshot, asked } = await stepOf({
      type: 'cppdbg',
      file,
      source,
      others,
      line: calls[0].line,
      frames: calls.map((c) => ({ name: c.fn.includes('(') ? c.fn : `${c.fn}()`, line: c.line, column: 1 })),
      ...gdb(calls, memory),
      live,
      past: history.current()?.past,
      reason: memory.jump ? 'breakpoint' : reason,
      stepped: !memory.jump,
    });
    history.push(snapshot);
    out.snapshots.push(snapshot);
    out.frames.push(makeFrame(history.current()!, { ...DEFAULT_FRAME_OPTIONS, language }));
    out.asked.push(asked.filter((a) => a.startsWith('evaluate &')));
    out.opened.push(asked.filter((a) => a === 'variables').length);
    out.evaluated.push(asked.filter((a) => a.startsWith('evaluate ')).map((a) => a.slice('evaluate '.length)));
  }
  return out;
}

/** As frases de cada passo, menos as da primeira parada. */
export const story = async (source: string, stops: Stop[], file?: string): Promise<string[]> => (await walk(source, stops, { file })).frames.slice(1).map((f) => f.explanation.join(' '));
export const last = async (source: string, stops: Stop[], file?: string): Promise<Frame> => (await walk(source, stops, { file })).frames.at(-1)!;
