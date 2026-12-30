import { IDENT } from './names';
import type { HeapObject, ObjectField, Snapshot } from './snapshot';

/*
 * Um caminho escrito em C ou C++ até um lugar da memória: lista, *l, (*l)->prox, &pilha, v[1], p->topo. Aqui ele é lido do
 * código e procurado no que o painel já sabe do passo, sem perguntar nada ao debugger.
 */

export type Path =
  | { kind: 'name'; name: string }
  | { kind: 'field'; of: Path; name: string; arrow: boolean }
  /** at: o que está entre os colchetes, ou ALL para todas as posições. */
  | { kind: 'index'; of: Path; at: string }
  | { kind: 'star'; of: Path }
  | { kind: 'address'; of: Path };

export const ALL = '*';

export const named = (name: string): Path => ({ kind: 'name', name });
export const star = (of: Path): Path => (of.kind === 'address' ? of.of : { kind: 'star', of });
const address = (of: Path): Path => (of.kind === 'star' ? of.of : { kind: 'address', of });
/** (*p).f e p->f são o mesmo lugar, como (&x)->f e x.f. */
export function field(of: Path, name: string, arrow = true): Path {
  const other = arrow ? 'address' : 'star';
  return of.kind === other ? { kind: 'field', of: of.of, name, arrow: !arrow } : { kind: 'field', of, name, arrow };
}

const NAME = new RegExp(IDENT, 'uy');
const FIELD = new RegExp(`\\s*(->|\\.)\\s*(${IDENT})`, 'uy');
/** (No *)p: o tipo não muda o lugar. */
const CAST = new RegExp(`\\(\\s*(?:(?:const|struct)\\s+)*${IDENT}(?:\\s*::\\s*${IDENT})*\\s*(?:<[^<>()]*>\\s*)?\\*+\\s*\\)(?=\\s*[\\p{L}_(*&])`, 'uy');

/** O caminho do texto inteiro; undefined para o que não é só um caminho (uma conta, uma chamada). */
export function parsePath(text: string): Path | undefined {
  const found = pathAt(text, 0);
  return found && text.slice(found.end).trim() === '' ? found.path : undefined;
}

/** O caminho que começa nesta posição do texto, e onde ele acaba. */
export function pathAt(text: string, start: number): { path: Path; end: number } | undefined {
  let at = start;
  const match = (re: RegExp) => {
    re.lastIndex = at;
    const m = re.exec(text);
    if (m) at = re.lastIndex;
    return m;
  };
  const space = () => match(/\s*/y);
  const unary = (): Path | undefined => {
    space();
    while (match(CAST)) space();
    const sign = match(/[*&](?!&)/y)?.[0];
    if (!sign) return postfix();
    const of = unary();
    return of && (sign === '*' ? star(of) : address(of));
  };
  const postfix = (): Path | undefined => {
    let path: Path | undefined;
    if (match(/\(/y)) {
      path = unary();
      space();
      if (!path || !match(/\)/y)) return undefined;
    } else {
      const name = match(NAME)?.[0];
      path = name === undefined ? undefined : named(name);
    }
    while (path) {
      const m = match(FIELD);
      const index = m ? undefined : match(/\s*\[([^[\]]+)\]/y);
      if (!m && !index) break;
      path = m ? field(path, m[2], m[1] === '->') : { kind: 'index', of: path, at: (index as RegExpExecArray)[1].trim() };
    }
    return path;
  };
  const path = unary();
  return path && { path, end: at };
}

/** O caminho em C, igual para dois jeitos de escrever o mesmo. */
export function textOf(path: Path): string {
  switch (path.kind) {
    case 'name':
      return path.name;
    case 'field':
      return `${textOf(path.of)}${path.arrow ? '->' : '.'}${path.name}`;
    case 'index':
      return `${textOf(path.of)}[${path.at}]`;
    case 'star':
      return `(*${textOf(path.of)})`;
    case 'address':
      return `(&${textOf(path.of)})`;
  }
}

/** O caminho passa por este lugar: l->inicio->prox passa por l->inicio e por l. */
export const passes = (path: Path, place: Path): boolean => textOf(path) === textOf(place) || (path.kind !== 'name' && passes(path.of, place));

/** Os campos que levam de start até o caminho, na ordem. undefined se há mais do que campos entre os dois. */
export function fieldsAfter(path: Path, start: Path): string[] | undefined {
  if (textOf(path) === textOf(start)) return [];
  if (path.kind !== 'field') return undefined;
  const before = fieldsAfter(path.of, start);
  return before && [...before, path.name];
}

/** O caminho refeito a partir de outro começo, e com outras posições. undefined quando alguma parte não se sabe. */
export function rebuilt(path: Path, start: (name: string) => Path | undefined, index: (at: string) => string | undefined): Path | undefined {
  if (path.kind === 'name') return start(path.name);
  const of = rebuilt(path.of, start, index);
  const at = path.kind === 'index' ? index(path.at) : '';
  return of && at !== undefined ? next(path, of, at) : undefined;
}

/** O último passo do caminho, dado a partir de outro lugar. */
function next(path: Exclude<Path, { kind: 'name' }>, of: Path, at: string): Path {
  if (path.kind === 'field') return field(of, path.name, path.arrow);
  return path.kind === 'index' ? { kind: 'index', of, at } : path.kind === 'star' ? star(of) : address(of);
}

/** O caminho com to no lugar do começo from. undefined quando ele não passa por from. */
export function moved(path: Path, from: Path, to: Path): Path | undefined {
  if (textOf(path) === textOf(from)) return to;
  const of = path.kind === 'name' ? undefined : moved(path.of, from, to);
  return of && path.kind !== 'name' ? next(path, of, path.kind === 'index' ? path.at : '') : undefined;
}

/** O que há num lugar: um endereço (null para NULL), um struct, ou o endereço de outro lugar do passo. */
type Found = { pointer: string | null } | { object: HeapObject } | { to: Path };

const HEX = /^0x[0-9a-f]+$/;

/** Os endereços que o caminho guarda no passo: um só, a não ser que ele passe por todas as posições de um array. */
export const addressesAt = (s: Snapshot, path: Path): string[] => look(s, path).flatMap((f) => ('pointer' in f && f.pointer ? [f.pointer] : []));

export const objectAt = (s: Pick<Snapshot, 'heap'>, id: string): HeapObject | undefined => s.heap?.find((o) => o.id === id);

/** Como o programa chega em cada objeto do passo: pilha, p.topo->prox, v[1]. arrow: por um ponteiro, e o campo se escreve com ->. */
export function waysTo(s: Pick<Snapshot, 'heap' | 'refs' | 'arrays'>): Map<string, { path: string; arrow: boolean }> {
  const ways = new Map<string, { path: string; arrow: boolean }>();
  const refs = (s.refs ?? []).map((r) => ({ id: r.ref, path: r.name.startsWith('*') ? `(${r.name})` : r.name, arrow: !r.holds && !r.alias }));
  let level = [...refs.filter((r) => !r.arrow), ...refs.filter((r) => r.arrow), ...s.arrays.flatMap((a) => (a.refs ?? []).map((id, i) => ({ id, path: `${a.name}[${i}]`, arrow: true })))];
  while (level.length > 0) {
    const next: typeof level = [];
    for (const { id, path, arrow } of level) {
      if (!id || ways.has(id)) continue;
      ways.set(id, { path, arrow });
      for (const f of objectAt(s, id)?.fields ?? []) if (f.ref) next.push({ id: f.ref, path: `${path}${arrow ? '->' : '.'}${f.name}`, arrow: !f.holds });
    }
    level = next;
  }
  return ways;
}

/** O endereço que um campo guarda. */
export function addressIn(f: ObjectField): string | undefined {
  const [found] = pointer(f.at ?? f.ref ?? f.value);
  return found && 'pointer' in found ? (found.pointer ?? undefined) : undefined;
}

function look(s: Snapshot, path: Path): Found[] {
  switch (path.kind) {
    case 'name': {
      const ref = s.refs?.find((r) => r.name === path.name);
      if (ref) return ref.ref === null ? [{ pointer: null }] : ref.holds || ref.alias ? struct(s, ref.ref) : pointer(ref.ref);
      return pointer(s.scalars?.find((v) => v.name === path.name)?.value ?? s.arrays.find((a) => a.name === path.name)?.id);
    }
    case 'address':
      return [{ to: path.of }];
    case 'star': {
      // O painel guarda o que está em *l com esse nome.
      const known = path.of.kind === 'name' ? look(s, named(`*${path.of.name}`)) : [];
      return known.length > 0 ? known : look(s, path.of).flatMap((f) => ('to' in f ? look(s, f.to) : 'pointer' in f && f.pointer ? struct(s, f.pointer) : []));
    }
    case 'field':
      return look(s, path.of)
        .flatMap((f) => ('to' in f ? look(s, f.to) : f))
        .flatMap((f) => ('object' in f ? f.object : 'pointer' in f && f.pointer ? (objectAt(s, f.pointer) ?? []) : []))
        .flatMap((o) => {
          const found = o.fields.find((f) => f.name === path.name);
          if (!found) return [];
          if (found.ref === null) return [{ pointer: null }];
          // O struct dentro do outro mora ali mesmo: o campo não guarda um endereço.
          return found.ref && (found.holds || found.ref.startsWith('=')) ? struct(s, found.ref) : pointer(found.at ?? found.ref ?? found.value);
        });
    case 'index': {
      const { of, at } = path;
      const array = of.kind === 'name' ? s.arrays.find((a) => a.name === of.name) : undefined;
      if (!array) return [];
      const item = (i: number) => pointer(array.rows?.[i]?.id ?? array.refs?.[i] ?? array.values[i]);
      if (at === ALL) return array.values.flatMap((_, i) => item(i));
      const i = /^\d+$/.test(at) ? Number(at) : s.pointers.find((p) => p.name === at)?.value;
      return i === undefined ? [] : item(i);
    }
  }
}

function struct(s: Snapshot, id: string): Found[] {
  const object = objectAt(s, id);
  return object ? [{ object }] : [];
}

/** O texto que o painel mostra num ponteiro: 0x5ffe28, NULL ou &x. */
function pointer(text: string | undefined): Found[] {
  if (text === undefined) return [];
  // Dois objetos no mesmo endereço (um struct e o primeiro campo dele) têm o tipo junto.
  const at = text.replace(/^(0x[0-9a-f]+):.*$/, '$1');
  if (/^(?:0x0+|NULL|nullptr)$/.test(at)) return [{ pointer: null }];
  if (HEX.test(at)) return [{ pointer: at }];
  const to = text.startsWith('&') ? parsePath(text.slice(1)) : undefined;
  return to ? [{ to }] : [];
}
