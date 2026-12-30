import type { DapScope, DapVariable } from '../dap';
import type { Session } from '../dapCollector';
import {
  asInteger,
  asLibrary,
  bigIntegerText,
  boxedField,
  entrySides,
  methodsCalledOn,
  numericIndex,
  splitEntry,
  type CollectionRole,
  type LanguageAdapter,
  type MapEntry,
  type VariableShape,
} from './adapter';
import { NAME_START } from '../../model/names';
import { staticFields } from '../../model/outer';

/*
 * Java Debugger (vscjava.vscode-java-debug). Formatos observados no adaptador
 * real (teste de integração, Java Pack com VS Code 1.143):
 *   escopo:    um único escopo chamado "Local"
 *   array:     value "int[5]@10", type "int[]", indexedVariables 5
 *   elemento:  name "0", value "5", evaluateName "numeros[0]"
 *   vazio:     "String[0]@9" com variablesReference 0, então não é expandido
 *   matriz:    "int[2][]@10", type "int[][]"; cada linha vem como "int[3]@13"
 *   lista:     "ArrayList@11 size=4", type "ArrayList", indexedVariables 4,
 *              filhos "0", "1"... com value "\"arroz\"" e type "String"
 *   char:      value "r", sem aspas, type "char"
 *   embrulho:  Integer, Double, Character... vêm como "Character@41" (lazy); aberto, vira 'Character@46 "["'
 *   entrada:   'HashMap$Node@44 "sol":"1"', com aspas em toda chave e null no lugar do objeto sem toString
 * Também aceitamos "[0]" e "(id=10)", formatos de versões antigas.
 */

const ARRAY_VALUE = /^[\p{L}\p{N}_.$]+\[(\d+)\](?:\[\])*/u;
const EMPTY_ARRAY = /^[\p{L}\p{N}_.$]+\[0\](?:\[\])*@\d+$/u;
const INTEGRAL_TYPES = new Set(['int', 'short', 'long', 'byte', 'Integer', 'Short', 'Long', 'Byte']);
const SCALAR_TYPES = new Set(['boolean', 'Boolean', 'char', 'Character', 'double', 'Double', 'float', 'Float', 'String']);
/** "Integer@41" numa variável; 'Integer@17 "0"' na resposta de um evaluate. */
const BOXED = /^(Character|Integer|Long|Short|Byte|Double|Float|Boolean)@\d+(?:\s+".*")?$/s;

/** Escolhe o escopo de variáveis locais; cai no primeiro barato se o nome for outro. */
export function pickLocalScope(scopes: DapScope[]): DapScope | undefined {
  return (
    scopes.find((s) => /^locals?$/i.test(s.name)) ??
    scopes.find((s) => /local/i.test(s.name)) ??
    scopes.find((s) => !s.expensive)
  );
}

/** Coleção vazia ("ArrayList@11 size=0"): o adaptador não dá filhos, então não há o que expandir. */
export function isEmptyList(v: DapVariable): boolean {
  return v.variablesReference <= 0 && /\bsize=0$/.test(v.value);
}

export function isArrayVariable(v: DapVariable): boolean {
  if (v.variablesReference <= 0) return false;
  return (v.type?.endsWith('[]') ?? false) || ARRAY_VALUE.test(v.value) || (v.indexedVariables ?? 0) > 0;
}

/** Coleção indexada que não é array nativo: ArrayList, LinkedList, Vector... */
export function isListVariable(v: DapVariable): boolean {
  return isArrayVariable(v) && !(v.type?.endsWith('[]') ?? false) && !ARRAY_VALUE.test(v.value);
}

/**
 * Classes do JDK que, para o aluno, são um valor: o BigInteger do fatorial de 30, o StringBuilder
 * que monta a frase. O debugger mostra "BigInteger@12"; o painel mostra o texto do toString.
 */
const VALUE_CLASSES = new Set(['BigInteger', 'BigDecimal', 'StringBuilder', 'StringBuffer', 'AtomicInteger', 'AtomicLong', 'AtomicBoolean', 'LocalDate', 'LocalDateTime', 'LocalTime', 'Duration', 'Instant', 'UUID']);
/** Dessas, as que são texto e têm aspas, como a String. */
const TEXT_CLASSES = new Set(['StringBuilder', 'StringBuffer']);

/** Nome da classe de valor ("BigInteger"), se a variável guarda uma. */
export function valueClass(v: DapVariable): string | undefined {
  if (v.variablesReference <= 0) return undefined;
  const type = simpleClassName(v.type ?? /^([\p{L}\p{N}_.$]+)@\d+/u.exec(v.value)?.[1] ?? '');
  return VALUE_CLASSES.has(type) ? type : undefined;
}

/** Texto de uma classe de valor: número e data sem aspas, texto (StringBuilder) com aspas, como uma String. */
function valueClassText(text: string, type: string): string {
  const raw = text.replace(/^"(.*)"$/s, '$1');
  return TEXT_CLASSES.has(type) ? `"${raw}"` : raw;
}

/** Valor de um elemento para exibir: char ganha aspas simples, como no código. */
export function formatElement(v: DapVariable): string {
  const entry = entryOf(v);
  if (entry) return entryText(entry);
  const object = objectShape(v);
  if (object) return object.type;
  const value = cleanValue(v.value);
  const valueType = v.type && VALUE_CLASSES.has(simpleClassName(v.type)) ? simpleClassName(v.type) : undefined;
  if (valueType && /^".*"$/s.test(value)) return valueClassText(value, valueType);
  // A casa vazia do char[] guarda o caractere de número 0, que não se vê.
  if (v.type === 'char' || v.type === 'Character') return `'${value === '\0' ? '\\0' : value}'`;
  if (v.type && /^(double|float|Double|Float)$/.test(v.type)) return formatDecimal(value);
  return value;
}

/**
 * O debugger formata double com a vírgula e as casas do sistema
 * ("150,000000"); o aluno escreve e imprime "150.0".
 */
export function formatDecimal(value: string): string {
  const m = /^(-?\d+)[.,](\d+)$/.exec(value);
  if (!m) return value;
  const decimals = m[2].replace(/0+$/, '');
  return `${m[1]}.${decimals || '0'}`;
}

/** "HashMap@26 size=1", "TreeMap@3 size=0": qualquer classe terminada em Map. */
const MAP_VALUE = /^([\p{L}\p{N}_.$]*Map)@(\d+)\s+size=(\d+)/u;

export function mapShape(v: DapVariable): VariableShape | undefined {
  const m = MAP_VALUE.exec(v.value);
  if (!m) return undefined;
  return { kind: 'map', length: Number(m[3]), id: `@${m[2]}` };
}

/** Objeto comum: "Referencias$Conta@12", sem "size=" (coleções) nem embrulho de primitivo. */
const OBJECT_VALUE = /^([\p{L}\p{N}_.$]+)@(\d+)$/u;

/** Classe e identidade de um objeto; undefined se não é objeto de classe. */
export function objectShape(v: DapVariable): { type: string; id: string } | undefined {
  if (v.variablesReference <= 0 || isBoxed(v) || v.type === 'String') return undefined;
  const m = OBJECT_VALUE.exec(v.value);
  if (!m) return undefined;
  return { type: className(v.type ?? m[1]), id: `@${m[2]}` };
}

/** HashSet, LinkedHashSet, TreeSet: "HashSet@13 size=2", com os itens numerados como numa lista. */
export function isSetType(v: DapVariable): boolean {
  return /Set$/.test(simpleClassName(v.type ?? /^([\p{L}\p{N}_.$]+)@/u.exec(v.value)?.[1] ?? ''));
}

/** "Referencias$Conta" e "java.util.Random" viram "Conta" e "Random". */
export function simpleClassName(type: string): string {
  return type.replace(/<.*$/, '').split(/[.$]/).pop() ?? type;
}

/** A classe sem nome (new Runnable() {...}) é a "Main$1", e não a "1". */
function className(type: string): string {
  const name = simpleClassName(type);
  return /^\d/.test(name) ? (type.split('.').pop() ?? type) : name;
}

/** "@26" de "int[3]@26" ou "ArrayList@11 size=2": mesmo número, mesmo objeto. */
export function arrayId(v: DapVariable): string | undefined {
  const m = /@(\d+)(?:\s|$)/.exec(v.value);
  return m ? `@${m[1]}` : undefined;
}

/**
 * Primitivo embrulhado em objeto (Character, Integer...). Dentro de coleções o
 * adaptador mostra só "Character@41"; o valor de verdade está no campo "value".
 */
export function isBoxed(v: DapVariable): boolean {
  return v.variablesReference > 0 && BOXED.test(v.value);
}

/**
 * Valor de um primitivo embrulhado depois de resolvido. O adaptador real devolve
 * algo como 'Character@46 "["' (variável lazy) ou só "[" (campo value).
 */
export function unboxedValue(value: string, boxType: string | undefined): string {
  const raw = /^\w+@\d+\s+"(.*)"$/s.exec(value)?.[1] ?? cleanValue(value);
  return boxType === 'Character' ? `'${raw.replace(/^'(.*)'$/, '$1')}'` : raw;
}

/**
 * Variável simples que não é índice: boolean, char, double, String.
 * String é objeto no Java (e tem variablesReference), mas para o aluno é um valor.
 */
export function scalarValue(v: DapVariable): string | undefined {
  if (v.type === undefined || !SCALAR_TYPES.has(v.type)) return undefined;
  if (v.variablesReference > 0 && v.type !== 'String') return undefined;
  return formatElement(v);
}

/** Tamanho do array pelo indexedVariables ou pelo "int[5]" do value. */
export function arrayLength(v: DapVariable): number | undefined {
  if (typeof v.indexedVariables === 'number') return v.indexedVariables;
  const m = ARRAY_VALUE.exec(v.value);
  return m ? Number(m[1]) : undefined;
}

/** "3" ou "[3]" vira 3; qualquer outro nome vira undefined. */
export const elementIndex = numericIndex;

/** Inteiro simples que pode servir de índice (i, j, min...). */
export function integralValue(v: DapVariable): number | undefined {
  if (v.variablesReference > 0) return undefined;
  if (v.type !== undefined && !INTEGRAL_TYPES.has(v.type)) return undefined;
  return asInteger(cleanValue(v.value));
}

/** Tira o "@10" (ou o antigo "(id=10)") que o Java põe em objetos; o resto fica como veio. */
export function cleanValue(value: string): string {
  return value.replace(/\s*\(id=\d+\)$/, '').replace(/@\d+$/, '');
}

/** Variável que a sessão já abriu: a chave e o valor de uma entrada de Map, como estão no código do aluno. */
interface Opened extends DapVariable {
  entry?: MapEntry;
}

const ENTRY_VALUE = /^[\p{L}\p{N}_.$]+@\d+\s+(.*)$/su;

/** 'HashMap$Node@44 "sol":"1"': os dois lados da entrada. */
const sidesOf = (v: DapVariable) => entrySides(ENTRY_VALUE.exec(v.value)?.[1] ?? '');

const entryOf = (v: Opened): MapEntry | undefined => v.entry ?? splitEntry(ENTRY_VALUE.exec(v.value)?.[1] ?? '');

/** A entrada como o println escreve: sol=1. A lista que ninguém abriu fica só com as reticências. */
function entryText({ key, value }: MapEntry): string {
  const bare = (text: string) => (/@\d+$/.test(text) ? '[…]' : text.replace(/^(["'])(.*)\1$/s, '$2'));
  return `${bare(key)}=${bare(value)}`;
}

/** Itens e campos de um valor que aparece dentro de uma entrada. */
const MAX_INSIDE = 4;

/**
 * Sessão que abre o que o java-debug resume demais. Integer, Double e Character vêm como objetos ("Integer@41"). Na entrada
 * de um Map, toda chave ganha aspas e o objeto sem toString vira null ('"1":null'). Quem lê esta sessão vê 7, 'a' e a
 * classe do objeto, como se o debugger os tivesse mandado assim. Cada pedido é feito uma vez só por parada.
 */
function opening(session: Session): Session {
  const answers = new Map<string, Promise<DapVariable[]>>();
  const ask = (args: { variablesReference: number }): Promise<DapVariable[]> => {
    const key = JSON.stringify(args);
    const answer = answers.get(key) ?? (async () => (await session.customRequest('variables', args))?.variables ?? [])();
    answers.set(key, answer);
    return answer;
  };
  /**
   * Os filhos já abertos, no máximo os primeiros; nenhum, se o debugger não responder. O java-debug recusa quem pede mais
   * itens do que há ("Attempted to get more values from array than length of array").
   */
  const inside = async (v: DapVariable, first?: number): Promise<Opened[]> => {
    if (v.variablesReference <= 0) return [];
    const count = first && Math.min(first, v.indexedVariables ?? first);
    return open(await ask({ variablesReference: v.variablesReference, ...(count ? { filter: 'indexed', start: 0, count } : {}) }).catch(() => []));
  };

  const unboxed = async (v: DapVariable): Promise<DapVariable> => {
    if (!isBoxed(v)) return v;
    const text = v.value.endsWith('"') ? v.value : boxedField(await ask({ variablesReference: v.variablesReference }).catch(() => []))?.value;
    return text === undefined ? v : { ...v, type: BOXED.exec(v.value)?.[1], value: unboxedValue(text, undefined), variablesReference: 0 };
  };

  /** Um lado da entrada. type é a classe de verdade; v, o próprio valor, quando a entrada foi aberta. */
  const side = async (text: string, type: string | undefined, v: Opened | undefined, { key, listed }: { key: boolean; listed: boolean }): Promise<string> => {
    const quoted = /^"(.*)"$/s.exec(text)?.[1];
    if (quoted !== undefined) {
      if (type === undefined) return key ? text : (splitEntry(`0:${text}`)?.value ?? text);
      if (type === 'String') return text;
      if (type === 'Character') return [...quoted].length === 1 ? `'${quoted}'` : text;
      if (!SCALAR_TYPES.has(type) && !INTEGRAL_TYPES.has(type)) return quoted;
      return /^(?:-?[\d.]|true$|false$|NaN$|-?Infinity$)/.test(quoted) ? quoted : text;
    }
    if (!v) return text;
    const map = mapShape(v);
    if (map) {
      const shown = (await inside(v, MAX_INSIDE)).slice(0, MAX_INSIDE).flatMap((e) => entryOf(e) ?? []);
      return `{${shown.map((e) => `${e.key}: ${e.value}`).join(', ')}${map.kind === 'map' && (map.length ?? 0) > shown.length ? ', …' : ''}}`;
    }
    if (isEmptyList(v)) return '[]';
    if (isArrayVariable(v)) {
      // A do dicionário o coletor abre; a da variável entra no texto dela.
      if (listed) return text;
      const items = await inside(v, MAX_INSIDE * 2);
      return `[${items.map((x) => formatElement(x).replace(/^"(.*)"$/s, '$1')).join(', ')}${(arrayLength(v) ?? 0) > items.length ? ', …' : ''}]`;
    }
    if (!key || !objectShape(v)) return formatElement(v);
    // Duas chaves da mesma classe precisam ser diferentes: o que elas guardam vai junto.
    const fields = await inside(v);
    return `${formatElement(v)} {${fields.slice(0, MAX_INSIDE).map((f) => `${f.name}: ${formatElement(f)}`).join(', ')}${fields.length > MAX_INSIDE ? ', …' : ''}}`;
  };

  const open = async (vars: DapVariable[]): Promise<Opened[]> => {
    // O args que ninguém passou não é assunto do programa.
    const plain = await Promise.all(vars.filter((v) => v.name !== 'args' || !EMPTY_ARRAY.test(v.value)).map(unboxed));
    const first = plain.find(sidesOf);
    if (!first) return plain;
    // A primeira entrada diz de que tipo são as chaves e os valores das outras.
    const sample = await inside(first);
    return Promise.all(
      plain.map(async (v): Promise<Opened> => {
        const sides = sidesOf(v);
        if (!sides) return v;
        const listed = /^\d+$/.test(v.name);
        const own = v === first ? sample : !listed || sides.some((text) => text === 'null' || /@\d+$/.test(text)) ? await inside(v) : undefined;
        const named = (name: string) => own?.find((x) => x.name === name);
        const typeOf = (name: string) => (own ?? sample).find((x) => x.name === name)?.type;
        const [key, value] = await Promise.all([side(sides[0], typeOf('key'), named('key'), { key: true, listed }), side(sides[1], typeOf('value'), named('value'), { key: false, listed })]);
        return { ...v, entry: { key, value } };
      }),
    );
  };

  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async customRequest(command: string, args?: any) {
      if (command === 'variables') return { variables: await open(await ask(args)) };
      const res = await session.customRequest(command, args);
      if (command !== 'evaluate' || typeof res?.result !== 'string') return res;
      const v = await unboxed({ name: '', type: res.type, value: res.result, variablesReference: res.variablesReference ?? 0 });
      return v.variablesReference === (res.variablesReference ?? 0) ? res : { ...res, type: v.type, result: v.value, variablesReference: 0 };
    },
  };
}

/*
 * Pilha ou fila, pelo código-fonte. O debugger diz a classe (Stack, ArrayDeque,
 * LinkedList), mas não como o programa usa: o mesmo ArrayDeque pode ser pilha
 * ou fila.
 *
 * Detalhe que muda o desenho: Stack (filha de Vector) empilha no fim, então o
 * topo é o último elemento; ArrayDeque e LinkedList empilham no começo
 * (push = addFirst), então o topo é o elemento 0.
 */
export function collectionRole(source: string, name: string): CollectionRole | undefined {
  const n = name.replace(/\$/g, '\\$');
  // Variável ("Stack<Integer> p = ...;") ou parâmetro ("void f(Stack<Integer> p)"): dentro da função
  // que recebe a pilha, só o parâmetro diz que é um Stack. O tipo começa com maiúscula: "return p;" não declara.
  const declared = new RegExp(`\\b([A-Z]\\w*)\\s*(?:<[^;=()]*>)?\\s+${n}\\s*[=;),]`).exec(source)?.[1];
  const created = new RegExp(`${NAME_START}${n}\\s*=\\s*new\\s+(\\w+)`, 'u').exec(source)?.[1];
  const ops = methodsCalledOn(source, name).map((c) => c.method);

  if (declared === 'PriorityQueue' || created === 'PriorityQueue') return { role: 'heap', topFirst: false };
  // Usada pelas duas pontas: deque, mesmo que a variável se chame fila.
  if (ops.some((op) => /^(add|offer|remove|poll|peek)First$/.test(op)) && ops.some((op) => /^(add|offer|remove|poll|peek)Last$/.test(op))) {
    return { role: 'deque', topFirst: false };
  }
  if (declared === 'Stack' || created === 'Stack') return { role: 'stack', topFirst: false };
  if (declared === 'Queue' || ops.some((op) => /^(offer|poll|element)$/.test(op))) return { role: 'queue', topFirst: false };
  if (ops.some((op) => /^(push|pop)$/.test(op))) return { role: 'stack', topFirst: true };
  return undefined;
}

/**
 * O código do JDK e dos .jar: "jdt://..." no VS Code, ".../src.zip!/java.base/..." no IntelliJ. O "subtle" do IntelliJ
 * não serve: vale também para o rascunho fora do projeto.
 */
const LIBRARY = /^$|^jdt:|\.(?:jar|zip)!\/|!\/(?:java|jdk)\./;

export const javaAdapter: LanguageAdapter = {
  id: 'java',
  label: 'Java',
  debugTypes: ['java'],
  extensions: ['.java'],
  // A classe que a JVM cria para a lambda não tem linha.
  frames: (frames) => frames.map((f) => (f.line < 1 || LIBRARY.test(f.source?.path ?? '') ? asLibrary(f) : f)),

  localScopes(scopes) {
    const s = pickLocalScope(scopes);
    return s ? [s] : [];
  },
  // O java-debug não lista os static: o memo da Fibonacci e a lista de visitados vêm por evaluate.
  outerNames: staticFields,
  translate: opening,
  // if (visto.get("a")): a resposta seria "Boolean@41".
  truthy: (expression) => `(${expression}) == true`,

  shape(v): VariableShape {
    // O "e" do for (Map.Entry e : mapa.entrySet()).
    const entry = entryOf(v);
    if (entry) return { kind: 'scalar', value: entryText(entry) };
    // Class<?> c = String.class, que vem como "Class (String)@25".
    const described = /^Class \((.+)\)@\d+$/.exec(v.value)?.[1];
    if (described) return { kind: 'scalar', value: `${className(described)}.class` };
    // Mapa antes de coleção: o HashMap também chega com indexedVariables.
    const map = mapShape(v);
    if (map) return map;
    if (isEmptyList(v)) return isSetType(v) ? { kind: 'empty-list', collection: 'set' } : { kind: 'empty-list' };
    if (isArrayVariable(v)) {
      const id = arrayId(v);
      const collection = !isListVariable(v) ? 'array' : isSetType(v) ? 'set' : 'list';
      return { kind: 'sequence', length: arrayLength(v) ?? 0, collection, ...(id ? { id } : {}) };
    }
    // Array vazio não tem filhos.
    if (EMPTY_ARRAY.test(v.value)) return { kind: 'sequence', length: 0, collection: 'array', ...(arrayId(v) ? { id: arrayId(v) } : {}) };
    const n = integralValue(v);
    if (n !== undefined) return { kind: 'integer', value: n };
    // long acima de 2^53 (fatorial de 20 em diante, Fibonacci grande): o texto exato, não um número arredondado.
    const big = v.variablesReference <= 0 && (v.type === undefined || INTEGRAL_TYPES.has(v.type)) ? bigIntegerText(cleanValue(v.value)) : undefined;
    if (big !== undefined) return { kind: 'scalar', value: big };
    const s = scalarValue(v);
    if (s !== undefined) return { kind: 'scalar', value: s };
    // Referência vazia: o debugger manda "null" sem tipo.
    if (v.value === 'null' && v.variablesReference <= 0) return { kind: 'null' };
    const obj = objectShape(v);
    return obj ? { kind: 'object', ...obj } : { kind: 'skip' };
  },

  isNull: (v) => v.value === 'null' && v.variablesReference <= 0,

  // "NumberFormatException@30": a mensagem está no campo detailMessage.
  caughtError(v) {
    const m = /^([\p{L}\p{N}_.$]*(?:Exception|Error))@\d+$/u.exec(v.value);
    return m && v.variablesReference > 0 ? { type: simpleClassName(m[1]), messageField: 'detailMessage', messageCall: 'getMessage()' } : undefined;
  },

  mapEntry: entryOf,

  elementIndex,
  formatElement,

  unbox(v) {
    if (isBoxed(v)) return (inner) => unboxedValue(inner.value, v.type);
    // Classe de valor com toString: a variável "lazy" tem um filho 'BigInteger@46 "123"'; AtomicInteger tem o campo value.
    const type = valueClass(v);
    return type ? (inner) => valueClassText(unboxedValue(inner.value, undefined), type) : undefined;
  },

  // Objeto do JDK com toString próprio (Optional, IntSummaryStatistics, LocalDate): a variável "lazy"
  // tem um único filho 'Optional@283 "Optional[Ana]"'. Sem toString (Random), ou com um que só o JDK
  // entende (Scanner), fica a classe. A lambda não tem nem uma coisa nem outra.
  async libraryText(v, children) {
    const type = v.type ?? cleanValue(v.value);
    if (/^0x[\da-f]+$|\$\$Lambda/i.test(type)) return undefined;
    const kids = await children();
    const text = kids.length === 1 && kids[0].name === '' ? /^[\p{L}\p{N}_.$]+@\d+\s+"(.*)"$/su.exec(kids[0].value)?.[1] : undefined;
    if (text === undefined || text.includes('][')) return `${className(type)} {…}`;
    // "java.awt.Point[x=1,y=2]" e "java.util.concurrent.ThreadPoolExecutor@7c75222b[Running...]", sem o pacote nem o endereço.
    return valueClassText(text.replace(/^(?:[\p{L}_$][\p{L}\p{N}_$]*\.)+([\p{L}\p{N}_$]+)(?:@[\da-f]+)?(?=\[)/u, '$1'), type);
  },

  // Variável local com BigInteger, StringBuilder...: o próprio programa diz o texto.
  indirectText(v) {
    if (!valueClass(v)) return undefined;
    const expr = v.evaluateName ?? (/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(v.name) ? v.name : undefined);
    return expr ? `${expr}.toString()` : undefined;
  },

  // O java-debug guarda o valor devolvido como "->fatorial()" (no Linux) ou "⎯►fatorial()" nas locais de quem
  // chamou, logo depois do retorno. Sem isto, o painel desenhava "⎯►fatorial()" como uma variável do aluno.
  returnValue: (v) => {
    const m = /^(?:->|⎯►)([\p{L}\p{N}_$]+)\(\)$/u.exec(v.name);
    return m ? { function: m[1], value: formatElement(v) } : undefined;
  },

  // Classe com toString próprio (record, por exemplo) vem "lazy": um filho sem nome,
  // 'Estresse$Par@39 "Par[a=1, b=x]"', e os campos estão um nível abaixo dele.
  pointee: (fields) => (fields.length === 1 && fields[0].name === '' && fields[0].variablesReference > 0 ? fields[0] : undefined),

  collectionRole,
};
