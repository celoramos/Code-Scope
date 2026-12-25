import type { DapStackFrame, DapVariable } from '../dap';
import { asInteger, IDENT, methodsCalledOn, type CollectionRole, type VariableShape } from './adapter';
import { cut, translatedAdapter, type Ask, type Page, type Reader, type Translated } from './translated';

/*
 * Dart pelo Dart-Code (sessão "dart"). Formatos observados no Dart 3.10:
 *   escopos:  "Locals" e "Globals"
 *   quadros:  "usa", "Conta.depositar", "main.<anonymous closure>"; os do SDK vêm como deemphasize
 *   valores:  nenhum traz type. "List (2 items)", "Map (2 items)", "Set (2 items)", "Uint8List (1 item)"
 *   Map:      um filho por entrada, '"nome" -> "Ana"', com os filhos "key" e "value"
 *   objeto:   "Conta (Instance of 'Conta')" ou "Conta (o que o toString devolve)"; os campos e os getters
 *             vêm juntos, com hashCode e runtimeType
 *   enum:     "Cor (Cor.azul)"
 *   global:   "<not initialized>" até alguém usar
 */

const COUNTED = /^([\w$]+)(?:<.*>)? \((\d+) items?\)$/;
const TYPED = new RegExp(`^(${IDENT})(?:<.*?>)?(?: \\((.*)\\))?$`, 'su');
/** Todo objeto do Dart tem. */
const EVERY = new Set(['hashCode', 'runtimeType']);
const SIMPLE = /^(?:-?\d|"|true$|false$|null$|NaN$|-?Infinity$)/;

const plain = (v: DapVariable, shape: VariableShape): Translated => ({ ...v, variablesReference: 0, shape });
const text = (v: DapVariable, value = v.value) => plain({ ...v, value }, { kind: 'scalar', value });

const list = (v: DapVariable, length: number, collection: 'list' | 'set'): Translated =>
  length === 0 ? { ...plain(v, { kind: 'empty-list', ...(collection === 'set' ? { collection } : {}) }), value: '[]' } : { ...v, shape: { kind: 'sequence', length, collection } };

/** Campos do objeto, sem os que toda classe tem e sem os getters: "saldo" repetiria o "_saldo". */
async function fieldsOf(v: DapVariable, ask: Ask): Promise<DapVariable[]> {
  const getters = new Set(ask.lines.flatMap((l) => [...l.matchAll(new RegExp(`\\bget\\s+(${IDENT})`, 'gu'))].map((m) => m[1])));
  return (await ask.raw(v)).filter((c) => !EVERY.has(c.name) && !getters.has(c.name));
}

async function readObject(v: DapVariable, type: string, shown: string | undefined, ask: Ask): Promise<Translated> {
  if (shown?.startsWith(`${type}.`)) return text(v, shown);
  if (type === 'Type') return plain(v, { kind: 'scalar', value: shown ?? v.value, callable: true });
  if (type === 'Closure') return plain(v, { kind: 'scalar', value: 'function', callable: true });
  if (type === 'Record') {
    const fields = await fieldsOf(v, ask);
    const parts = await Promise.all(fields.map(async (f) => (/^\$\d+$/.test(f.name) ? '' : `${f.name}: `) + (await ask.text(f))));
    return text(v, `(${parts.join(', ')})`);
  }
  if (/^(?:ListQueue|DoubleLinkedQueue|Queue)$/.test(type)) {
    const items = await ask.evaluate(`${v.evaluateName ?? v.name}.toList()`);
    const length = Number(COUNTED.exec(items?.value ?? '')?.[2] ?? NaN);
    if (items && length === 0) return plain({ ...v, value: '[]' }, { kind: 'empty-list', collection: 'queue' });
    if (items && length > 0) return { ...items, name: v.name, evaluateName: `${v.evaluateName ?? v.name}.toList()`, shape: { kind: 'sequence', length, collection: 'list', role: { role: 'queue', topFirst: false } } };
  }
  const name = type.replace(/^_+(?=.*(?:Exception|Error)$)/, '');
  if (/(?:Exception|Error)$/.test(name)) {
    const message = (await fieldsOf(v, ask)).find((f) => f.name === 'message' && SIMPLE.test(f.value) && f.value !== 'null')?.value.replace(/^"(.*)"$/s, '$1');
    return { ...v, value: name, shape: { kind: 'object', type: name }, error: { type: name, message: message ?? shown?.replace(/^\w+:\s*/, '') } };
  }
  return { ...v, value: type, shape: { kind: 'object', type }, ...(shown !== undefined && !shown.startsWith('Instance of') ? { text: shown } : {}) };
}

const reader: Reader = {
  read(v, ask) {
    if (/^<(?:not initialized|optimized out|collected|expired)>$/.test(v.value)) return undefined;
    v = { ...v, evaluateName: v.evaluateName ?? v.name };
    const n = asInteger(v.value);
    if (n !== undefined) return plain(v, { kind: 'integer', value: n });
    if (SIMPLE.test(v.value)) return text(v);
    const [, kind, count] = COUNTED.exec(v.value) ?? [];
    if (kind && /Map$/.test(kind)) return { ...v, shape: { kind: 'map', length: Number(count) } };
    if (kind) return list(v, Number(count), /Set$/.test(kind) ? 'set' : 'list');
    const [, type, shown] = TYPED.exec(v.value) ?? [];
    return type ? readObject(v, type, shown, ask) : text(v);
  },

  async children(v, page: Page | undefined, ask) {
    if (v.shape.kind === 'sequence') return ask.raw(v, page ? { filter: 'indexed', ...page } : {});
    if (v.shape.kind !== 'map') return fieldsOf(v, ask);
    return Promise.all(
      cut(await ask.raw(v), page).map(async (entry) => {
        const [, key, value] = /^("(?:[^"\\]|\\.)*"|.*?) -> (.*)$/s.exec(entry.value) ?? [];
        if (key !== undefined && SIMPLE.test(value)) return { ...entry, name: key, value, variablesReference: 0 };
        const inside = await ask.raw(entry);
        const held = inside.find((c) => c.name === 'value');
        return { ...(held ?? entry), name: key ?? inside.find((c) => c.name === 'key')?.value ?? entry.name };
      }),
    );
  },
};

/** "Conta.depositar" é método; em "usa.ajuda", uma função dentro da outra, usa não é uma classe. */
function frameName(name: string): string {
  if (/<anonymous closure>$/.test(name)) return '<lambda>';
  return name.replace(/^(?:[\p{Ll}][\p{L}\p{N}_$]*\.)+(?=[\p{L}_$])/u, '');
}

/** Pilha ou fila, pelo uso: removeLast() tira do fim; removeAt(0) e removeFirst(), do começo. */
export function dartRole(source: string, name: string): CollectionRole | undefined {
  const calls = methodsCalledOn(source, name);
  const has = (method: string, args?: string) => calls.some((c) => c.method === method && (args === undefined || c.args === args));
  const [first, last] = [has('removeFirst') || has('removeAt', '0'), has('removeLast')];
  if (first && last) return { role: 'deque', topFirst: false };
  if (first && (has('add') || has('addLast'))) return { role: 'queue', topFirst: false };
  return last && (has('add') || has('addLast')) ? { role: 'stack', topFirst: false } : undefined;
}

export const dartAdapter = translatedAdapter(
  {
    id: 'dart',
    label: 'Dart',
    debugTypes: ['dart'],
    extensions: ['.dart'],
    localScopes: (scopes) => scopes.filter((s) => /^locals$/i.test(s.name)),
    outerScopes: (scopes) => scopes.filter((s) => /^globals$/i.test(s.name)),
    frames: (frames: DapStackFrame[]) => frames.map((f) => ({ ...f, name: frameName(f.name) })),
    identityExpr: (a, b) => `identical(${a}, ${b})`,
    collectionRole: dartRole,
    repeatsStops: true,
  },
  reader,
);
