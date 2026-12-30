import type { ArrayVar, HeapObject, MapVar, ObjectField, Snapshot } from './snapshot';

/*
 * O que uma variável guarda, em texto curto: 5, "Ana", [1, 2], {'a': 1}, No {v: 1}, null. O passo guarda cada forma
 * num lugar (números, textos, listas, objetos), e para o aluno é tudo a mesma variável.
 */

/** Itens mostrados: a frase e a célula da tabela precisam caber. */
const MAX_ITEMS = 8;
const MAX_FIELDS = 3;

/** Como null aparece em cada linguagem. */
export const NULLS: ReadonlySet<string> = new Set(['null', 'None', 'undefined', 'nil', 'NULL', 'nullptr']);

/** O null do código do arquivo: o debugger de C mostra 0x0, e o do Go, "*main.No nil". */
export function nullWord(file: string): string {
  if (/\.(?:go|lua|rb)$/i.test(file)) return 'nil';
  if (/\.[ch]$/i.test(file)) return 'NULL';
  if (/\.(?:cc|cpp|cxx|hh|hpp)$/i.test(file)) return 'nullptr';
  return /\.pyw?$/i.test(file) ? 'None' : 'null';
}

/** As variáveis que valem null sem dizer de que tipo são: em Java e C#, o texto e o objeto que não existem são iguais. */
export const nullValues = (s: Snapshot): [string, string][] => (s.refs ?? []).filter((r) => r.ref === null).map((r) => [r.name, nullWord(s.file)]);

/** Os primeiros itens e reticências quando há mais. O tamanho entre colchetes ("[9]") seria lido como um array com o 9 dentro. */
function firstItems(items: string[], length: number, max = MAX_ITEMS): string {
  const shown = items.slice(0, max);
  return `${shown.join(', ')}${length > shown.length ? ', …' : ''}`;
}

export function arrayText(arr: ArrayVar): string {
  if (arr.kind === 'text') return `"${arr.values.map((v) => v.slice(1, -1)).join('')}"`;
  const items = arr.rows ? arr.rows.map((r) => `[${firstItems(r.values, r.length)}]`) : arr.values;
  return arr.kind === 'set' ? `{${firstItems(items, arr.length)}}` : `[${firstItems(items, arr.length)}]`;
}

export const mapText = (m: MapVar, max = MAX_ITEMS): string => `{${firstItems(m.entries.map((e) => `${e.key}: ${e.value}`), m.length, max)}}`;

function objectText(o: HeapObject | undefined, file: string): string {
  if (!o || o.truncated) return `${o?.type ?? ''} {…}`.trim();
  return `${o.type} {${firstItems(o.fields.map((f) => `${f.name}: ${f.ref === null ? nullText(f, file) : f.value}`), o.fields.length, MAX_FIELDS)}}`;
}

/** O null do campo com a palavra do debugger, que no JavaScript separa null de undefined. */
const nullText = (f: ObjectField, file: string): string => (NULLS.has(f.value) ? f.value : nullWord(file));

export function fieldText(f: ObjectField, s: Snapshot): string {
  const object = f.ref ? s.heap?.find((o) => o.id === f.ref) : undefined;
  if (object) return objectText(object, s.file);
  return f.ref === null ? nullText(f, s.file) : f.value;
}

/** O que a variável guarda neste passo; undefined quando ela não existe. */
export function held(s: Snapshot, name: string): string | undefined {
  const named = <T extends { name: string }>(list: readonly T[] | undefined): T | undefined => list?.find((v) => v.name === name);
  const pointer = named(s.pointers);
  if (pointer) return String(pointer.value);
  const scalar = named(s.scalars);
  if (scalar) return scalar.value;
  const array = named(s.arrays);
  if (array) return arrayText(array);
  const map = named(s.maps);
  if (map) return mapText(map);
  const reference = named(s.refs);
  if (reference) return reference.ref === null ? nullWord(s.file) : objectText(s.heap?.find((o) => o.id === reference.ref), s.file);
  // O painel não sabe desenhar, mas ela existe.
  const unread = named(s.unread);
  return unread && `${unread.type ?? ''} {…}`.trim();
}
