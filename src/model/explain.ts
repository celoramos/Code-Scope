import type { Change, FieldChange } from './diff';
import { MESSAGES, type Language, type Messages } from './messages';
import { usesName } from './names';
import type { Snapshot } from './snapshot';
import { isThrough } from './through';

/**
 * Modo iniciante: uma frase curta por mudança, na ordem em que o aluno deve
 * ler. Arrays primeiro, porque são o assunto; ponteiros depois. ran diz o que a
 * linha fez, para o passo em que nada mudou.
 */
export function explain(changes: Change[], isFirstStep = false, notes: string[] = [], language: Language = 'pt', ran?: () => string | undefined): string[] {
  const m = MESSAGES[language];
  if (isFirstStep) {
    const added = changes.filter((c): c is Extract<Change, { kind: 'array-added' }> => c.kind === 'array-added');
    const maps = changes.filter((c): c is Extract<Change, { kind: 'map-added' }> => c.kind === 'map-added');
    if (added.length === 0 && maps.length === 0) return [ran?.() ?? m.nothingChanged];
    return [...added.map((c) => m.firstStep(describe(c, m))), ...maps.map((c) => m.firstStep(m.describeMap(c.map, c.length)))];
  }

  // O que mudou vem antes das notas (caminho do programa, peek): os dados são o assunto.
  const isVariable = (c: Change) => c.kind === 'pointer' || c.kind === 'scalar';
  const arrays = changes.filter((c) => !isVariable(c)).flatMap((c) => (c.kind === 'set' && c.fields ? fieldSentences(c, c.fields, m) : [sentence(c, m)]));
  const variables = changes.filter(isVariable).map((c) => sentence(c, m));
  const all = [...arrays, ...variables, ...notes];
  return all.length > 0 ? all : [ran?.() ?? m.nothingChanged];
}

function sentence(c: Change, m: Messages): string {
  const text = whatChanged(c, m);
  // Quem lê "*p = 10" precisa saber por que foi o x que mudou.
  return 'via' in c && c.via ? m.throughPointer(text, c.via.pointer, c.via.place) : text;
}

/** turma[2].idade: o struct mora na posição, e o que o código escreve é o campo. */
function fieldSentences(c: Extract<Change, { kind: 'set' }>, fields: FieldChange[], m: Messages): string[] {
  return fields.map((f) => {
    const text = m.variableChanged(`${c.array}[${c.index}].${f.name}`, f.from, f.to);
    return c.via ? m.throughPointer(text, c.via.pointer, c.via.place) : text;
  });
}

function whatChanged(c: Change, m: Messages): string {
  // A posição que o código do aluno usaria: no Lua, a primeira é a 1.
  const first = 'first' in c ? (c.first ?? 0) : 0;
  switch (c.kind) {
    case 'set':
      return m.set(c.array, c.index + first, c.from, c.to);
    case 'swap':
      return c.steps === 2 ? m.swapTwoSteps(c.array, c.a + first, c.b + first) : m.swap(c.array, c.a + first, c.b + first);
    case 'array-added':
      if (c.structure === 'text') return m.textCreated(c.array, c.length);
      if (c.structure === 'set') return m.setCreated(c.array, c.length);
      if (c.structure === 'list' || c.structure === 'stack' || c.structure === 'queue' || c.structure === 'deque' || c.structure === 'heap') {
        return m.collectionCreated(c.structure, c.array, c.length);
      }
      if (c.uneven) return m.nestedCreated(c.uneven, c.array, c.length);
      if (c.structure === 'matrix') return m.matrixCreated(c.array, c.length, c.cols ?? 0);
      return m.arrayCreated(c.array, c.length);
    case 'array-removed':
      return m.arrayRemoved(c.array);
    case 'array-replaced':
      return m.replaced(c.structure, c.array, c.text);
    case 'map-replaced':
      return m.replaced('map', c.map, c.text);
    case 'array-resized':
      if (c.structure === 'text') return m.textChanged(c.array, c.to);
      return m.arrayResized(c.array, c.from, c.to);
    case 'insert':
      if (c.structure === 'text') return m.textAppend(c.array, c.value, c.shifted);
      if (c.structure === 'stack' && !c.shifted) return m.pushed(c.array, c.value);
      if (c.structure === 'queue' && !c.shifted) return m.enqueued(c.array, c.value);
      return c.shifted ? m.insertedShifting(c.array, c.value, c.index + first) : m.insertedAtEnd(c.array, c.value, c.index + first);
    case 'remove':
      if (c.structure === 'stack' && !c.shifted) return m.popped(c.array, c.value);
      if (c.structure === 'queue' && c.index === 0) return m.dequeued(c.array, c.value);
      return c.shifted ? m.removedShifting(c.array, c.value, c.index + first) : m.removedFromEnd(c.array, c.value, c.index + first);
    case 'insert-many':
      return c.shifted ? m.insertedManyShifting(c.array, c.values, c.index + first) : m.insertedManyAtEnd(c.array, c.values, c.index + first);
    case 'remove-many':
      return c.shifted ? m.removedManyShifting(c.array, c.values, c.index + first) : m.removedManyFromEnd(c.array, c.values);
    case 'set-add':
      return m.setAdded(c.array, c.value);
    case 'set-remove':
      return m.setRemoved(c.array, c.value);
    case 'scalar':
      if (c.from === undefined) return isThrough(c.name) ? m.ranReceived(c.name, String(c.to)) : m.variableCreated(c.name, String(c.to));
      if (c.to === undefined) return m.variableGone(c.name);
      return c.unlinked ? m.refNull(c.name) : m.variableChanged(c.name, c.from, c.to);
    case 'pointer':
      if (c.from === undefined) return isThrough(c.name) ? m.ranReceived(c.name, String(c.to)) : m.variableCreated(c.name, String(c.to));
      if (c.to === undefined) return m.variableGone(c.name);
      // Contadores de laço andam de um em um; o verbo diz a direção sem o aluno fazer a conta.
      if (c.restart) return m.pointerRestarted(c.name);
      if (c.to === c.from + 1) return m.pointerForward(c.name, c.from, c.to);
      if (c.to === c.from - 1) return m.pointerBack(c.name, c.from, c.to);
      return m.variableChanged(c.name, c.from, c.to);
    case 'map-added':
      return m.mapCreated(c.map, c.length);
    case 'map-removed':
      return m.variableGone(c.map);
    case 'map-put':
      return c.from === undefined ? m.mapPutNew(c.map, keyText(c.key), c.value) : m.mapUpdated(c.map, keyText(c.key), c.from, c.value);
    case 'map-remove':
      return m.mapRemoved(c.map, keyText(c.key));
  }
}

/** "ord (BTreeMap)", sem o caminho nem os parâmetros do tipo. No C#, "object {System.Random}" é o object que o código escreveu. */
function unreadNames(list: NonNullable<Snapshot['unread']>): string[] {
  return list.filter((v) => !v.quiet).map(({ name, type }) => {
    const short = type?.replace(/(?:<| \{).*$/s, '').split(/::|[.\\]/).pop()?.trim();
    return short ? `${name} (${short})` : name;
  });
}

/** O que existe no programa e o painel não desenha, dito uma vez, quando a variável aparece. */
export function unreadNote(prev: Snapshot | undefined, next: Snapshot, language: Language): string | undefined {
  const known = new Set(unreadNames(prev?.unread ?? []));
  const names = unreadNames(next.unread ?? []).filter((n) => !known.has(n));
  return names.length > 0 ? MESSAGES[language].unread(names) : undefined;
}

/** A linha usa uma variável que o debugger listou sem o valor: sem isto, o aluno procura por ela no painel. */
export function missingNote(next: Snapshot, language: Language): string | undefined {
  const names = (next.missing ?? []).filter((n) => usesName(next.code ?? '', n));
  return names.length > 0 ? MESSAGES[language].valueMissing(names) : undefined;
}

/** "Nada mudou" só vale para o que o painel mostra: o resto pode ter mudado sem ele ver. */
export function nothingShown(next: Snapshot, language: Language): string | undefined {
  const names = unreadNames(next.unread ?? []);
  return names.length > 0 ? MESSAGES[language].nothingChangedShown(names) : undefined;
}

/** Chave como o aluno escreveria entre colchetes: texto sem aspas (JavaScript) ganha aspas. */
function keyText(key: string): string {
  return /^(["']).*\1$/.test(key) || /^-?\d+(\.\d+)?$/.test(key) ? key : `'${key}'`;
}

/** "numeros tem 5 posições", "lista é uma lista vazia", "grade tem 2 linhas e 3 colunas". */
function describe(c: Extract<Change, { kind: 'array-added' }>, m: Messages): string {
  if (c.uneven) return m.describeNested(c.uneven, c.array, c.length);
  if (c.structure === 'matrix') return m.describeMatrix(c.array, c.length, c.cols ?? 0);
  if (c.structure === 'set') return m.describeSet(c.array, c.length);
  if (c.structure === 'list' || c.structure === 'stack' || c.structure === 'queue' || c.structure === 'deque' || c.structure === 'heap') {
    return m.describeCollection(c.structure, c.array, c.length);
  }
  return m.describeArray(c.array, c.length);
}
