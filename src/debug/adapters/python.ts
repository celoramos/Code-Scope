import type { DapVariable } from '../dap';
import { IDENT, NAME_END, NAME_START } from '../../model/names';
import { asInteger, asLibrary, methodsCalledOn, numericIndex, type CollectionRole, type LanguageAdapter, type VariableShape } from './adapter';
import { heldList, isCallable, isGroup, isOwnName, opaqueText } from './pythonValues';

/*
 * Python pelo debugpy (extensão ms-python.debugpy). Formatos observados no
 * debugpy real (1.8.20, teste de integração com Python 3.12):
 *   escopos:   "Locals" e "Globals"
 *   list:      value "[5, 1, 4, 2, 8]", type "list", sem indexedVariables;
 *              filhos "special variables", "function variables", "0", "1"...
 *              e "len()"
 *   deque:     value "deque(['coxinha'])", type "deque", com um filho "maxlen";
 *              vazio, value "deque([])"
 *   int:       value "5", type "int"; str: value "'pastel'", type "str"
 * Pelo formato documentado, sem exemplo que confirme ainda: tuple (type
 * "tuple") e bool (value "True", type "bool").
 */

const LISTS = new Set(['list', 'deque']);
const MAPS = new Set(['dict', 'defaultdict', 'OrderedDict', 'Counter']);
const ARRAYS = new Set(['tuple', 'array']);
const SETS = new Set(['set', 'frozenset']);
const SCALARS = new Set(['str', 'bool', 'float', 'NoneType', 'complex', 'range', 'bytes', 'bytearray']);
/** Objeto de uma classe: "<__main__.No object at 0x00000146F06538C0>"; o endereço é a identidade. */
const PY_OBJECT = /^<([\p{L}\p{N}_.]+) object at (0x[0-9a-fA-F]+)>$/u;

/** heapq.heappush(fila, x), ou heappush(fila, x) importado. O heapify que o próprio aluno escreveu, no heap sort, mexe num array comum. */
function usesHeapq(source: string, name: string): boolean {
  const alias = /\bimport\s+heapq\s+as\s+([\p{L}_][\p{L}\p{N}_]*)/u.exec(source)?.[1];
  for (const m of source.matchAll(new RegExp(`(?:(${IDENT})\\s*\\.\\s*)?${NAME_START}(heap(?:pushpop|push|pop|ify|replace))\\s*\\(\\s*(?:self\\.)?${name}${NAME_END}`, 'gu'))) {
    if (m[1] ? m[1] === 'heapq' || m[1] === alias : !new RegExp(`\\bdef\\s+${m[2]}\\s*\\(`).test(source)) return true;
  }
  return false;
}

export function pythonRole(source: string, name: string): CollectionRole | undefined {
  const calls = methodsCalledOn(source, name);
  const has = (method: string, args?: string) => calls.some((c) => c.method === method && (args === undefined || c.args === args));
  // heapq trabalha numa lista comum: heappush(fila, x), heapq.heappop(fila).
  if (usesHeapq(source, name)) return { role: 'heap', topFirst: false };
  if (has('appendleft') && (has('append') || has('pop', ''))) return { role: 'deque', topFirst: false };
  if (has('popleft') && has('pop', '')) return { role: 'deque', topFirst: false };
  // pop(0) e popleft() tiram do começo: fila. pop() tira do fim: pilha.
  if (has('popleft') || has('pop', '0')) return { role: 'queue', topFirst: false };
  if (has('append') && has('pop', '')) return { role: 'stack', topFirst: false };
  return undefined;
}

/** Tipos com filhos que não são objetos de uma classe do aluno. */
const NOT_OBJECTS = new Set(['function', 'builtin_function_or_method', 'method', 'module', 'type', 'generator', 'coroutine', 'async_generator', 'memoryview', 'range', 'bytes', 'bytearray']);

/**
 * Repr padrão de um objeto dentro de outro texto ("[<__main__.Ponto object at 0x7f...>]", a chave de
 * um dicionário): vira o nome da classe, que é o que o aluno reconhece.
 */
export function cleanRepr(text: string): string {
  return text.replace(/<(?:[\w.]+\.)?([\p{L}_][\p{L}\p{N}_]*) object at 0x[0-9a-fA-F]+>/gu, '$1');
}

/**
 * Endereço de memória e módulo no texto de funções, classes e geradores: "<function
 * contador.<locals>.mais at 0x000001BB9588B240>" vira "<function mais>". O objeto comum
 * ("<__main__.No object at 0x...>") fica como veio, porque o endereço é a identidade dele.
 */
export function cleanCallables(text: string): string {
  if (!text.includes('<')) return text;
  return text
    .replace(/<(function|(?:async_)?generator object|coroutine object) ((?:<locals>|<lambda>|<genexpr>|[^<>\s])+) at 0x[0-9a-fA-F]+>/g, (_, kind: string, name: string) => `<${kind} ${name.replace(/^.*<locals>\./, '')}>`)
    .replace(/<bound method ((?:<locals>|[^<>\s])+) of (?:<[^<>]*>|[^<>]*)>/g, (_, name: string) => `<bound method ${name.replace(/^.*<locals>\./, '')}>`)
    .replace(/<(built-in method \w+) of [^<>]* at 0x[0-9a-fA-F]+>/g, '<$1>')
    .replace(/<class '(?:[^'<>]|<locals>)*?([\p{L}\p{N}_]+)'>/gu, "<class '$1'>");
}

/** Filhos que o debugpy acrescenta a uma coleção e que não são itens dela. */
function notAnItem(c: DapVariable): boolean {
  return /^(special|function|class) variables$/.test(c.name) || c.name === 'len()' || c.name.startsWith('Too large to show') || c.value.startsWith('<bound method ');
}

export const pythonAdapter: LanguageAdapter = {
  id: 'python',
  truthy: (expression) => `bool(${expression})`,
  label: 'Python',
  debugTypes: ['debugpy', 'python'],
  extensions: ['.py'],
  // A biblioteca só aparece com "justMyCode": false.
  frames: (frames) => frames.map((f) => (f.presentationHint === 'subtle' ? asLibrary(f) : f)),

  normalize: (vars) =>
    vars.map((v) => (v.type === 'str' || !(v.value.includes('<') || v.name.includes('<')) ? v : { ...v, name: v.name.startsWith("'") ? v.name : cleanCallables(v.name), value: cleanCallables(v.value) })),

  localScopes(scopes) {
    const locals = scopes.filter((s) => /^locals?$/i.test(s.name));
    return locals.length > 0 ? locals : scopes.filter((s) => !s.expensive && !/global/i.test(s.name));
  },
  // Dentro de uma função, a lista do módulo que ela muda está em "Globals".
  outerScopes: (scopes) => scopes.filter((s) => /^globals?$/i.test(s.name)),

  shape(v): VariableShape {
    // dict: value "{'sol': 1}", filhos "'sol'" com o valor, mais "len()" e as "special variables".
    if (v.type && MAPS.has(v.type)) return { kind: 'map', ...(v.value === '{}' ? { length: 0 } : {}) };
    if (v.type && LISTS.has(v.type)) {
      if (/^(deque\()?\[\]\)?$/.test(v.value)) return { kind: 'empty-list' };
      return { kind: 'sequence', length: v.indexedVariables || undefined, collection: 'list' };
    }
    // set: value "{1, 3}", filhos com o hash no nome, mais "len()" e as "special variables".
    if (v.type && SETS.has(v.type)) {
      if (/^(set\(\)|frozenset\(\))$/.test(v.value)) return { kind: 'empty-list', collection: 'set' };
      return { kind: 'sequence', collection: 'set' };
    }
    if (v.type && ARRAYS.has(v.type)) return { kind: 'sequence', length: v.indexedVariables || undefined, collection: 'array' };
    if (v.type === 'int') {
      const n = asInteger(v.value);
      return n !== undefined ? { kind: 'integer', value: n } : { kind: 'scalar', value: v.value };
    }
    if (v.type && SCALARS.has(v.type)) return { kind: 'scalar', value: v.value };
    if (isCallable(v)) return { kind: 'scalar', value: v.value, callable: true };
    const obj = PY_OBJECT.exec(v.value);
    if (obj && v.variablesReference > 0) return { kind: 'object', type: obj[1].split('.').pop() ?? obj[1], id: obj[2].toLowerCase() };
    const member = /^<([\p{L}\p{N}_]+\.[\p{L}\p{N}_]+): .*>$/u.exec(v.value);
    if (member && v.type && member[1].startsWith(`${v.type}.`)) return { kind: 'scalar', value: member[1] };
    // dataclass e __repr__ próprio trocam o texto, então o endereço some do valor; quem compara é "is".
    if (v.variablesReference > 0 && v.type && !NOT_OBJECTS.has(v.type)) return { kind: 'object', type: v.type };
    // Iterador, gerador, trava: não há o que abrir, mas a variável existe.
    return v.type !== 'module' && v.value.startsWith('<') ? { kind: 'scalar', value: opaqueText(v.value) } : { kind: 'skip' };
  },

  // Objeto de biblioteca com repr legível (Decimal('1.10'), datetime.date(2026, 1, 1), Fraction(1, 3)):
  // o próprio repr. Do repr padrão (<random.Random object at 0x...>) fica o nome da classe.
  libraryText: async (v) => (v.value.startsWith('<') ? opaqueText(v.value) : v.value),
  variableGroup: isGroup,
  isOwnName,
  heldList,
  indirectSequence(v) {
    if (v.type !== 'array' || !v.value.startsWith('array(')) return undefined;
    const name = v.evaluateName ?? v.name;
    return { length: `len(${name})`, items: (count) => `(${name})[:${count}].tolist()` };
  },

  // "special variables", "function variables", "class variables" e "len()" são do debugpy.
  objectFields: (fields) => fields.filter((f) => !/^(special|function|class) variables$/.test(f.name) && f.name !== 'len()'),
  isNull: (v) => v.type === 'NoneType' || v.value === 'None',
  // Listas não mostram endereço no valor: "a is b" decide se são a mesma.
  identityExpr: (a, b) => `(${a}) is (${b})`,
  // 'ValueError("invalid literal for int() with base 10: \'abc\'")'.
  caughtError(v) {
    const m = /^(\w*(?:Error|Exception))\((.*)\)$/s.exec(v.value);
    if (!m || v.type !== m[1]) return undefined;
    return { type: m[1], message: m[2].replace(/^(["'])(.*)\1$/s, '$2') };
  },
  mapEntry: (child) => (notAnItem(child) ? undefined : { key: cleanRepr(child.name), value: cleanRepr(child.value) }),

  setItem: (c) => !notAnItem(c),
  // A partir de 100 itens o debugpy para de listar, e só o "len()" diz o tamanho.
  reportedSize(children) {
    const n = children.find((c) => c.name === 'len()')?.value;
    return n === undefined ? undefined : asInteger(n);
  },
  elementIndex: numericIndex,
  formatElement: (v) => cleanRepr(v.value),
  collectionRole: pythonRole,
  // O debugpy guarda o valor devolvido como "(return) fatorial" nas locais de quem chamou.
  returnValue: (v) => {
    const m = /^\(return\)\s*(.+)$/.exec(v.name);
    return m ? { function: m[1].split('.').pop(), value: v.value } : undefined;
  },
};
