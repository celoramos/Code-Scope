import type { DapScope, DapStackFrame, DapVariable } from '../dap';
import { asInteger, asLibrary, bigIntegerText, IDENT, numericIndex, type LanguageAdapter, type MapEntry, type VariableShape } from './adapter';
import { staticFields } from '../../model/outer';

/*
 * C# pela extensão C# (ms-dotnettools.csharp, debugger vsdbg, tipo "coreclr").
 * Formatos observados no debugger real (teste de descoberta, .NET 8):
 *   escopo:    "Locals"
 *   nomes:     às vezes com o tipo junto ("i [int]", "pratos [Stack]")
 *   array:     value "{string[5]}", type "string[]"; filhos "[0]", "[1]"...
 *   coleções:  value "Count = 3", type "System.Collections.Generic.Stack<string>";
 *              filhos "[0]".. e um filho "Raw View" (traduzido para a língua do
 *              sistema, "Modo de Exibição Bruto"), reconhecido pelo evaluateName
 *              terminado em ", raw"
 *   Stack:     [0] é o topo
 *   Dictionary: filhos "{[sol, 1]}" (KeyValuePair)
 *   objeto:    value "{Exemplos.No}", sem identidade no valor, ou o texto do ToString dele, "{Ana: 8,5}"
 *   texto:     "\"sol\""; null: "null"
 *   variável declarada com a classe mãe, a interface ou object: type "Exemplos.Animal {Exemplos.Cachorro}"
 *   enum:      value "Verde", type "Exemplos.Cor"
 *   "$exception" e "Exemplos.Program.Soma returned" vêm no meio das locais
 */

const INTEGERS = new Set(['int', 'long', 'short', 'byte', 'sbyte', 'uint', 'ulong', 'ushort', 'nint', 'nuint']);
const SCALARS = new Set(['double', 'float', 'decimal', 'bool', 'char', 'string']);
const COLLECTION = /^System\.Collections\.Generic\.(List|Stack|Queue|LinkedList|HashSet|SortedSet)<.*>$/;
const DICTIONARY = /^System\.Collections\.Generic\.(Dictionary|SortedDictionary|SortedList)<.*>$/;

/** "i [int]" vira "i"; "numeros [int[]]" vira "numeros"; "[0] [string]" vira "[0]". */
export function cleanName(name: string): string {
  return name.replace(/^(\S.*?) \[.+\]$/, '$1');
}

/** Uma constante de enum, ou mais de uma num [Flags]: "Ler | Gravar". */
const CONSTANT = new RegExp(`^${IDENT}(?: \\| ${IDENT})*$`, 'u');
/** O que o .NET escreve no lugar de uma coleção dentro de outra: "System.Collections.Generic.List`1[System.Int32]". */
const INNER_NAME = /^(?:\w+\.)*(\w+)`\d+\[.*\]$/;

/** O tipo do que a variável guarda, e não o que o código declarou: Cachorro em "Exemplos.Animal {Exemplos.Cachorro}", int em "int?". */
const realType = (v: DapVariable): string => (/ \{(.+)\}$/s.exec(v.type ?? '')?.[1] ?? v.type ?? '').replace(/\?$/, '');

/** "Exemplos.No", "Exemplos.Lista<int>.No" e "Exemplos.Turma+Aluno" viram "No", "No" e "Aluno". */
function simpleType(type: string): string {
  let bare = type;
  while (/<[^<>]*>/.test(bare)) bare = bare.replace(/<[^<>]*>/g, '');
  return bare.split(/[.+]/).pop() ?? type;
}

/** A classe que o compilador cria para um gerador: "Exemplos.Program.<Pares>d__0". */
const COMPILER_MADE = /[.+]</;

/** O que vem antes do nome de uma classe: "Exemplos." em "Exemplos.Aluno". */
const homeOf = (type: string) => type.replace(/\+/g, '.').replace(/[^.]*$/, '');

/** Chave e valor de um par, "{[sol, 1]}". */
function pairOf(v: DapVariable): MapEntry | undefined {
  const m = /^\{\[(.*), (.*)\]\}$/s.exec(v.value);
  if (!m) return undefined;
  // O objeto sem ToString aparece com o nome inteiro da classe, e um texto também pode ter pontos ("www.site.com").
  const home = homeOf(/, ([^\s,<>]+)>$/.exec(realType(v))?.[1] ?? '');
  return { key: m[1], value: INNER_NAME.exec(m[2])?.[1] ?? (home && homeOf(m[2]) === home ? simpleType(m[2]) : m[2]) };
}

/**
 * Valor de uma classe do .NET como o programa escreveria na tela: a data, o Guid, o StringBuilder. undefined para o que
 * não tem texto e mostra só o próprio nome ("{System.Random}").
 */
function libraryValue(v: DapVariable, type: string): string | undefined {
  const error = errorOf(v);
  if (error) return error.message ? `${error.type}: ${error.message}` : error.type;
  const text = /^\{(.*)\}$/s.exec(v.value)?.[1];
  if (text === undefined || text.replace(/[<`].*$/s, '') === type.replace(/<.*$/s, '')) return undefined;
  const pair = pairOf(v);
  if (pair) return `[${pair.key}, ${pair.value}]`;
  return type === 'System.Text.StringBuilder' ? `"${text}"` : text;
}

/** O erro que a variável guarda. A mensagem vem no valor ('{"Bad."}' ou '{System.FormatException: Bad.\n at...}'), quase sempre. */
function errorOf(v: DapVariable): { type: string; message?: string } | undefined {
  const type = simpleType(realType(v));
  if (v.variablesReference <= 0 || v.value === 'null' || !/(?:Exception|Error)$/.test(type)) return undefined;
  const message = /^\{"(.*)"\}$/s.exec(v.value)?.[1] ?? /^\{[\p{L}\p{N}_.+]+(?:Exception|Error): (.*?)(?:\r?\n|\}$)/su.exec(v.value)?.[1];
  return { type, ...(message === undefined ? {} : { message }) };
}

function shape(v: DapVariable): VariableShape {
  const type = realType(v);
  // O null de um int? é um valor; o de uma classe é uma seta para lugar nenhum.
  if (v.value === 'null') return type === 'string' || v.type?.endsWith('?') ? { kind: 'scalar', value: v.value } : { kind: 'null' };
  // Array sem posição nenhuma não abre. Com três índices, o painel não tem como desenhar.
  if (/\[,*\]$/.test(type) && v.variablesReference <= 0) return { kind: 'sequence', length: 0, collection: 'array' };
  if (/\[,{2,}\]$/.test(type)) return { kind: 'skip' };
  const grid = /\[(\d+), (\d+)\]\}$/.exec(v.value);
  if (grid && type.endsWith('[,]')) {
    const rows = Number(grid[1]);
    return { kind: 'sequence', length: rows, collection: 'array', grid: { rows, cols: Number(grid[2]) } };
  }
  if (type.endsWith('[]')) {
    const n = /\[(\d+)\]\}$/.exec(v.value);
    return { kind: 'sequence', length: n ? Number(n[1]) : undefined, collection: 'array' };
  }
  const count = /^Count = (\d+)$/.exec(v.value);
  if (count && DICTIONARY.test(type)) return { kind: 'map', length: Number(count[1]) };
  const coll = COLLECTION.exec(type);
  if (count && coll) {
    const n = Number(count[1]);
    const role = coll[1] === 'Stack' ? { role: 'stack' as const, topFirst: true } : coll[1] === 'Queue' ? { role: 'queue' as const, topFirst: false } : undefined;
    const collection = coll[1].endsWith('Set') ? ('set' as const) : ('list' as const);
    // Pilha e fila vazias continuam pilha e fila: o aluno vê a torre nascer antes do primeiro Push.
    if (n === 0) return { kind: 'empty-list', ...(role ? { collection: role.role } : collection === 'set' ? { collection } : {}) };
    return { kind: 'sequence', length: n, collection, ...(role ? { role } : {}) };
  }
  if (INTEGERS.has(type)) {
    const n = asInteger(v.value);
    if (n !== undefined) return { kind: 'integer', value: n };
    const big = bigIntegerText(v.value);
    if (big !== undefined) return { kind: 'scalar', value: big };
  }
  // "97 'a'" é o 'a'.
  if (type === 'char') return { kind: 'scalar', value: /'.*'$/s.exec(v.value)?.[0] ?? v.value };
  if (SCALARS.has(type)) return { kind: 'scalar', value: v.value };
  if (COMPILER_MADE.test(type || v.value)) return { kind: 'skip' };
  if (type === '') return /^\{[\w.+<>, ]+\}$/.test(v.value) && v.variablesReference > 0 ? { kind: 'object', type: simpleType(v.value.slice(1, -1)) } : { kind: 'skip' };
  // Tupla e tipo anônimo não têm classe no código: valem o texto, (1, "um") e { Nome = "Ana" }.
  if (/^[(<]/.test(type)) return { kind: 'scalar', value: v.value.replace(/\{((?:[\p{L}\p{N}_]+[.+])+[^{}"]+)\}/gu, (_, name: string) => simpleType(name)) };
  if (v.variablesReference <= 0 && CONSTANT.test(v.value)) return { kind: 'scalar', value: v.value.split(' | ').map((name) => `${simpleType(type)}.${name}`).join(' | ') };
  // BigInteger, e o número que não tem nome no enum.
  if (/^-?\d+$/.test(v.value)) return { kind: 'scalar', value: v.value };
  if (type.startsWith('System.')) {
    const text = libraryValue(v, type);
    return text === undefined ? { kind: 'skip' } : { kind: 'scalar', value: text };
  }
  // O objeto sem campo nenhum não abre, e o que tem ToString mostra o texto dele.
  return /^\{.*\}$/s.test(v.value) || v.variablesReference > 0 ? { kind: 'object', type: simpleType(type) } : { kind: 'skip' };
}

/** O valor num texto curto, como o aluno escreveria. */
export function formatValue(v: DapVariable): string {
  const s = shape(v);
  switch (s.kind) {
    case 'scalar':
      return s.value;
    case 'object':
      return s.type;
    case 'sequence':
      return '[…]';
    case 'empty-list':
      return '[]';
    case 'map':
      return s.length === 0 ? '{}' : '{…}';
    case 'skip':
      return v.type?.startsWith('System.') ? simpleType(realType(v)) : v.value;
    default:
      return v.value;
  }
}

const waiting = (f: DapStackFrame | undefined) => f?.source?.path !== undefined && f.name.startsWith('[');

/**
 * "[External Code]", sem arquivo e com o nome traduzido, junta os quadros da biblioteca. Quem espera num await vem
 * depois de um "[Async Call Stack]", como "[Async] Exemplos.dll!Programa.Main()", e não está rodando agora: a função
 * de cima já tinha pausado, e voltou.
 */
const frames = (all: DapStackFrame[]): DapStackFrame[] =>
  all.map((f, k) => (waiting(f) || (!f.source?.path && waiting(all[k + 1])) ? { ...f, name: 'await', presentationHint: 'label' } : !f.source?.path ? asLibrary(f) : { ...f, name: frameName(f.name) }));

/** "Pilha<System.DateTime>.Empilha(System.DateTime x)" é o Empilha da Pilha: o tipo entre <> muda a cada chamada, e no código está <T>. */
function withoutTypeArguments(name: string): string {
  let out = '';
  for (let i = 0, depth = 0; i < name.length; i++) {
    const c = name[i];
    if (depth === 0 && c === '(') return out + name.slice(i);
    // Em "<Main>$" e "<>c", o < não vem depois de um nome.
    if (c === '<' && (depth > 0 || /[\p{L}\p{N}_]/u.test(name[i - 1] ?? ''))) depth++;
    if (depth === 0) out += c;
    else if (c === '>') depth--;
  }
  return out;
}

/**
 * Sem Main, o arquivo inteiro é "Topo.dll!Program.<Main>$(string[] args)"; a função dentro de outra é
 * "Programa.Main.__Soma|0_0(int a)" ou, se usa uma variável de fora, "Programa.Main.__Soma|1(int a)".
 */
function frameName(name: string): string {
  return /\.<Main>\$\(/.test(name) ? '<module>' : withoutTypeArguments(name).replace(/^.*\.(?:<\w+>)?g?__([\p{L}\p{N}_]+)\|\d+(?:_\d+)?/u, '$1');
}

/** Ler uma propriedade, somar com um operador do aluno: nada que o aluno chame de função. */
const ACCESSOR = /(?:\.(?:get|set|init)|\boperator\b.*)$/;
/** "Exemplos.Program.Main.AnonymousMethod__9_0" e "Exemplos.Program.<>c.<Main>b__0_0". */
const LAMBDA = /\.AnonymousMethod__\d|<[^<>]*>b__\d/;
/** "Exemplos.Program.Soma returned": o que uma função que acabou de rodar devolveu. */
const returnedBy = (v: DapVariable): string | undefined => /^(.+) returned$/s.exec(v.name)?.[1];

/** Fib(4) + Fib(3) dá dois "Fib returned", na ordem em que rodaram: vale o último, como nas outras linguagens. */
function lastReturned(vars: DapVariable[]): DapVariable[] {
  return vars.filter((v, k) => {
    const by = returnedBy(v);
    return by === undefined || !(ACCESSOR.test(by) || shape(v).kind === 'skip' || vars.slice(k + 1).some((w) => w.name === v.name));
  });
}

export const csharpAdapter: LanguageAdapter = {
  id: 'csharp',
  label: 'C#',
  debugTypes: ['coreclr', 'clr'],
  extensions: ['.cs'],
  frames,

  localScopes(scopes: DapScope[]) {
    const locals = scopes.filter((s) => /^locals?$/i.test(s.name));
    return locals.length > 0 ? locals : scopes.filter((s) => !s.expensive).slice(0, 1);
  },
  // Campos static que o método usa: o vsdbg não lista, o evaluate lê.
  outerNames: staticFields,

  normalize: (vars) =>
    lastReturned(
      vars
        // "Raw View" e "Non-Public members": o nome vem traduzido, a expressão não.
        .filter((v) => !/, (raw|hidden)$/.test(v.evaluateName ?? ''))
        .map((v) => ({ ...v, name: cleanName(v.name) }))
        // Main(string[] args) num programa rodado sem argumentos: nada que o aluno tenha criado. Nem "Variáveis de
        // tipo", com o T de cada <T>, que vem com o nome traduzido e sem tipo.
        .filter((v) => !(v.name === 'args' && v.value === '{string[0]}') && (v.value !== '' || v.type || v.evaluateName)),
    ),

  shape,
  elementIndex: numericIndex,
  formatElement: formatValue,
  isNull: (v) => v.value === 'null',
  // O vsdbg guarda o que uma função devolveu como "Programa.Soma returned" nas locais de quem chamou.
  returnValue(v) {
    const by = returnedBy(v);
    if (by === undefined) return undefined;
    // A coleção vai com o nome do tipo: o coletor abre e troca pelos itens.
    const opens = /^(?:sequence|map|empty-list)$/.test(shape(v).kind);
    const value = opens ? simpleType(realType(v)) : formatValue(v);
    // A lambda não tem nome no código.
    return LAMBDA.test(by) ? { value } : { function: simpleType(frameName(by).replace(/\(.*$/s, '')), value };
  },
  identityExpr: (a, b) => `object.ReferenceEquals(${a}, ${b})`,

  // O "e" de um catch. Se a mensagem não veio no valor, ela está na propriedade.
  caughtError(v) {
    const error = errorOf(v);
    return error && (error.message === undefined ? { ...error, messageField: 'Message' } : error);
  },
  thrownName: '$exception',
  saysUnread: true,

  mapEntry: pairOf,
};
