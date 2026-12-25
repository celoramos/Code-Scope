import type { DapStackFrame, DapVariable } from '../dap';
import { isSafe } from '../../model/condition';
import { asInteger, type CollectionRole, type VariableShape } from './adapter';
import { translatedAdapter, type Ask, type Page, type Reader, type Translated } from './translated';

/*
 * PHP pelo Xdebug (extensão xdebug.php-debug, sessão "php"). Formatos observados no php-debug 1.40
 * com o PHP 8.5:
 *   escopos:    "Locals", "Superglobals" e "User defined constants"
 *   quadros:    "{main}", "usa", "Conta->depositar", "Conta::criar", "{closure:usa():23}"
 *   array:      value "array(2)"; os filhos têm a chave no nome, sem aspas ("0", "Ana"), e com aspas
 *               no fim do evaluateName ("$idade["Ana"]"). Lista e dicionário são o mesmo tipo: é lista
 *               quando as chaves são 0, 1, 2...
 *   páginas:    filter e count são ignorados; start escolhe a página de 100
 *   objeto:     value "Conta", type "object", um filho por campo; campo privado de uma classe de fora
 *               vem como "*SplHeap*heap"
 *   enum:       objeto com o campo name
 *   sem valor:  "uninitialized", antes da primeira atribuição
 */

const PAGE = 100;
/** Funções do PHP que só leem. */
const PURE = /^(?:count|sizeof|strlen|mb_strlen|isset|empty|in_array|array_key_exists|is_\w+|intdiv|fmod|floor|ceil|round|sqrt|str_contains|str_starts_with|str_ends_with|strtolower|strtoupper|trim)$/;

/** Estruturas prontas do PHP, com o campo que guarda os itens. */
const HOLDERS: Record<string, { field: RegExp; role?: CollectionRole['role'] }> = {
  SplStack: { field: /dllist$/, role: 'stack' },
  SplQueue: { field: /dllist$/, role: 'queue' },
  SplDoublyLinkedList: { field: /dllist$/ },
  SplMinHeap: { field: /\*heap$/, role: 'heap' },
  SplMaxHeap: { field: /\*heap$/, role: 'heap' },
  SplPriorityQueue: { field: /^heap$/, role: 'heap' },
  ArrayObject: { field: /^storage$/ },
  ArrayIterator: { field: /^storage$/ },
};

/** "App\Conta" vira "Conta". */
const shortName = (type: string) => type.split('\\').pop() ?? type;

const page = (v: DapVariable, start: number, ask: Ask) => ask.raw(v, start > 0 ? { start, count: PAGE } : {});

/** A chave como está no código ("Ana" entre aspas, 2 sem): o fim do evaluateName, depois do nome do array. */
function keyOf(child: DapVariable): string {
  const written = /\[("(?:[^"\\]|\\.)*"|-?\d+)\]$/.exec(child.evaluateName ?? '')?.[1];
  return written ?? (/^-?\d+$/.test(child.name) ? child.name : `"${child.name}"`);
}

const plain = (v: DapVariable, shape: VariableShape): Translated => ({ ...v, variablesReference: 0, shape });

async function readArray(v: DapVariable, ask: Ask): Promise<Translated> {
  const length = v.indexedVariables ?? 0;
  if (length === 0) return { ...plain(v, { kind: 'empty-list' }), value: '[]' };
  const first = await page(v, 0, ask);
  const list = first.every((c, i) => c.name === String(i));
  return { ...v, shape: list ? { kind: 'sequence', length, collection: 'list' } : { kind: 'map', length } };
}

async function readObject(v: DapVariable, ask: Ask): Promise<Translated> {
  const type = shortName(v.value);
  if (type === 'Closure') return plain(v, { kind: 'scalar', value: 'function', callable: true });
  if (type === 'SplFixedArray') return { ...v, shape: { kind: 'sequence', length: v.indexedVariables ?? 0, collection: 'array' } };
  const fields = await page(v, 0, ask);
  const holder = HOLDERS[type];
  const items = holder && fields.find((f) => holder.field.test(f.name));
  if (items) {
    const inner = await readArray(items, ask);
    const { role } = holder;
    if (inner.shape.kind === 'empty-list') return { ...inner, name: v.name, shape: { kind: 'empty-list', ...(role && role !== 'heap' && role !== 'deque' ? { collection: role } : {}) } };
    if (inner.shape.kind === 'sequence') return { ...inner, name: v.name, evaluateName: v.evaluateName, shape: { ...inner.shape, ...(role ? { role: { role, topFirst: false } } : {}) } };
  }
  const field = (name: string) => fields.find((f) => f.name === name)?.value.replace(/^"(.*)"$/s, '$1');
  // Todo erro do PHP, inclusive o de uma classe do aluno, tem a parte interna de Exception ou de Error.
  const error = fields.some((f) => /^\*(?:Exception|Error)\*string$/.test(f.name)) ? { type, message: field('message') } : undefined;
  const date = field('date');
  return { ...v, value: type, shape: { kind: 'object', type }, ...(error ? { error } : {}), ...(date !== undefined && field('timezone') !== undefined ? { text: date } : {}) };
}

const reader: Reader = {
  read(v, ask) {
    // O php-debug guarda as perguntas dele numa variável do programa.
    if (v.type === 'uninitialized' || v.name === '$eval_cache') return undefined;
    const type = v.type ?? '';
    if (type === 'array') return readArray(v, ask);
    if (type === 'object') return readObject(v, ask);
    const n = type === 'int' || type === '' ? asInteger(v.value) : undefined;
    if (n !== undefined) return plain(v, { kind: 'integer', value: n });
    return plain(v, { kind: 'scalar', value: v.value });
  },

  async children(v, asked: Page | undefined, ask) {
    const start = asked?.start ?? 0;
    const from = Math.floor(start / PAGE) * PAGE;
    const kids = (await page(v, from, ask)).slice(start - from, asked ? start - from + asked.count : undefined);
    if (v.shape.kind === 'map') return kids.map((c) => ({ ...c, name: keyOf(c) }));
    // "*Pai*saldo" é o campo privado que veio da classe de cima.
    return v.shape.kind === 'object' ? kids.map((c) => ({ ...c, name: c.name.replace(/^\*[^*]+\*/, '') })) : kids;
  },
};

/** "{main}" é o arquivo, "Conta->depositar" é método, "{closure...}" não tem nome. */
function frameName(name: string): string {
  if (name === '{main}' || /^(?:require|include)(?:_once)?$/.test(name)) return '<module>';
  if (/\{closure/.test(name)) return '<lambda>';
  return name.split('\\').pop()?.replace(/->|::/, '.') ?? name;
}

/** array_push($pilha, x) ou $pilha[] = x com array_pop($pilha) é pilha; com array_shift($pilha) é fila. */
export function phpRole(source: string, name: string): CollectionRole | undefined {
  const n = name.replace(/\$/g, '\\$');
  const called = (fn: string) => new RegExp(`\\b${fn}\\s*\\(\\s*${n}\\s*[,)]`, 'u').test(source);
  if (!called('array_push') && !new RegExp(`${n}\\s*\\[\\s*\\]\\s*=(?!=)`, 'u').test(source)) return undefined;
  if (called('array_shift')) return { role: 'queue', topFirst: false };
  return called('array_pop') ? { role: 'stack', topFirst: false } : undefined;
}

export const phpAdapter = translatedAdapter(
  {
    id: 'php',
    label: 'PHP',
    debugTypes: ['php'],
    extensions: ['.php'],
    localScopes: (scopes) => scopes.filter((s) => /^locals$/i.test(s.name)),
    outerScopes: (scopes) => scopes.filter((s) => /constants$/i.test(s.name)),
    frames: (frames: DapStackFrame[]) => frames.map((f) => ({ ...f, name: frameName(f.name) })),
    enumSeparator: '::',
    truthy: (e) => `(bool)(${e})`,
    // $fila->max() roda código do aluno, mesmo quando o nome parece o de uma função que só lê.
    readsOnly: (part) => !/(?:->|::)\s*\w+\s*\(/.test(part) && isSafe(part, PURE),
    identityExpr: (a, b) => `${a} === ${b}`,
    arraysAreValues: true,
    collectionRole: phpRole,
    // $idade["Ana"] = 20 e $idade[$nome] = 20: o array vazio vai ser um dicionário.
    emptyIsMap: (source, name) => new RegExp(`\\${name}\\[\\s*["'][^\\]]*\\]\\s*(?:=(?!=)|\\+\\+|[-+*.]=|\\[)`, 'u').test(source),
  },
  reader,
);
