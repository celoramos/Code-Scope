import { pythonColon } from './block';
import { balanced } from './condition';
import { justFreed } from './freed';
import { arrayText, held, mapText, NULLS, nullValues } from './held';
import { objectNames, positions } from './heapIdentity';
import { usesName } from './names';
import { rebinds } from './rebind';
import type { ArrayVar, MapVar, ObjectField, Snapshot } from './snapshot';
import { isThrough, lineRun, toldThrough, unmoved, viaOf, writtenThrough, type Via } from './through';

export type Structure = 'array' | 'list' | 'stack' | 'queue' | 'matrix' | 'text' | 'set' | 'deque' | 'heap';

/** first 1: na linguagem do programa a primeira posição é a 1 (Lua). index conta sempre a partir de 0, como o desenho. */
interface Based {
  first?: 1;
}

/** via: a linha escreveu por um ponteiro do C (*p = 10), que aponta para o lugar que mudou. */
interface Written {
  via?: Via;
}

/** Um campo do struct que mora numa posição do array: "nome" ou "nascimento.ano". */
export interface FieldChange {
  name: string;
  from: string;
  to: string;
}

/*
 * Em matrizes, "array" é o nome da linha ("grade[1]"), então as mudanças de
 * células reaproveitam os mesmos tipos de um array simples.
 */
export type Change =
  /** fields: a posição guarda um struct, e só estes campos dele mudaram. */
  | ({ kind: 'set'; array: string; index: number; from: string; to: string; fields?: FieldChange[] } & Based & Written)
  /** steps 2: a troca terminou agora, mas começou no passo anterior (via variável auxiliar). */
  | ({ kind: 'swap'; array: string; a: number; b: number; steps: 1 | 2 } & Based)
  /** Lista ganhou um item; shifted diz se havia itens depois dele, que andaram para a direita. */
  | ({ kind: 'insert'; array: string; index: number; value: string; shifted: boolean; structure: Structure } & Based)
  /** Lista perdeu um item; shifted diz se os itens seguintes voltaram uma posição. */
  | ({ kind: 'remove'; array: string; index: number; value: string; shifted: boolean; structure: Structure } & Based)
  /** Lista ganhou ou perdeu um bloco de itens vizinhos num passo só (addAll, extend, splice, del a[1:3]). */
  | ({ kind: 'insert-many'; array: string; index: number; values: string[]; shifted: boolean; structure: Structure } & Based)
  | ({ kind: 'remove-many'; array: string; index: number; values: string[]; shifted: boolean; structure: Structure } & Based)
  /** Conjunto ganhou ou perdeu um item; num conjunto não há posição. */
  | { kind: 'set-add'; array: string; value: string }
  | { kind: 'set-remove'; array: string; value: string }
  | { kind: 'array-added'; array: string; length: number; structure: Structure; cols?: number; /** Lista de listas de tamanhos diferentes. */ uneven?: 'list' | 'array' }
  /** O nome passou a apontar para outra lista; text são os itens dela. */
  | { kind: 'array-replaced'; array: string; structure: Structure; text: string }
  | { kind: 'array-removed'; array: string }
  | { kind: 'array-resized'; array: string; from: number; to: number; structure?: Structure }
  /** restart: a linha que rodou é o for que conta com ela, e a contagem começou de novo. */
  | ({ kind: 'pointer'; name: string; from?: number; to?: number; restart?: true } & Written)
  /** unlinked: apontava para um objeto e agora não aponta para nenhum. */
  | ({ kind: 'scalar'; name: string; from?: string; to?: string; unlinked?: true } & Written)
  /** Dicionário: chave nova (sem from) ou valor trocado. */
  | { kind: 'map-put'; map: string; key: string; value: string; from?: string }
  | { kind: 'map-remove'; map: string; key: string; value: string }
  | { kind: 'map-added'; map: string; length: number }
  | { kind: 'map-replaced'; map: string; text: string }
  | { kind: 'map-removed'; map: string };

/**
 * O que mudou de prev para next. Se older (o passo antes de prev) vier, uma
 * troca feita em dois passos com variável auxiliar também é reconhecida.
 */
export function diff(prev: Snapshot | undefined, next: Snapshot, older?: Snapshot): Change[] {
  if (!prev) return [...next.arrays.map(added), ...(next.maps ?? []).map((m): Change => ({ kind: 'map-added', map: m.name, length: m.length }))];

  const changes: Change[] = [];
  const before = byName(prev.arrays);
  const oldest = older ? byName(older.arrays) : undefined;
  const ran = lineRun(prev, next);

  for (const arr of next.arrays) {
    const p = before.get(arr.name);
    // Uma lista não vira conjunto: é outra coisa, com o mesmo nome.
    if (!p || (p.kind === 'set') !== (arr.kind === 'set')) {
      changes.push(added(arr));
      continue;
    }
    changes.push(...arrayStep(p, arr, oldest?.get(arr.name), rebinds(ran, arr.name, next.file)));
  }
  const after = byName(next.arrays);
  for (const p of prev.arrays) {
    if (!after.has(p.name)) changes.push({ kind: 'array-removed', array: p.name });
  }

  const fields = fieldContents(next);
  const [was, wasOlder] = [fieldContents(prev), fieldContents(older)];
  const inFields = [...fields].map(([key, { name, array, map, own, place }]) => {
    const p = was.get(key);
    const replaced = rebinds(ran, name, next.file) || (own !== undefined && rebinds(ran, own, next.file));
    if (array && p?.array) return { place, steps: arrayStep(p.array, array, wasOlder.get(key)?.array, replaced) };
    // O ponteiro que já existia e passou a levar a um array: p->itens = malloc(...).
    if (array?.id && fieldAt(prev, key)) return { place, steps: [added(array)] };
    return { place, steps: map && p?.map ? mapStep(p.map, map, replaced) : [] };
  });
  // O struct que mora em turma[1] já foi contado inteiro com a posição dele.
  const told = changedCells([...changes, ...inFields.flatMap((f) => f.steps)]);
  changes.push(...inFields.flatMap((f) => (positions(f.place).some((at) => told.has(at)) ? [] : f.steps)));

  changes.push(...dictionaryChanges(prev, next, ran), ...pointerChanges(prev, next), ...scalarChanges(prev, next));
  const fromOne = new Set([...next.arrays, ...[...fields.values()].flatMap((f) => f.array ?? [])].flatMap((a) => [a, ...(a.rows ?? [])]).filter((a) => a.first).map((a) => a.name));
  const written = writtenThrough(prev, ran);
  const freed = justFreed(prev, next);
  return sameVariable(changes, prev, next)
    .filter((c) => !('name' in c && isThrough(c.name)) || toldThrough(prev, next, c.name))
    // O ponteiro não mudou: quem conta que a memória foi liberada é freedNote.
    .filter((c) => !((c.kind === 'scalar' || c.kind === 'set') && c.to !== undefined && freed.has(c.to)))
    .map((c) => {
      if (('index' in c || c.kind === 'swap') && fromOne.has(c.array)) return { ...c, first: 1 };
      const place = c.kind === 'set' ? `${c.array}[${c.index}]${c.fields?.length === 1 ? `.${c.fields[0].name}` : ''}` : (c.kind === 'pointer' || c.kind === 'scalar') && c.from !== undefined && c.to !== undefined ? c.name : undefined;
      const via = place ? viaOf(written, place) : undefined;
      return via ? { ...c, via } : c;
    });
}

/**
 * x = None e depois x = 5, ou lista = [1, 2] e depois lista = null: o painel guarda números, textos, listas e objetos em
 * lugares diferentes, mas para o aluno é a mesma variável. Sem isto, a frase diria que x foi criada e que x saiu de
 * escopo. O mesmo vale para a que o debugger deixou de informar num dos dois passos.
 */
function sameVariable(changes: Change[], prev: Snapshot, next: Snapshot): Change[] {
  return changes.flatMap((c): Change[] => {
    const name = 'name' in c ? c.name : 'array' in c ? c.array : c.map;
    const variable = c.kind === 'pointer' || c.kind === 'scalar';
    // Continua existindo, com outra coisa dentro: quem conta é a mudança que diz o que ela guarda agora.
    if ((variable && c.to === undefined) || c.kind === 'array-removed' || c.kind === 'map-removed') return next.missing?.includes(name) || held(next, name) !== undefined ? [] : [c];
    const born = variable ? c.from === undefined : c.kind === 'array-added' || c.kind === 'map-added';
    if (!born) return [c];
    if (prev.missing?.includes(name)) return [];
    const text = c.kind === 'array-added' && c.structure === 'text' ? held(next, name) : undefined;
    const [from, to] = [held(prev, name), variable ? String(c.to) : text];
    // O texto que passou a ser lido letra por letra é o mesmo texto; já uma lista no lugar de um número é outra coisa.
    if (from === undefined || to === undefined || (text !== undefined && !from.startsWith('"'))) return [c];
    const unlinked = NULLS.has(to) && (prev.refs?.some((r) => r.name === name && r.ref !== null) || prev.unread?.some((v) => v.name === name && v.quiet));
    return [{ kind: 'scalar', name, from, to, ...(unlinked ? { unlinked: true as const } : {}) }];
  });
}

/** O array ou o dicionário que mora num campo, com o nome do caminho até ele: this.itens, agenda.contatos. */
export interface FieldContent {
  name: string;
  /** O lugar do objeto dono do campo, no C. */
  place?: string;
  /** Sem nenhum dos dois, o painel sabe que há uma coleção ali, mas não a leu. */
  array?: ArrayVar;
  map?: MapVar;
  /** O nome do campo, que basta para um método do próprio objeto: itens = outro. */
  own?: string;
}

/** O que mora nos campos dos objetos, pelo objeto e pelo campo. */
export function fieldContents(s: Snapshot | undefined): Map<string, FieldContent> {
  const found = new Map<string, FieldContent>();
  if (!s?.heap?.some((o) => o.fields.some(isCollection))) return found;
  const nameOf = objectNames(s);
  for (const o of s.heap) {
    const path = nameOf(o.id);
    for (const f of path === undefined ? [] : o.fields.filter(isCollection)) {
      const name = `${path}.${f.name}`;
      const { items, entries } = f;
      const rows = items?.rows?.map((r, i) => ({ ...r, name: `${name}[${i + (items.first ?? 0)}]` }));
      found.set(`${o.id}.${f.name}`, {
        name,
        place: o.place,
        ...(items ? { array: { ...items, name, ...(f.at ? { id: f.at } : {}), ...(rows ? { rows } : {}) } } : {}),
        ...(entries ? { map: { ...entries, name } } : {}),
        ...(/^\$?(?:this|self)$/.test(path ?? '') ? { own: f.name } : {}),
      });
    }
  }
  return found;
}

/** As posições que as mudanças já contam: "turma[1]". */
export const changedCells = (changes: readonly Change[]): Set<string> => new Set(changes.flatMap((c) => (c.kind === 'set' ? [`${c.array}[${c.index}]`] : c.kind === 'swap' ? [`${c.array}[${c.a}]`, `${c.array}[${c.b}]`] : [])));

const fieldAt = (s: Snapshot, key: string): ObjectField | undefined => {
  const dot = key.lastIndexOf('.');
  return s.heap?.find((o) => o.id === key.slice(0, dot))?.fields.find((f) => f.name === key.slice(dot + 1));
};

const isCollection = (f: ObjectField): boolean => Boolean(f.items ?? f.entries) || f.value === '[…]' || f.value === '{…}';

/** Os arrays das variáveis e os que moram em campos. */
export const everyArray = (s: Snapshot): ArrayVar[] => [...s.arrays, ...[...fieldContents(s).values()].flatMap((f) => f.array ?? [])];

/** O array que o código chama assim: o de uma variável ou o de um campo (this.itens, e só itens num método da classe). */
export const arrayNamed = (s: Snapshot, name: string): ArrayVar | undefined =>
  s.arrays.find((a) => a.name === name) ?? [...fieldContents(s).values()].find((f) => f.name === name || f.own === name)?.array;

/** O que aconteceu com um array que já existia. replaced: a linha guardou outro no lugar dele. */
function arrayStep(p: ArrayVar, arr: ArrayVar, oldest: ArrayVar | undefined, replaced: boolean): Change[] {
  // Uma lista não vira conjunto: o campo recebeu outra coisa.
  const other = (p.kind === 'set') !== (arr.kind === 'set');
  const inside = other ? [] : changesInside(p, arr, oldest);
  if (!other && (inside.length === 0 || arr.kind === 'text' || !(replaced || pointsElsewhere(p, arr)))) return inside;
  return [{ kind: 'array-replaced', array: arr.name, structure: arr.rows ? 'matrix' : (arr.kind ?? 'array'), text: arrayText(arr) }];
}

/** O que mudou dentro da mesma lista, do mesmo conjunto ou da mesma matriz. */
function changesInside(p: ArrayVar, arr: ArrayVar, oldest: ArrayVar | undefined): Change[] {
  if (arr.kind === 'set' && p.kind === 'set') return setChanges(p, arr);
  if ((p.rows && arr.rows) || ((p.rows ?? arr.rows) && p.length === arr.length)) return matrixChanges(p, arr, oldest);
  if (p.length === arr.length) return completeTwoStepSwaps(arrayChanges(p, arr), oldest, arr);
  // Array não cresce: tamanho diferente é outro array. Só coleções ganham e perdem itens.
  const list = arr.kind && arr.kind !== 'array' ? listChange(p, arr) : undefined;
  return [list ?? { kind: 'array-resized', array: arr.name, from: p.length, to: arr.length, ...(arr.kind === 'text' ? { structure: 'text' as const } : {}) }];
}

/** No C, atual = prox leva o ponteiro para outro array. O realloc também pode mudar o endereço, mas leva os itens junto. */
function pointsElsewhere(prev: ArrayVar, next: ArrayVar): boolean {
  if (!prev.id?.startsWith('0x') || !next.id?.startsWith('0x') || prev.id === next.id) return false;
  const [before, after] = [contents(prev, next), contents(next, prev)];
  return before.some((v, i) => i < after.length && v !== after[i] && !unread(prev, next, i));
}

/** O que há em cada posição, para comparar com o outro passo: o struct tem campos que não cabem no texto dela. */
function contents(a: ArrayVar, other: ArrayVar): string[] {
  if (!a.fields || !other.fields) return a.values;
  return a.values.map((v, i) => a.fields?.[i]?.map((f) => `${f.name}: ${f.value}`).join('\n') ?? v);
}

/** O struct que não tinha sido lido num dos passos não mudou: só agora se vê o que há nele. */
const unread = (prev: ArrayVar, next: ArrayVar, i: number): boolean => !!prev.fields && !!next.fields && (prev.fields[i] === null || next.fields[i] === null);

/** Até quantos campos de um struct são contados um por um. */
const MAX_FIELDS = 3;

function changedFields(prev: ArrayVar, next: ArrayVar, i: number): { fields?: FieldChange[] } {
  const [was, is] = [prev.fields?.[i], next.fields?.[i]];
  if (!was || !is) return {};
  const before = new Map(was.map((f) => [f.name, f.value]));
  const fields = is.flatMap((f) => {
    const from = before.get(f.name);
    return from === undefined || from === f.value ? [] : [{ name: f.name, from, to: f.value }];
  });
  const few = fields.length <= MAX_FIELDS && (fields.length < is.length || is.length === 1);
  // O que não aparece no texto da posição precisa ser dito pelo nome do campo.
  if (few || prev.values[i] === next.values[i]) return { fields: fields.slice(0, MAX_FIELDS) };
  return {};
}

/** Posições alteradas de um mesmo array, juntando pares que trocaram de valor. */
function arrayChanges(prev: ArrayVar, next: ArrayVar): Change[] {
  const changed: number[] = [];
  const [before, after] = [contents(prev, next), contents(next, prev)];
  const n = Math.min(before.length, after.length);
  for (let i = 0; i < n; i++) if (before[i] !== after[i] && !unread(prev, next, i)) changed.push(i);

  const paired = new Set<number>();
  const changes: Change[] = [];
  for (const a of changed) {
    if (paired.has(a)) continue;
    const b = changed.find(
      (b) => b > a && !paired.has(b) && before[a] === after[b] && before[b] === after[a],
    );
    if (b !== undefined) {
      paired.add(a).add(b);
      changes.push({ kind: 'swap', array: next.name, a, b, steps: 1 });
    }
  }
  for (const i of changed) {
    if (!paired.has(i)) {
      changes.push({ kind: 'set', array: next.name, index: i, from: prev.values[i], to: next.values[i], ...changedFields(prev, next, i) });
    }
  }
  return changes;
}

/**
 * Troca com auxiliar: temp = a[x]; a[x] = a[y]; a[y] = temp.
 * O passo do meio só mostra a[x] mudando; o último só mostra a[y]. Olhando
 * dois passos atrás a troca aparece inteira, então o último "set" vira "swap".
 */
function completeTwoStepSwaps(latest: Change[], older: ArrayVar | undefined, next: ArrayVar): Change[] {
  if (!older || older.length !== next.length) return latest;
  const sets = latest.filter((c): c is Extract<Change, { kind: 'set' }> => c.kind === 'set');
  if (sets.length === 0) return latest;

  const swaps = arrayChanges(older, next).filter((c): c is Extract<Change, { kind: 'swap' }> => c.kind === 'swap');
  return latest.map((c) => {
    if (c.kind !== 'set') return c;
    const s = swaps.find((s) => s.a === c.index || s.b === c.index);
    const other = s && (s.a === c.index ? s.b : s.a);
    if (!s || sets.some((x) => x.index === other)) return c;
    return { ...s, steps: 2 };
  });
}

/** A posição ainda não tem linha: int[][] m = new int[3][], int **m = malloc(...). */
const NO_ROW = /^(?:0x[0-9a-f]+|null|NULL|nullptr|nil|None|undefined)(?![\p{L}\p{N}_])/u;
const hasRow = (a: ArrayVar, r: number): boolean => a.rows !== undefined && !NO_ROW.test(a.values[r] ?? '');
const rowsOf = (a: ArrayVar): ArrayVar[] => a.rows ?? a.values.map((_, i) => ({ name: `${a.name}[${i + (a.first ?? 0)}]`, values: [], length: 0 }));

/** Célula a célula, linha por linha; cada linha se comporta como um array. */
function matrixChanges(prev: ArrayVar, next: ArrayVar, older: ArrayVar | undefined): Change[] {
  const prevRows = rowsOf(prev);
  const nextRows = rowsOf(next);
  if (prevRows.length !== nextRows.length) {
    return [{ kind: 'array-resized', array: next.name, from: prev.length, to: next.length }];
  }
  return nextRows.flatMap((row, r) => {
    const p = prevRows[r];
    if (!hasRow(prev, r) || !hasRow(next, r)) {
      const [from, to] = [prev.values[r], next.values[r]];
      if (from === to) return [];
      return hasRow(next, r) && NO_ROW.test(from) ? [added(row)] : [{ kind: 'set', array: next.name, index: r, from, to }];
    }
    if (p.length !== row.length) return [{ kind: 'array-resized', array: row.name, from: p.length, to: row.length }];
    return completeTwoStepSwaps(arrayChanges(p, row), older?.rows?.[r], row);
  });
}

/**
 * Lista que cresceu ou encolheu um item: acha a posição que explica a
 * diferença inteira. Sem uma posição assim (vários itens, ou lista truncada),
 * devolve undefined e quem chamou trata como redimensionamento.
 */
function listChange(prev: ArrayVar, next: ArrayVar): Change | undefined {
  const complete = prev.values.length === prev.length && next.values.length === next.length;
  if (!complete || prev.length === next.length) return undefined;
  if (Math.abs(prev.length - next.length) > 1) return blockChange(prev, next);

  const grew = next.length > prev.length;
  const [longer, shorter] = grew ? [contents(next, prev), contents(prev, next)] : [contents(prev, next), contents(next, prev)];
  const { values } = grew ? next : prev;
  // Com valores repetidos mais de uma posição explica a diferença. Escolhe a que a
  // estrutura usaria: inserção no fim, remoção no topo da pilha ou na frente da fila.
  const fromEnd = grew || next.kind === 'stack';
  const order = longer.map((_, i) => (fromEnd ? longer.length - 1 - i : i));
  for (const k of order) {
    if (longer.every((v, i) => i === k || v === shorter[i < k ? i : i - 1])) {
      const shifted = k < longer.length - 1;
      const structure = next.kind ?? 'list';
      return grew
        ? { kind: 'insert', array: next.name, index: k, value: values[k], shifted, structure }
        : { kind: 'remove', array: next.name, index: k, value: values[k], shifted, structure };
    }
  }
  return undefined;
}

/**
 * Conjunto: o que entrou e o que saiu, pela presença do valor. A ordem que o
 * debugger mostra pode mudar sem nada entrar ou sair (o Python e o HashSet
 * guardam pela conta do hash), e isso não é mudança para o aluno.
 */
function setChanges(prev: ArrayVar, next: ArrayVar): Change[] {
  const before = new Set(prev.values);
  const after = new Set(next.values);
  return [
    ...next.values.filter((v) => !before.has(v)).map((value): Change => ({ kind: 'set-add', array: next.name, value })),
    ...prev.values.filter((v) => !after.has(v)).map((value): Change => ({ kind: 'set-remove', array: next.name, value })),
  ];
}

/**
 * Vários itens de uma vez: se formam um bloco contíguo (o começo e o fim da
 * lista não mudaram), é um insert-many ou remove-many nesse lugar. Sem um bloco
 * assim, quem chamou trata como redimensionamento.
 */
function blockChange(prev: ArrayVar, next: ArrayVar): Change | undefined {
  const grew = next.length > prev.length;
  const [longer, shorter] = grew ? [next.values, prev.values] : [prev.values, next.values];
  let start = 0;
  while (start < shorter.length && longer[start] === shorter[start]) start++;
  let tail = 0;
  while (tail < shorter.length - start && longer[longer.length - 1 - tail] === shorter[shorter.length - 1 - tail]) tail++;
  if (start + tail !== shorter.length) return undefined;
  const values = longer.slice(start, longer.length - tail);
  const shifted = tail > 0;
  const structure = next.kind ?? 'list';
  return grew
    ? { kind: 'insert-many', array: next.name, index: start, values, shifted, structure }
    : { kind: 'remove-many', array: next.name, index: start, values, shifted, structure };
}

/** O cabeçalho do for da linha: "for (int j = 0; j < n; j++)", "for j in range(n):", "for j := 0; j < n; j++ {". */
function forHeaderOf(code: string | undefined): string | undefined {
  const m = /^(?:\}\s*)?(?:async\s+)?for\b\s*/.exec(code ?? '');
  if (!code || !m) return undefined;
  if (code[m[0].length] === '(') return balanced(code, m[0].length);
  return code.slice(m[0].length, pythonColon(code) ?? (code.indexOf('{') < 0 ? code.length : code.indexOf('{')));
}

function pointerChanges(prev: Snapshot, next: Snapshot): Change[] {
  const header = next.jumped || next.skipped ? undefined : forHeaderOf(prev.code);
  return mapChanges(
    prev.pointers.map((p) => [p.name, p.value]),
    next.pointers.map((p) => [p.name, p.value]),
  ).map(([name, from, to]) => ({ kind: 'pointer', name, from, to, ...(to === 0 && from !== undefined && from > 0 && header && usesName(header, name) ? { restart: true as const } : {}) }));
}

/** Textos, decimais, true e false, e a variável que vale null: em Java e C#, o debugger não diz de que tipo ela é. */
function scalarChanges(prev: Snapshot, next: Snapshot): Change[] {
  const simple = (s: Snapshot): [string, string][] => [...(s.scalars ?? []).map((v): [string, string] => [v.name, v.value]), ...nullValues(s)];
  const scalar = (s: Snapshot, name: string) => s.scalars?.find((v) => v.name === name);
  return mapChanges(simple(prev), simple(next))
    .filter(([name]) => !unmoved(scalar(prev, name), scalar(next, name)))
    .map(([name, from, to]) => ({ kind: 'scalar', name, from, to }));
}

/** Variáveis que mudaram, surgiram (from undefined) ou sumiram (to undefined). */
function mapChanges<T>(before: [string, T][], after: [string, T][]): [string, T | undefined, T | undefined][] {
  const b = new Map(before);
  const a = new Map(after);
  const out: [string, T | undefined, T | undefined][] = [];
  for (const [name, to] of a) if (b.get(name) !== to) out.push([name, b.get(name), to]);
  for (const [name, from] of b) if (!a.has(name)) out.push([name, from, undefined]);
  return out;
}

/** Que tipo de estrutura nasceu, para a frase dizer "lista" ou "matriz" e não só "array". */
function added(a: ArrayVar): Change {
  // Fila de tuplas (o heap do Dijkstra) continua fila; lista de adjacência não tem um número de colunas.
  if (a.rows && (!a.kind || a.kind === 'list')) {
    const cols = Math.max(0, ...a.rows.map((r) => r.length));
    const uneven = a.rows.some((r) => r.length !== cols);
    return { kind: 'array-added', array: a.name, length: a.length, structure: 'matrix', cols, ...(uneven ? { uneven: a.kind ?? 'array' } : {}) };
  }
  return { kind: 'array-added', array: a.name, length: a.length, structure: a.kind ?? 'array' };
}

function byName(arrays: ArrayVar[]): Map<string, ArrayVar> {
  return new Map(arrays.map((a) => [a.name, a]));
}

/** O que aconteceu com um dicionário que já existia. replaced: a linha guardou outro no lugar dele. */
function mapStep(p: MapVar, m: MapVar, replaced: boolean): Change[] {
  const inside: Change[] = [];
  const old = new Map(p.entries.map((e) => [e.key, e.value]));
  const now = new Set(m.entries.map((e) => e.key));
  for (const e of m.entries) {
    const was = old.get(e.key);
    if (was === undefined) inside.push({ kind: 'map-put', map: m.name, key: e.key, value: e.value });
    else if (was !== e.value) inside.push({ kind: 'map-put', map: m.name, key: e.key, value: e.value, from: was });
  }
  // Só dá para dizer que uma chave saiu quando o dicionário inteiro foi lido.
  if (p.entries.length === p.length && m.entries.length === m.length) {
    for (const e of p.entries) if (!now.has(e.key)) inside.push({ kind: 'map-remove', map: m.name, key: e.key, value: e.value });
  }
  return inside.length > 0 && replaced ? [{ kind: 'map-replaced', map: m.name, text: mapText(m) }] : inside;
}

/** Chaves que entraram, saíram ou trocaram de valor em cada dicionário. */
function dictionaryChanges(prev: Snapshot, next: Snapshot, ran: string | undefined): Change[] {
  const changes: Change[] = [];
  const before = new Map((prev.maps ?? []).map((m) => [m.name, m]));
  for (const m of next.maps ?? []) {
    const p = before.get(m.name);
    if (!p) {
      changes.push({ kind: 'map-added', map: m.name, length: m.length });
      continue;
    }
    changes.push(...mapStep(p, m, rebinds(ran, m.name, next.file)));
  }
  const after = new Set((next.maps ?? []).map((m) => m.name));
  for (const p of prev.maps ?? []) if (!after.has(p.name)) changes.push({ kind: 'map-removed', map: p.name });
  return changes;
}
