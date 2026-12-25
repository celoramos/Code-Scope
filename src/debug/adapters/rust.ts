import type { DapStackFrame, DapVariable } from '../dap';
import { asInteger, methodsCalledOn, type CollectionRole, type VariableShape } from './adapter';
import { translatedAdapter, type Ask, type Reader, type Translated } from './translated';

/*
 * Rust pelo CodeLLDB (extensão vadimcn.vscode-lldb, sessão "lldb"), com o rustc instalado: é de onde ele
 * tira os leitores de Vec, HashMap e String. Formatos observados no CodeLLDB 1.12 com o Rust 1.9x:
 *   escopos:     "Local", "Static" (junto com centenas de tabelas internas), "Global" e "Registers"
 *   quadros:     "notas::usa", "<notas::Conta>::depositar", "notas::usa::{closure#0}"
 *   coleção:     value "size=3", filhos "[0]", "[1]"... e "[raw]", que é o miolo dela
 *   HashMap:     cada filho é uma tupla '("Ana", 20)', com os filhos "0" (a chave) e "1" (o valor)
 *   referência:  o tipo termina em " *", e os filhos já são os do que ela aponta
 *   Option:      "None" ou "Some(2)", com o conteúdo no filho "0"; enum do aluno: "Circulo(1.5)"
 *   Rc e outros: o conteúdo no filho "value"
 *   sem valor:   "<variable not available>", no Windows com o MSVC: ele lista todas as da função, e as que
 *                já existem perdem o valor em algumas linhas
 *   struct:      value "{valor:5, dir:None}", um filho por campo
 * O endereço (memoryReference) é a identidade, junto com o tipo: o primeiro campo de um struct mora no
 * mesmo endereço que ele.
 */

const LIBRARY = /^(?:&(?:mut )?)?(?:core|alloc|std|hashbrown)::/;
const SIZE = /^size=(\d+)$/;
/** O Rust 1.101 passou a dar o nome dele a usize e isize; até o 1.100, eles vinham como "unsigned long long" e "long long". */
const INTEGER = /^(?:(?:unsigned |signed )?(?:int|short|long|long long|char|__int128)|[iu](?:8|16|32|64|128|size))$/;

/** Sem os " *" e "&" de quem é referência: para o aluno, no = &arv é o mesmo arv. */
const pointed = (type: string) => type.replace(/\s*\(\*\)(?=\[)/, '').replace(/(?:\s*[*&]|\s+const)+$/, '');

/** "alloc::vec::Vec<int, ...>" vira "Vec"; "notas::Conta" vira "Conta". */
export const shortType = (type: string) => pointed(type).replace(/<.*$/s, '').split('::').pop() ?? type;

const plain = (v: DapVariable, shape: VariableShape): Translated => ({ ...v, variablesReference: 0, shape });
const text = (v: DapVariable, value = v.value) => plain({ ...v, value }, { kind: 'scalar', value });
/** "Ret{l:1, a:2}" como se escreve: "Ret {l: 1, a: 2}". O que está entre aspas fica como veio. */
const spaced = (value: string) => value.replace(/"(?:[^"\\]|\\.)*"|([\p{L}\p{N}_])\{|(?<=[{,]\s*)([\p{L}\p{N}_]+):(?=\S)/gu, (whole, name?: string, field?: string) => (name ? `${name} {` : field ? `${field}: ` : whole));

const child = async (v: DapVariable, name: string, ask: Ask) => (await ask.raw(v)).find((c) => c.name === name);

function sequence(v: DapVariable, length: number, shape: Omit<Extract<VariableShape, { kind: 'sequence' }>, 'kind' | 'length'>): Translated {
  const role = shape.role?.role;
  const collection = shape.collection === 'set' ? 'set' : role === 'queue' || role === 'stack' ? role : undefined;
  if (length === 0) return plain({ ...v, value: '[]' }, { kind: 'empty-list', ...(collection ? { collection } : {}) });
  return { ...v, shape: { kind: 'sequence', length, ...shape } };
}

const read = async (v: DapVariable, ask: Ask): Promise<Translated | undefined> => {
  const type = pointed(v.type ?? '');
  const short = shortType(type);
  // O for guarda o iterador dele numa variável que o aluno não escreveu.
  if (v.name === 'iter' && LIBRARY.test(type)) return undefined;
  if (v.name.includes('::')) {
    if (/[<{]/.test(v.name) || LIBRARY.test(v.name)) return undefined;
    v = { ...v, name: v.name.split('::').pop() as string };
  }
  if (INTEGER.test(type)) {
    const n = asInteger(v.value);
    return n === undefined ? text(v) : plain(v, { kind: 'integer', value: n });
  }
  // 2.0 vem como "2".
  if (type === 'float' || type === 'double') return text(v, /^-?\d+$/.test(v.value) ? `${v.value}.0` : v.value);
  if (type === 'char32_t') return text(v, /('.*')$/s.exec(v.value)?.[1] ?? v.value);
  if (/\{closure_env/.test(type)) return plain(v, { kind: 'scalar', value: 'function', callable: true });
  const fixed = /\[(\d+)\]$/.exec(type.replace(/^([^[]*)(\[\d+\])((?:\[\d+\])*)$/, '$1$3$2'));
  if (fixed) return sequence(v, Number(fixed[1]), { collection: 'array' });
  const size = SIZE.exec(v.value)?.[1];
  if (size !== undefined) {
    if (/Map$/.test(short)) return { ...v, shape: { kind: 'map', length: Number(size) } };
    return sequence(v, Number(size), { collection: /Set$/.test(short) ? 'set' : 'list' });
  }
  if (/^(?:&(?:mut )?str|bool|\(.*\))$/s.test(type) || short === 'String') return text(v, /^\(/.test(type) ? spaced(v.value) : v.value);
  if (LIBRARY.test(type)) {
    if (short === 'BinaryHeap') {
      const data = await child(v, 'data', ask);
      return data ? sequence({ ...data, name: v.name }, Number(SIZE.exec(data.value)?.[1] ?? 0), { collection: 'list', role: { role: 'heap', topFirst: false } }) : { ...v, shape: { kind: 'skip' } };
    }
    if (short === 'Option' || short === 'Result') {
      const variant = /^\w+/.exec(v.value)?.[0] ?? '';
      const inside = variant === 'None' ? undefined : await child(v, '0', ask);
      if (!inside) return text(v);
      const held = await read({ ...inside, name: v.name }, ask);
      // Some(Box) de um objeto é a seta para ele; Some(2) é um valor.
      return held?.shape.kind === 'object' ? held : text(v, `${variant}(${await ask.text(inside)})`);
    }
    // Rc, RefCell, Cell, Mutex: o que interessa ao aluno é o que está dentro.
    const held = await child(v, 'value', ask);
    return held ? read({ ...held, name: v.name }, ask) : { ...v, type: short, shape: { kind: 'skip' } };
  }
  if (!v.value.startsWith('{')) return text(v, spaced(v.value));
  if (v.variablesReference === 0 && type === '') return { ...v, shape: { kind: 'skip' } };
  return { ...v, value: short, shape: { kind: 'object', type: short, ...(v.memoryReference ? { id: `${v.memoryReference}:${short}` } : {}) } };
};

const reader: Reader = {
  read,

  async children(v, page, ask) {
    const inside = (kids: DapVariable[]) => kids.filter((c) => c.name !== '[raw]');
    if (v.shape.kind !== 'map') return inside(await ask.raw(v, page ? { filter: 'indexed', ...page } : {}));
    return Promise.all(
      inside(await ask.raw(v, page ? { filter: 'indexed', ...page } : {})).map(async (entry) => {
        const [key, value] = await Promise.all(['0', '1'].map((n) => child(entry, n, ask)));
        return { ...(value ?? entry), name: key ? await ask.text(key) : entry.name };
      }),
    );
  },
};

/** "<notas::Conta>::depositar" e "notas::Conta::nova" são métodos; "notas::usa" é uma função. */
export function rustFrame(name: string): string {
  if (/\{closure/.test(name)) return '<lambda>';
  // "<notas::Gato as notas::Bicho>::falar": quem fala é o Gato.
  const method = /^<(?:&(?:mut )?)?([\w:]+)(?:<.*>)?(?: as .*)?>::([\p{L}_][\p{L}\p{N}_]*)/su.exec(name);
  if (method) return `${shortType(method[1])}.${method[2]}`;
  const parts = name.replace(/::<.*>$/s, '').replace(/<[^<>]*>/g, '').split('::');
  const owner = parts.at(-2);
  return owner && /^\p{Lu}/u.test(owner) ? `${owner}.${parts.at(-1)}` : (parts.at(-1) ?? name);
}

/** O código da biblioteca do Rust, quando ele está instalado: o do aluno é o que chamou. */
const FROM_LIBRARY = /[\\/]rustc[\\/]|[\\/]\.(?:cargo|rustup)[\\/]/;

/** const LIMITE: i32 = 3; o CodeLLDB não mostra. */
export const rustConstants = (source: string): Map<string, string> =>
  new Map([...source.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?const\s+([\p{L}_][\p{L}\p{N}_]*)\s*:[^=;]+=\s*(\d[\d_]*(?:\.\d+)?)\s*;/gmu)].map((m) => [m[1], m[2].replaceAll('_', '')]));

/** Pilha ou fila, pelo uso. */
export function rustRole(source: string, name: string): CollectionRole | undefined {
  const calls = methodsCalledOn(source, name);
  const has = (method: string, args?: string) => calls.some((c) => c.method === method && (args === undefined || c.args === args));
  const [first, last] = [has('pop_front') || has('remove', '0'), has('pop_back') || has('pop')];
  if (first && last) return { role: 'deque', topFirst: false };
  if (first && (has('push_back') || has('push'))) return { role: 'queue', topFirst: false };
  return last && (has('push_back') || has('push')) ? { role: 'stack', topFirst: false } : undefined;
}

export const rustAdapter = translatedAdapter(
  {
    id: 'rust',
    label: 'Rust',
    // O mesmo debugger serve ao C e ao C++: o pickAdapter decide pela extensão do arquivo.
    debugTypes: ['lldb', 'cppdbg', 'cppvsdbg'],
    extensions: ['.rs'],
    localScopes: (scopes) => scopes.filter((s) => /^locals?$/i.test(s.name)),
    outerScopes: (scopes) => scopes.filter((s) => /^static$/i.test(s.name)),
    frames: (frames: DapStackFrame[]) => frames.filter((f) => !FROM_LIBRARY.test(f.source?.path ?? '')).map((f) => ({ ...f, name: rustFrame(f.name) })),
    computes: true,
    repeatsStops: true,
    unavailable: '<variable not available>',
    constants: rustConstants,
    collectionRole: rustRole,
  },
  reader,
);
