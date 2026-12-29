import { held } from './held';
import { IDENT, NAME_END, NAME_START, usesName } from './names';
import type { Scalar, Snapshot } from './snapshot';

/*
 * O que o programa faz por um ponteiro do C: *p = 5 muda a variável para onde p aponta. No passo, p guarda "&x", e o que
 * está lá aparece ao lado, com o nome *p. Aqui fica quando contar uma mudança em *p e quando dizer que x mudou por ela.
 */

const WITHOUT_TEXT = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$|\/\*.*?\*\//g;
/** Antes do * que segue um ponteiro, começa um comando. Depois de um tipo (int *p = &x), ele declara. */
const BEFORE = '(?:^|[;{}():,?=&|]|\\b(?:else|do|return)\\b)\\s*';
const STORES = '(?:[-+*/%&|^]|<<|>>)?=(?!=)';
const WRITES = [
  // *p = 5, *p += 1, *p++ = c
  new RegExp(`${BEFORE}(\\*+)\\s*(${IDENT})\\s*(?:\\+\\+|--)?\\s*${STORES}`, 'gu'),
  // (*p)++, (*p) = 5
  new RegExp(`\\(\\s*(\\*+)\\s*(${IDENT})\\s*\\)\\s*(?:\\+\\+|--|${STORES})`, 'gu'),
  // ++*p, --(*p)
  new RegExp(`(?:\\+\\+|--)\\s*\\(?\\s*(\\*+)\\s*(${IDENT})`, 'gu'),
];

/** Os ponteiros pelos quais a linha escreve: "*p", "**pp". */
function writtenBy(code: string): string[] {
  const plain = code.replace(WITHOUT_TEXT, ' ');
  return WRITES.flatMap((re) => [...plain.matchAll(re)].map((m) => m[1] + m[2]));
}

/** A linha usa o que está no lugar (*p, p[0], p->x) ou manda o ponteiro para outra função, que pode usar. */
export function usesThrough(code: string, name: string): boolean {
  const plain = code.replace(WITHOUT_TEXT, ' ');
  return new RegExp(`${BEFORE}\\*+\\s*${name}${NAME_END}|\\(\\s*\\*+\\s*${name}${NAME_END}|[-+*/%<>]\\s*\\*+\\s*${name}${NAME_END}|${NAME_START}${name}\\s*(?:\\[|->)|[(,]\\s*${name}\\s*[,)]`, 'u').test(plain);
}

/** O texto da linha que levou de um passo ao outro. undefined num salto, depois de um passo não lido ou de um desvio: foi outra. */
export const lineRun = (prev: Snapshot, next: Snapshot): string | undefined =>
  next.jumped || next.skipped || (prev.detour && prev.line !== next.line) ? undefined : (prev.here?.code ?? prev.code);

/** O nome é o do que está no lugar para onde um ponteiro aponta. */
export const isThrough = (name: string): boolean => name.startsWith('*');

const scalar = (s: Snapshot, name: string) => s.scalars?.find((v) => v.name === name);
const valueOf = (s: Snapshot, name: string) => scalar(s, name)?.value;

/** O ponteiro aponta para onde apontava, ainda que o nome do lugar seja outro: &atual->valor, depois que atual andou. */
export function unmoved(before: Scalar | undefined, after: Scalar | undefined): boolean {
  if (!before || !after) return false;
  return before.value === after.value || ((before.at ?? after.at) !== undefined && (before.at ?? before.value) === (after.at ?? after.value));
}

/** O ponteiro pelo qual a linha escreveu, "*p", e o lugar para onde ele aponta, "turma[1]". A referência do C++ é só o nome, "a". */
export interface Via {
  pointer: string;
  place: string;
}

/** O que a linha escreveu por ponteiros: *p = 5, e p->idade = 5 com p apontando para um struct que mora em outro lugar. */
export function writtenThrough(prev: Snapshot, code: string | undefined): Via[] {
  if (!code || (!/\*|->/.test(code) && !prev.refs?.some((r) => r.alias))) return [];
  const stars = writtenBy(code);
  // Depois do =, o ponteiro só é lido.
  const target = code.replace(WITHOUT_TEXT, ' ').split(/(?<![=!<>])=(?!=)/)[0];
  const homeOf = (id: string) => prev.heap?.find((o) => o.id === id)?.place ?? prev.refs?.find((r) => r.holds && r.ref === id)?.name;
  return [
    ...stars.flatMap((pointer) => {
      const at = valueOf(prev, pointer.slice(1));
      return at?.startsWith('&') ? [{ pointer, place: at.slice(1) }] : [];
    }),
    ...(prev.refs ?? []).flatMap((r) => {
      const writes = !r.holds && !isThrough(r.name) && (r.alias ? usesName(target, r.name) : stars.includes(`*${r.name}`) || new RegExp(`${NAME_START}${r.name}\\s*->`, 'u').test(target));
      const place = writes && r.ref ? homeOf(r.ref) : undefined;
      return place ? [{ pointer: r.alias ? r.name : `*${r.name}`, place }] : [];
    }),
  ];
}

/** Por qual ponteiro a linha mudou este lugar: o próprio, o struct em que ele fica ou uma posição do array que ele é. */
export function viaOf(written: readonly Via[], place: string): Via | undefined {
  return written.find((w) => {
    const at = w.place.replace(/->/g, '.');
    return at === place || place.startsWith(`${at}.`) || at.startsWith(`${place}[`);
  });
}

/** Quem conta a mudança é o próprio lugar, que está no passo com o nome dele? O &x (main) é de outra chamada. */
function tells(prev: Snapshot, next: Snapshot, label: string): boolean {
  const [, name, at = '', field] = new RegExp(`^&(?:\\(\\*)?(${IDENT})\\)?((?:\\[\\d+\\])*)((?:->|\\.).*)?$`, 'u').exec(label) ?? [];
  if (!name || / \(.+\)$/.test(label)) return false;
  const [i, j] = [...at.matchAll(/\d+/g)].map(Number);
  if (i === undefined) return held(next, name) !== undefined;
  const cell = (s: Snapshot) => {
    const array = s.arrays.find((a) => a.name === name);
    const [list, at] = j === undefined ? [array, i] : [array?.rows?.[i], j];
    return JSON.stringify(list?.fields?.[at] ?? list?.values[at]);
  };
  // Da posição de um array de structs, o passo pode não ter lido todos os campos.
  return field?.startsWith('.') ? cell(prev) !== cell(next) : cell(next) !== undefined;
}

/**
 * A mudança em *p é notícia? Não quando *p apareceu sem a linha escrever nele, quando quem mudou foi o ponteiro, nem
 * quando o lugar está no passo com o nome dele: aí quem conta é a variável.
 */
export function toldThrough(prev: Snapshot, next: Snapshot, name: string): boolean {
  if (held(next, name) === undefined || (held(prev, name) === undefined && !writtenBy(lineRun(prev, next) ?? '').includes(name))) return false;
  for (let at = name.slice(1); ; at = at.slice(1)) {
    const label = valueOf(next, at);
    if (label === undefined || !unmoved(scalar(prev, at), scalar(next, at))) return false;
    if (at === name.slice(1) && tells(prev, next, label)) return false;
    if (!isThrough(at)) return true;
  }
}
