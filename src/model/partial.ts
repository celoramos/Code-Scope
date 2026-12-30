import { fieldContents } from './diff';
import { MESSAGES, type Language } from './messages';
import { dotted, whereNamed } from './names';
import type { ArrayVar, MapVar, Snapshot } from './snapshot';

/*
 * O painel lê os primeiros itens de cada array e de cada dicionário, e só abre os primeiros objetos. Quando a linha mexe
 * justamente no que ficou de fora, "nada mudou" seria mentira: a frase diz até onde ele mostra.
 */

interface Partial {
  name: string;
  /** Quantos ele mostra; sem isto, não dá para dizer em poucas palavras o que falta. */
  shown?: number;
  of?: 'rows' | 'eachRow';
}

/** Texto comprido demais, cortado pelo coletor. */
export const isCut = (text: string): boolean => text.endsWith('…');

/** De uma posição só se vê um resumo: {…}, [1, 2, 3, 4, …], ou o nome da classe do objeto que está nela. */
const summary = (cell: string): boolean => isCut(cell) || (cell.includes('…') && !/^["'`]/.test(cell)) || (/^\p{Lu}[\p{L}\p{N}_$]*\p{Ll}[\p{L}\p{N}_$]*$/u.test(cell) && !/^(?:True|False|None|NaN|Infinity)$/.test(cell));

const first = (name: string, shown: number, of?: Partial['of']): Partial => (shown > 0 ? { name, shown, of } : { name });

function ofArray(a: ArrayVar): Partial | undefined {
  const cells = a.rows ?? [a];
  if (a.rows && a.length > a.rows.length) return first(a.name, a.rows.length, 'rows');
  const short = cells.find((r) => r.length > r.values.length);
  if (short) return first(a.name, short.values.length, a.rows && 'eachRow');
  // O objeto que o painel abriu e o struct com os campos lidos aparecem inteiros em outro lugar.
  return cells.some((r) => r.values.some((v, i) => !r.refs?.[i] && !r.fields?.[i] && summary(v))) ? { name: a.name } : undefined;
}

function ofMap(m: MapVar): Partial | undefined {
  if (m.length > m.entries.length) return first(m.name, m.entries.length);
  return m.entries.some((e) => summary(e.value)) ? { name: m.name } : undefined;
}

/** Nestas, um método usa o campo só pelo nome, sem this. O Ruby escreve @itens. */
const BARE_FIELDS = /\.(?:java|cs|cc|cpp|cxx|h|hh|hpp|dart|kt|scala|swift|rb)$/i;

/** Nada mudou no que o painel mostra, mas a linha usa uma variável de que ele só mostra uma parte. */
export function partialNote(line: string | undefined, s: Snapshot, language: Language): string | undefined {
  if (!line) return undefined;
  const code = dotted(line, s.file);
  const found: { at: number; part: Partial }[] = [];
  const add = (part: Partial | undefined, ...names: (string | undefined)[]) => {
    const at = part ? names.map((n) => (n === undefined ? -1 : whereNamed(code, n))).filter((i) => i >= 0) : [];
    if (part && at.length > 0) found.push({ at: Math.min(...at), part });
  };
  for (const a of s.arrays) add(ofArray(a), a.name);
  for (const m of s.maps ?? []) add(ofMap(m), m.name);
  for (const v of s.scalars ?? []) if (isCut(v.value)) add({ name: v.name }, v.name);
  for (const { array, map, name, own } of fieldContents(s).values()) add(array ? ofArray(array) : map ? ofMap(map) : { name }, name, BARE_FIELDS.test(s.file) ? own : undefined);
  const nearest = found.sort((a, b) => a.at - b.at)[0]?.part;
  if (nearest) return MESSAGES[language].nothingChangedPart(nearest.name, nearest.shown, nearest.of);
  const heap = s.heap ?? [];
  // no.prox = novo: o nó pode ser um dos que ele não abriu.
  return heap.some((o) => o.truncated) && /\.\s*[\p{L}_$]/u.test(code) ? MESSAGES[language].nothingChangedObjects(heap.filter((o) => !o.truncated).length) : undefined;
}
