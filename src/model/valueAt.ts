import { nullWord } from './held';
import { arithmetic, evalIndex } from './indexExpr';
import { IDENT } from './names';
import type { ArrayVar, CellField, Snapshot } from './snapshot';

/*
 * O que há no fim de um caminho escrito no código: alunos[i].nota, this->itens[j], turma[i].nascimento.ano. No passo,
 * cada pedaço dele mora num lugar: a lista, os objetos, o texto de um campo e, em C, o struct que é a própria posição.
 */

/** Um nome, com os campos e as posições que vêm depois dele: "alunos[i].nota". */
export const PATH = `@?${IDENT}(?:\\s*(?:\\??\\.|->)\\s*#?${IDENT}|\\s*\\[[^[\\]]+\\])*`;
const ROOT = new RegExp(`^@?${IDENT}`, 'u');
const STEP = new RegExp(`\\s*(?:(\\??\\.|->)\\s*(#?${IDENT})|\\[([^[\\]]+)\\])`, 'uy');

export interface PathValue {
  /** O caminho com os índices já trocados pelos valores: "alunos[1].nota". */
  label: string;
  value: string;
  /** O fim do caminho, que o passo não sabe seguir: ".length" em "nome.length". */
  rest: string;
}

/** Até onde o caminho chegou. text é como o lugar aparece quando o caminho para nele. */
interface Spot {
  text?: string;
  array?: ArrayVar;
  object?: string;
  struct?: readonly CellField[];
}

/** called: depois do caminho vem "(", e o último nome dele é o de um método, não o de um campo. */
export function valueAt(path: string, s: Snapshot, called = false): PathValue | undefined {
  const root = ROOT.exec(path)?.[0] ?? '';
  if (called && root === path) return undefined;
  let spot = startOf(root, s);
  let label = root;
  let reached: PathValue | undefined;
  STEP.lastIndex = root.length;
  while (spot) {
    const from = STEP.lastIndex;
    const step = STEP.exec(path);
    // Sem a posição ou sem o campo do struct, não há o que mostrar: o que está em volta, no lugar do caminho, só confunde.
    if (spot.text !== undefined && (!step || (step[2] && !spot.struct))) reached = { label, value: spot.text, rest: path.slice(from) };
    if (!step || (called && step[2] && STEP.lastIndex === path.length)) break;
    const [whole, dot, name, expr] = step;
    const index = expr === undefined ? undefined : evalIndex(expr, s);
    spot = name ? fieldOf(spot, name, s) : index === undefined ? undefined : itemOf(spot, index);
    label += name ? `${dot}${name}` : `[${index}]`;
    STEP.lastIndex = from + whole.length;
  }
  return reached;
}

/** Quanto dá neste passo uma conta de somas e multiplicações: (p->cap - 1) * 2. A divisão do C joga fora o resto, e fica de fora. */
export function sumAt(expression: string, s: Snapshot): number | undefined {
  if (expression.includes('/')) return undefined;
  return arithmetic(
    expression.replace(new RegExp(PATH, 'gu'), (path) => {
      const at = valueAt(path, s);
      return at?.rest === '' ? `(${at.value})` : '?';
    }),
  );
}

function startOf(root: string, s: Snapshot): Spot | undefined {
  // O @saldo do Ruby é o campo do self.
  if (root.startsWith('@')) return fieldOf(startOf('self', s) ?? {}, root.slice(1), s);
  const named = <T extends { name: string }>(list: readonly T[] | undefined): T | undefined => list?.find((v) => v.name === root);
  const reference = named(s.refs);
  if (reference) return reference.ref ? { object: reference.ref } : { text: nullWord(s.file) };
  const array = named(s.arrays);
  if (array) return { array };
  const simple = named(s.pointers) ?? named(s.scalars);
  return simple && { text: String(simple.value) };
}

function fieldOf(spot: Spot, name: string, s: Snapshot): Spot | undefined {
  if (spot.struct) {
    const inside = spot.struct.flatMap((f) => (f.name.startsWith(`${name}.`) ? [{ ...f, name: f.name.slice(name.length + 1) }] : []));
    const field = spot.struct.find((f) => f.name === name);
    return field ? { text: field.value } : inside.length > 0 ? { struct: inside } : undefined;
  }
  // Quantos itens tem o array que mora num campo: this.notas.length.
  if (spot.text && !spot.object) return /^(?:length|size|Length|Count)$/.test(name) ? (spot.array ? { text: String(spot.array.length) } : lengthOf(itemsOf(spot.text))) : undefined;
  const field = spot.object ? s.heap?.find((o) => o.id === spot.object)?.fields.find((f) => f.name === name) : undefined;
  if (field?.ref) return { object: field.ref };
  if (field?.items) return { text: field.value, array: { name, ...field.items } };
  return field?.value && field.value !== '?' ? { text: field.value } : undefined;
}

function itemOf({ array, text }: Spot, index: number): Spot | undefined {
  if (!array) return text === undefined ? undefined : letterAt(text, index) ?? itemAt(text, index);
  // A posição 1 de uma lista do Lua é a primeira.
  const i = index - (array.first ?? 0);
  const value = array.values[i];
  if (i < 0 || value === undefined) return undefined;
  if (array.rows?.[i]) return { text: value, array: array.rows[i] };
  if (array.fields) return array.fields[i] ? { text: value, struct: array.fields[i] ?? [] } : undefined;
  return { text: value, object: array.refs?.[i] ?? undefined };
}

/** Uma letra de "Ana". Depois da última há o '\0' do C. */
function letterAt(text: string, index: number): Spot | undefined {
  const letters = /^"(.*)"$/su.exec(text)?.[1].match(/\\(?:x[\da-f]{2}|[0-7]{1,3}|.)|./gsu);
  if (!letters) return undefined;
  if (index === letters.length) return { text: "'\\0'" };
  return letters[index] === undefined ? undefined : { text: `'${letters[index]}'` };
}

/** Uma posição do array que mora num campo, que o passo guarda como texto: [7, 8, 9]. */
function itemAt(text: string, index: number): Spot | undefined {
  const item = itemsOf(text)?.[index];
  return item && item !== '…' ? { text: item } : undefined;
}

function itemsOf(text: string): string[] | undefined {
  const inside = /^\[([^[\]{}]*)\]$/su.exec(text)?.[1].trim();
  return inside === '' ? [] : inside?.match(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,"'])+/gu)?.map((item) => item.trim());
}

const lengthOf = (items: string[] | undefined): Spot | undefined => (items && !items.includes('…') ? { text: String(items.length) } : undefined);
