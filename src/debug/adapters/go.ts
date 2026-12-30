import type { DapStackFrame, DapVariable } from '../dap';
import { asInteger, asLibrary, numericIndex, type CollectionRole, type LanguageAdapter, type VariableShape } from './adapter';
import { literal, NAME_START } from '../../model/names';
import { goGlobals } from '../../model/outer';

/*
 * Go pelo Delve (extensão golang.go, sessão "go"). Formatos observados no dlv dap
 * real (Delve com Go 1.27), com supportsVariableType ligado, como o VS Code faz:
 *   escopos:   só "Locals", com os parâmetros junto; o resultado sem nome vem como "~r0"
 *   array:     value "[5]int [1,2,4,5,8]", type "[5]int", indexedVariables 5, filhos "[0]"...
 *   slice:     value "[]string len: 1, cap: 2, [\"azul\"]", type "[]string"
 *   map:       value "map[string]int [\"sol\": 2, ]"; filhos "len()" e um por chave,
 *              com o nome da chave ("\"sol\"")
 *   struct:    value "main.Aluno {nome: \"Ana\", nota: 9.5}", com os campos como filhos
 *   ponteiro:  value "*main.No {valor: 1, ...}"; um único filho sem nome é o struct
 *              apontado; nil é "*main.No nil", sem filhos. O valor não traz endereço,
 *              então "a == b" responde se dois ponteiros são o mesmo.
 *   rune:      é int32: value "120"; sem sinal: "97 = 0x61"
 *   interface: value "main.Forma(main.Quadrado) {lado: 2}", type "main.Forma(main.Quadrado)"; o valor de
 *              verdade é o único filho, "data"; vazia é "error nil"
 *   com nome:  type "main.Dia" e value "Segunda (1)", "main.Notas len: 2, cap: 2, [7,8]" ou "main.Estoque [...]":
 *              só o texto diz o que o tipo é
 *   canal:     value "chan int 1/2", com qcount, dataqsiz, buf, recvx e closed como filhos
 *   função:    type "func(int) int" ou "main.Operacao"; value "main.soma", "main.(*Pilha).Sai-fm" (método),
 *              "main.main.func1" (função sem nome) ou "nil"
 *   pilha:     "runtime.curg.stack" responde "runtime.stack {lo: 34994053152768, hi: 34994053160960}"
 */

const INTEGER = /^(?:u?int(?:8|16|32|64)?|uintptr|byte|rune)$/;
const SCALAR = /^(?:string|bool|float32|float64|complex64|complex128)$/;
const SLICE = /^\[\]/;
const ARRAY = /^\[(\d+)\]/;
const MAP = /^map\[/;
const LENGTH = /\blen: (\d+)/;
/** Os colchetes no fim são o tipo de dentro: main.Pilha[int]. */
const POINTER = /^\*(?:[\w/.-]+\.)?([\p{L}_][\p{L}\p{N}_]*)(?:\[.*\])?$/su;
const STRUCT = /^(?:[\w/.-]+\.)?([\p{L}_][\p{L}\p{N}_]*)(?:\[.*\])?$/su;
/** A interface em que um valor mora, até o parêntese do tipo dele: "error(", "interface {}(", "main.Forma(". */
const FACE = /^(?:any|error|interface \{.*?\}|[\w/.-]+\.[\p{L}_][\p{L}\p{N}_]*(?:\[[^\]]*\])?)\(/su;
/** O texto de um número, de um texto ou de um booleano, em qualquer tipo com nome (type Celsius float64). */
const LITERAL = /^(?:"[\s\S]*"|true|false|-?\d[\d.]*(?:e[+-]?\d+)?|[+-]?Inf|NaN|\(.*i\))$/;
/** A constante com o número dela: "Segunda (1)", "Ler|Gravar (3)". */
const CONSTANT = /^[\p{L}_][\p{L}\p{N}_|]* \(-?\d+\)$/u;

/** Uma função, pelo caminho dela no programa. O que se lê é o último nome. */
const FUNCTION = /^[\p{L}\p{N}_/.-]+\.(?:\(\*?[^()]+\)\.)?([\p{L}_][\p{L}\p{N}_]*)(?:-fm)?$/u;
/** A função sem nome leva o da função em que foi escrita: "main.main.func1", "main.glob..func1". */
const UNNAMED = /\..*\.func\d+(?:\.\d+)*$/;

/** O que o Delve não conseguiu ler: "(unreadable could not find loclist entry at 0x6e0c for address 0x7ff7...)". */
const UNREADABLE = '(unreadable)';
const UNREAD = /^\(unreadable /;
/** Struct sem nome: o texto dele são os campos. */
const NAMELESS = /^struct \{/;

/** Uma variável do Delve com o valor que mora na interface no lugar dela. */
interface Settled extends DapVariable {
  /** A interface é a error: o que interessa é a mensagem. */
  error?: true;
}

/** O tipo e o texto do valor que mora numa interface: "error(main.MeuErro) "ruim"". */
function inFace(text: string): { type: string; text: string } | undefined {
  const start = FACE.exec(text)?.[0].length;
  if (start === undefined) return undefined;
  let end = start;
  for (let open = 1; end < text.length && open > 0; end++) open += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0;
  if (text[end] !== ' ') return undefined;
  const type = text.slice(start, end - 1);
  const value = text.slice(end + 1);
  // O struct e o ponteiro para ele vêm sem o nome do tipo.
  return { type, text: value.startsWith('{') ? `${type} ${value}` : value.startsWith('*{') ? `${type} ${value.slice(1)}` : value };
}

function settled(v: DapVariable): Settled {
  const inside = inFace(v.value);
  if (!inside) return v;
  const { type, text } = inside;
  const opens = text.startsWith(`${type} {`);
  return {
    ...v,
    // A lista que mora num any fica como texto: abrir os itens dela pediria mais uma ida ao debugger.
    type: text.startsWith('[') ? 'any' : type,
    value: text,
    ...(v.value.startsWith('error(') ? { error: true as const } : {}),
    ...(opens ? {} : { variablesReference: 0 }),
    ...(v.evaluateName ? { evaluateName: `${v.evaluateName}.(data)` } : {}),
  };
}

/** O valor, sem o nome do tipo que o Delve escreve na frente: "len: 2, cap: 2, [7,8]", "nil". */
const afterType = (v: DapVariable): string | undefined => (v.type && v.value.startsWith(`${v.type} `) ? v.value.slice(v.type.length + 1) : undefined);
const isChannel = (v: DapVariable): boolean => /^\d+\/\d+$/.test(afterType(v) ?? '');

/** Os erros da biblioteca que quem começa encontra. O do programa tem um Error() que só ele sabe. */
const KNOWN_ERROR = /^\*(?:errors\.errorString|fmt\.wrapErrors?|strconv\.NumError|io\/fs\.PathError|encoding\/json\.SyntaxError)$/;

/** O erro com a mensagem que o fmt.Println(err) mostra. O que o Delve não entrega vira "…". */
function errorText(v: Settled): string | undefined {
  if (!v.error || !KNOWN_ERROR.test(v.type ?? '')) return undefined;
  const field = (name: string) => new RegExp(`[{ ]${name}: "((?:[^"\\\\]|\\\\.)*)"`).exec(v.value)?.[1].replace(/\\(["\\])/g, '$1');
  const [op, path, call, number] = ['Op', 'Path', 'Func', 'Num'].map(field);
  const said = call !== undefined && number !== undefined ? `strconv.${call}: parsing "${number}": ${field('s') ?? '…'}` : op !== undefined && path !== undefined ? `${op} ${path}: …` : (field('msg') ?? field('s'));
  return `error: ${said ?? '…'}`;
}

/** A hora local. O programa só carrega o fuso quando precisa dele, e até lá o Delve a escreve em UTC, com o nome do fuso vazio. */
function localTime(utc: string): string {
  const at = new Date(utc);
  const minutes = -at.getTimezoneOffset();
  if (!minutes) return utc;
  const two = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  return `${new Date(at.getTime() + minutes * 60_000).toISOString().slice(0, 19)}${minutes < 0 ? '-' : '+'}${two(minutes / 60)}:${two(minutes % 60)}`;
}

/** time.Time(2026-01-02T00:00:00Z, +504101){wall: 0, ...}: a data e a hora, sem o relógio de dentro. */
function timeText(v: DapVariable): string | undefined {
  const text = v.type === 'time.Time' ? /^time\.Time\(([^,)]+)/.exec(v.value)?.[1] : undefined;
  return text?.endsWith('Z') && v.value.includes('loc: *time.Location {name: "",') ? localTime(text) : text;
}

/** O nome da função guardada na variável; a que não tem nome fica com o tipo, "func(int) int". */
function functionText(v: DapVariable): string | undefined {
  const type = v.type ?? '';
  const name = type.startsWith('func(') || STRUCT.test(type) ? FUNCTION.exec(v.value)?.[1] : undefined;
  return name && UNNAMED.test(v.value) ? (type.startsWith('func(') ? type : 'func') : name;
}

/** Os itens de "[1,2]", "["a","b, c"]" e "[main.No {v: 1, p: nil}]". */
function itemsIn(text: string): string[] {
  const items: string[] = [];
  let [depth, quoted, from] = [0, false, text.indexOf('[') + 1];
  const end = text.lastIndexOf(']');
  for (let i = from; i < end; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if ('[{('.includes(c)) depth++;
    else if (']})'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      items.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return from < end ? [...items, text.slice(from, end)] : items;
}

/** O que espera no canal, na ordem em que vai sair. O buf é uma roda, e o próximo está em recvx. */
function channelText(v: DapVariable, kids: DapVariable[]): string {
  const kid = (name: string) => kids.find((k) => k.name === name)?.value ?? '';
  const [count, size, next] = ['qcount', 'dataqsiz', 'recvx'].map((name) => parseInt(kid(name), 10) || 0);
  const buf = itemsIn(kid('buf').replace(/^\*\[\d+\]/, ''));
  if (size > 0 && buf.length !== size) return afterType(v) ?? v.value;
  const waiting = Array.from({ length: count }, (_, i) => goValue(buf[(next + i) % size].trim()));
  return `[${waiting.join(', ')}]${/^[1-9]/.test(kid('closed')) ? ' closed' : ''}`;
}

/** Uma duração em nanossegundos, como o Go a escreve: 1.5s, 1h30m0s. */
function durationText(ns: bigint): string {
  const n = ns < 0n ? -ns : ns;
  const by = (value: bigint, unit: bigint) => {
    const rest = (value % unit).toString().padStart(unit.toString().length - 1, '0').replace(/0+$/, '');
    return `${value / unit}${rest && `.${rest}`}`;
  };
  const second = 1_000_000_000n;
  const minutes = n / (60n * second);
  const text = n === 0n ? '0s' : n < 1000n ? `${n}ns` : n < 1_000_000n ? `${by(n, 1000n)}µs` : n < second ? `${by(n, 1_000_000n)}ms` : `${minutes >= 60n ? `${minutes / 60n}h` : ''}${minutes > 0n ? `${minutes % 60n}m` : ''}${by(n % (60n * second), second)}s`;
  return ns < 0n ? `-${text}` : text;
}

/**
 * Pilha ou fila, pelo código: em Go as duas são um slice, e quem diz é o corte.
 * x = x[:len(x)-1] tira do fim; x = x[1:] tira do começo.
 */
export function goRole(source: string, name: string): CollectionRole | undefined {
  // Por um ponteiro, a lista é (*fila) e quem a guarda é *fila: *fila = (*fila)[1:].
  const [list, holder] = [literal(name), literal(name.replace(/^\((.*)\)$/, '$1'))];
  if (new RegExp(`${NAME_START}${holder}\\s*=\\s*${list}\\[\\s*1\\s*:\\s*\\]`, 'u').test(source)) return { role: 'queue', topFirst: false };
  if (new RegExp(`${NAME_START}${holder}\\s*=\\s*${list}\\[\\s*:\\s*len\\(${holder}\\)\\s*-\\s*1\\s*\\]`, 'u').test(source)) return { role: 'stack', topFirst: false };
  return undefined;
}

/** "interface {}(int) 1", "97 = 0x61" e "[]int len: 2, cap: 2, [1,2]" como o aluno escreveria. */
export function goValue(value: string): string {
  return (inFace(value)?.text ?? value)
    .replace(/^(?:any|error|interface \{.*?\}|[\w/.-]+\.[\p{L}_][\p{L}\p{N}_]*) nil$/su, 'nil')
    .replace(/^(\d+|.* \(\d+\)) = 0x[0-9a-f]+$/, '$1')
    .replace(/^(?:\[\].*?|[\w/.-]+\.[\p{L}_][\p{L}\p{N}_]*) len: \d+, cap: \d+, (\[.*\])$/su, '$1')
    .replace(/^\[(.*), \]$/s, '{$1}');
}

/** Toda goroutine começa no runtime, e o caminho dele diz onde está a biblioteca do Go. O pacote main é sempre do aluno. */
function frames(all: DapStackFrame[]): DapStackFrame[] {
  const runtime = all.find((f) => f.name.startsWith('runtime.'))?.source?.path;
  const std = /^(.*[\\/])runtime[\\/][^\\/]+$/.exec(runtime ?? '')?.[1];
  const library = (file: string) => (std !== undefined && file.startsWith(std)) || /[\\/]pkg[\\/]mod[\\/]/.test(file);
  return all.map((f) => (!f.name.startsWith('main.') && library(f.source?.path ?? '') ? asLibrary(f) : f));
}

export const goAdapter: LanguageAdapter = {
  id: 'go',
  label: 'Go',
  debugTypes: ['go'],
  extensions: ['.go'],
  frames,

  localScopes(scopes) {
    const locals = scopes.filter((s) => /^(locals?|arguments)$/i.test(s.name));
    return locals.length > 0 ? locals : scopes.filter((s) => !s.expensive && !/global|register/i.test(s.name));
  },
  // Variáveis de pacote: o escopo Globals quando o dlv mostra, senão evaluate.
  outerScopes: (scopes) => scopes.filter((s) => /^globals\b/i.test(s.name)),
  outerNames: goGlobals,

  // "~r0" é o resultado sem nome, que o programa não alcança.
  normalize: (vars) => vars.filter((v) => !v.name.startsWith('~')).map((v) => (UNREAD.test(v.value) ? { ...v, value: UNREADABLE, variablesReference: 0 } : settled(v))),
  // O código da biblioteca vem otimizado, e quem entra nele com o F11 acha variáveis sem valor.
  unavailable: UNREADABLE,

  shape(variable): VariableShape {
    const v = settled(variable);
    const type = v.type ?? '';
    const value = goValue(v.value);
    if (type === 'any') return { kind: 'scalar', value };
    const own = afterType(v);
    if (SLICE.test(type) || /^len: \d/.test(own ?? '')) {
      const length = Number(LENGTH.exec(v.value)?.[1] ?? 0);
      if (length === 0 || v.variablesReference <= 0) return { kind: 'empty-list' };
      return { kind: 'sequence', length, collection: 'list' };
    }
    const array = ARRAY.exec(type);
    if (array) return v.variablesReference > 0 ? { kind: 'sequence', length: Number(array[1]), collection: 'array' } : { kind: 'skip' };
    if (MAP.test(type)) return { kind: 'map', length: v.indexedVariables ?? 0 };
    if (own === 'nil' || v.value === 'nil') return { kind: 'null' };
    const called = functionText(v);
    if (called !== undefined) return { kind: 'scalar', value: called, callable: true };
    if (own !== undefined && NAMELESS.test(type)) return { kind: 'scalar', value: own };
    if (own?.startsWith('[')) return v.namedVariables || own === '[]' ? { kind: 'map', length: v.indexedVariables ?? 0 } : { kind: 'sequence', length: v.indexedVariables ?? itemsIn(own).length, collection: 'array' };
    if (isChannel(v)) return { kind: 'object', type: 'chan' };
    if (type === 'time.Duration' && /^-?\d+$/.test(value)) return { kind: 'scalar', value: durationText(BigInt(value)) };
    if (INTEGER.test(type) || (STRUCT.test(type) && LITERAL.test(value))) {
      const n = asInteger(value);
      return n !== undefined && type !== 'float64' && type !== 'float32' ? { kind: 'integer', value: n } : { kind: 'scalar', value };
    }
    if (SCALAR.test(type) || CONSTANT.test(value) || goAdapter.pointerTo?.(v) !== undefined) return { kind: 'scalar', value };
    const pointer = POINTER.exec(type);
    if (pointer) {
      if (v.variablesReference <= 0) return { kind: 'null' };
      return { kind: 'object', type: pointer[1] };
    }
    const struct = STRUCT.exec(type);
    if (struct && v.variablesReference > 0) {
      // Struct é valor, sem identidade própria: o que o distingue é o lugar onde mora.
      return { kind: 'object', type: struct[1], ...(v.evaluateName ? { id: `=${v.evaluateName}`, address: `&${v.evaluateName}` } : {}) };
    }
    return { kind: 'skip' };
  },

  // O objeto está dentro do ponteiro, e o que mora numa interface, dentro dela.
  pointee: (fields) => (fields.length === 1 && (fields[0].name === '' || /\.\(data\)$/.test(fields[0].evaluateName ?? '')) ? fields[0] : undefined),
  pointerTo(variable) {
    const v = settled(variable);
    const to = /^\*(.+)$/s.exec(v.type ?? '')?.[1];
    if (to === undefined || !v.value.startsWith('*') || v.value.endsWith(' nil')) return undefined;
    // Só o struct tem chaves, e a data as tem depois da hora: *main.No {valor: 1}, *time.Time(2026-01-02T00:00:00Z){wall: 0}.
    const there = v.value.slice(1);
    return /^ ?(?:\([^()]*\))?\{/.test(there.startsWith(to) ? there.slice(to.length) : there) ? undefined : to;
  },
  addressExpr: (pointer) => `uintptr(${pointer})`,
  // Sem o "&*" em volta, o Delve diz que *main.No e *struct main.No são tipos diferentes e não os compara.
  pointerAt: (type, address) => `(&*(${type})(${address}))`,
  movingStack: {
    ask: 'runtime.curg.stack',
    read(answer) {
      const [, lo, hi] = /\blo: (\d+).*\bhi: (\d+)/.exec(answer) ?? [];
      return lo && hi ? { lo, hi } : undefined;
    },
  },
  itemType: (v) => /^\[\d*\](.+)$/s.exec(v.type ?? '')?.[1],
  async libraryText(variable, children) {
    const v = settled(variable);
    const type = POINTER.exec(v.type ?? '')?.[1] ?? STRUCT.exec(v.type ?? '')?.[1] ?? '';
    return errorText(v) ?? timeText(v) ?? (isChannel(v) ? channelText(v, await children()) : v.error ? `error: ${type}` : `${type} {…}`);
  },
  fieldText(variable) {
    const v = settled(variable);
    return errorText(v) ?? timeText(v) ?? (isChannel(v) ? afterType(v) : undefined);
  },
  isNull: (v) => / nil$/.test(v.value) || v.value === 'nil',
  identityExpr: (a, b) => `${a} == ${b}`,
  // "a == b" compara o conteúdo de um array; dois slices são o mesmo quando começam no mesmo lugar.
  sameArrayExpr: (a, b) => `&${a}[0] == &${b}[0]`,
  mapEntry: (child) => (child.name === 'len()' || /^\[(?:key|val) \d+\]$/.test(child.name) ? undefined : { key: child.name, value: goValue(child.value) }),
  elementIndex: numericIndex,
  formatElement: (v) => errorText(settled(v)) ?? timeText(v) ?? (NAMELESS.test(v.type ?? '') ? (afterType(v) ?? v.value) : goValue(v.value)),
  collectionRole: goRole,
};
