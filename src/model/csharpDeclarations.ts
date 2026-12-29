import type { Before } from './declared';
import { IDENT, usesName } from './names';

/*
 * O vsdbg lista toda variável de um bloco de C# desde a primeira linha dele: a que ainda não recebeu valor aparece
 * valendo 0 ou null e, num laço, com o valor da volta anterior. Aqui fica onde cada uma é declarada, para o painel
 * só mostrar a que já existe. É leitura de texto, não um compilador: na dúvida, a variável fica.
 */

interface Scope {
  open: number;
  close: number;
  /** function: o que está fora dela pode ter rodado antes. group: parênteses, objeto ou padrão, que não guardam variável. */
  kind: 'function' | 'block' | 'group';
  /** Cabeçalho de um if, switch ou lock: o que ele cria já existe na linha seguinte. */
  header?: true;
}

interface Declarator {
  names: string[];
  scope: Scope;
  /** Dali em diante a variável existe. */
  end: number;
  /** "int x;" não põe valor nenhum. */
  empty?: true;
  /** O case em que ela é declarada: nos outros, ela não tem valor. */
  section?: Scope;
}

interface Catch {
  from: number;
  to: number;
  /** when (...): o programa ainda está perguntando se este catch quer o erro. */
  filter?: [from: number, to: number];
  name?: string;
}

const WORD = '[\\p{L}\\p{N}_$]';
/** Texto lido para trás à procura do que vem antes de uma chave ou parêntese. */
const LOOK_BACK = 300;
const HEADER = new RegExp(`(?<!${WORD}|[@.])(if|for|foreach|while|switch|catch|using|lock|fixed|when)\\s*$`, 'u');
/** Nestes, a variável do cabeçalho só vale dentro dele e do corpo. */
const OWN_HEADER = new Set(['for', 'foreach', 'while', 'catch', 'using', 'fixed']);
const CREATED = new RegExp(`(?<!${WORD})new(?!${WORD})[^;{}()=]*$`, 'u');
const CONTAINER = new RegExp(`(?<!${WORD}|[@.])(?:class|struct|interface|record|enum|namespace|where)(?!${WORD})[^;{}=]*$`, 'u');
const ACCESSOR = new RegExp(`(?<!${WORD}|[@.])(?:get|set|init|add|remove|delegate)\\s*$`, 'u');
/** Antes de uma chave: ela abre um objeto, uma lista ou um padrão, e não um bloco. */
const BEFORE_GROUP = new RegExp(`(?:[=,(\\[\\]?&|>]|(?<!${WORD})(?:is|not|and|or|with|return|in))\\s*$`, 'u');
const PREFIX = /\s*(?:(?:await|using|const|scoped|ref|readonly)\s+)*/y;
const NAME = new RegExp(`\\s*@?(${IDENT})\\s*`, 'uy');
const TYPE_NAME = new RegExp(`\\s*(${IDENT})\\s*`, 'uy');
const KEYWORD = new RegExp(`(?<!${WORD}|[@.])(?:out|is|case|catch)(?!${WORD})`, 'uy');
const LABEL = new RegExp(`(?<!${WORD}|[@.]|goto\\s+)(?:case(?!${WORD})[^:;]*(?:::[^:;]*)*|default\\s*):(?!:)`, 'gu');
/** Palavras que vêm antes de um nome sem declarar nada ("return soma;", "else x = 1;", "x is Circulo and ..."). */
const NOT_TYPES = new Set(
  'return throw goto yield else do new in out is as case class struct enum interface record namespace where select from orderby group join into let event delegate extern lock if for foreach while switch try catch finally checked unchecked unsafe default break continue public private protected internal static not and or when null true false this base'.split(' '),
);
const NOT_NAMES = new Set(['and', 'or', 'when', 'is', 'as', 'in', 'switch', 'with', '_']);
/** O que uma variável que nunca recebeu valor mostra. */
const UNSET = /^(?:0(?:\s+'.*')?|null|false)$/;

const STRING = /(\$*)(@?)(\$*)("+)/y;
const CHAR = /'(?:[^'\\\n]|\\.)*'/y;
const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y;

const matchAt = (re: RegExp, text: string, at: number): RegExpExecArray | null => {
  re.lastIndex = at;
  return re.exec(text);
};

/** Fim do texto entre aspas que começa em i, com o que vier antes da aspa ($"", @"", """"""); i quando não começa nenhum. */
function stringEnd(source: string, i: number): number {
  const start = matchAt(STRING, source, i);
  if (!start) return i;
  const [all, before, at, after, quotes] = start;
  const verbatim = at !== '';
  const holes = before !== '' || after !== '';
  if (quotes.length >= 3 && !verbatim) {
    const close = source.indexOf(quotes, i + all.length);
    return close < 0 ? source.length : close + (/^"+/.exec(source.slice(close))?.[0].length ?? 0);
  }
  for (let k = i + all.length - quotes.length + 1; k < source.length; k++) {
    const ch = source[k];
    if (ch === '\\' && !verbatim) k++;
    else if (ch === '"') {
      if (!verbatim || source[k + 1] !== '"') return k + 1;
      k++;
    } else if (ch === '\n' && !verbatim) return k;
    else if (ch === '{' && holes) k = source[k + 1] === '{' ? k + 1 : holeEnd(source, k);
  }
  return source.length;
}

/** Fim do {valor} de um texto com $: ele pode ter outro texto dentro. */
function holeEnd(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const end = source[i] === "'" ? i + (matchAt(CHAR, source, i)?.[0].length ?? 0) : stringEnd(source, i);
    if (end > i) i = end - 1;
    else if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return i;
  }
  return source.length;
}

/** Texto, comentário e diretiva viram espaço: as posições continuam valendo, e um texto continua sendo um valor. */
function masked(source: string): string {
  const out = source.split('');
  let lineStart = true;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    let end = i;
    if (ch === '/') end += matchAt(COMMENT, source, i)?.[0].length ?? 0;
    else if (ch === '#' && lineStart) end = lineEnd(source, i);
    else if (ch === "'") end += matchAt(CHAR, source, i)?.[0].length ?? 0;
    else if ('"$@'.includes(ch)) end = stringEnd(source, i);
    if (end > i) {
      for (let k = i; k < end; k++) if (out[k] !== '\n') out[k] = ' ';
      if (ch !== '/' && ch !== '#') out[i] = 'x';
      i = end - 1;
    }
    lineStart = source[i] === '\n' || (lineStart && /\s/.test(source[i]));
  }
  return out.join('');
}

const lineEnd = (text: string, from: number) => (text.indexOf('\n', from) < 0 ? text.length : text.indexOf('\n', from));

class Reader {
  readonly scopes: Scope[] = [];
  readonly declarators: Declarator[] = [];
  readonly catches: Catch[] = [];
  readonly text: string;
  private readonly stack: Scope[] = [];
  /** Onde fecha cada parêntese, colchete e chave. */
  private readonly closes = new Map<number, number>();
  private readonly sections = new Map<Scope, Scope[]>();
  /** O último parêntese fechado. */
  private paren = { open: -1, close: -1 };

  constructor(source: string) {
    this.text = masked(source);
    const waiting: number[] = [];
    for (let i = 0; i < this.text.length; i++) {
      if ('([{'.includes(this.text[i])) waiting.push(i);
      else if (')]}'.includes(this.text[i]) && waiting.length > 0) this.closes.set(waiting.pop() as number, i);
    }
    this.enter({ open: -1, close: this.text.length + 1, kind: 'function' });
    this.declare(0);
    this.read();
  }

  private closeOf(open: number): number {
    return this.closes.get(open) ?? this.text.length;
  }

  private skipSpace(at: number): number {
    while (/\s/.test(this.text[at] ?? '')) at++;
    return at;
  }

  private before(at: number): string {
    return this.text.slice(Math.max(0, at - LOOK_BACK), at);
  }

  private enter(scope: Scope): void {
    this.scopes.push(scope);
    this.stack.push(scope);
  }

  private read(): void {
    const { text } = this;
    for (let i = 0; i < text.length; i++) {
      while (this.stack.length > 1 && (this.stack.at(-1) as Scope).close <= i) this.stack.pop();
      const ch = text[i];
      if (ch === '(') this.parenthesis(i);
      else if (ch === '[') this.enter({ open: i, close: this.closeOf(i), kind: 'group' });
      else if (ch === '{') this.brace(i);
      else if (ch === '=' && text[i + 1] === '>') this.arrow(i);
      else if (ch === ';' || ch === '}' || (ch === ':' && text[i + 1] !== ':' && text[i - 1] !== ':')) this.declare(i + 1, ch === ':');
      else if ('oic'.includes(ch)) this.keyword(i);
    }
  }

  private parenthesis(i: number): void {
    const close = this.closeOf(i);
    const word = HEADER.exec(this.before(i));
    const own = word !== null && OWN_HEADER.has(word[1]);
    // O while e o catch param na própria palavra, e a variável deles já está na lista.
    const open = word && (word[1] === 'while' || word[1] === 'catch') ? i - word[0].length : i;
    this.enter({ open, close, kind: own ? 'block' : 'group', ...(word && !own ? { header: true as const } : {}) });
    if (own && word[1] !== 'while') this.declare(i + 1);
    this.paren = { open: i, close };
  }

  private brace(i: number): void {
    const { text, paren } = this;
    const close = this.closeOf(i);
    const before = this.before(i);
    // O último parêntese aberto pode ser um de dentro: vale o que fecha logo antes desta chave.
    const at = /\)\s*$/.test(before) ? text.lastIndexOf(')', i) : -1;
    const open = at < 0 ? -1 : at === paren.close ? paren.open : this.openOf(at);
    const word = open < 0 ? null : HEADER.exec(this.before(open));
    if (word?.[1] === 'switch') {
      const scope: Scope = { open: open - word[0].length, close, kind: 'block' };
      this.enter(scope);
      this.split(scope, i);
    } else {
      const kind = CONTAINER.test(before) || ACCESSOR.test(before) || /=>\s*$/.test(before) ? 'function' : open < 0 ? (BEFORE_GROUP.test(before) || CREATED.test(before) || /(?<![\p{L}\p{N}_$])switch\s*$/u.test(before) ? 'group' : 'block') : word ? 'block' : CREATED.test(this.before(open)) ? 'group' : 'function';
      this.enter({ open: i, close, kind });
    }
    this.declare(i + 1);
  }

  private openOf(close: number): number {
    for (const [open, end] of this.closes) if (end === close) return open;
    return -1;
  }

  /** Cada case de um switch, com os rótulos que vêm juntos. */
  private split(scope: Scope, brace: number): void {
    let depth = 0;
    const flat = [...this.text.slice(brace + 1, scope.close)]
      .map((ch) => {
        if (')]}'.includes(ch)) depth--;
        const inside = depth > 0;
        if ('([{'.includes(ch)) depth++;
        return inside && ch !== '\n' ? ' ' : ch;
      })
      .join('');
    const starts: number[] = [];
    let end = 0;
    for (const m of flat.matchAll(LABEL)) {
      if (starts.length === 0 || flat.slice(end, m.index).trim() !== '') starts.push(brace + 1 + m.index);
      end = m.index + m[0].length;
    }
    const sections = starts.map((open, k): Scope => ({ open, close: (starts[k + 1] ?? scope.close) - 1, kind: 'block' }));
    this.sections.set(scope, sections);
    this.scopes.push(...sections);
  }

  /** O corpo de (x) => x * 2 também é de uma função; o de cada opção de uma expressão switch, não. */
  private arrow(i: number): void {
    const top = this.stack.at(-1) as Scope;
    if (top.kind === 'group' && this.text[top.open] === '{') return;
    const body = this.skipSpace(i + 2);
    if (this.text[body] !== '{') this.enter({ open: i, close: this.pieceEnd(body, ',;'), kind: 'function' });
  }

  /** Fim do pedaço que começa em from: um destes sinais fora de parênteses, ou o fecho do que está em volta. */
  private pieceEnd(from: number, ends: string): number {
    for (let i = from; i < this.text.length; i++) {
      const ch = this.text[i];
      if ('([{'.includes(ch)) i = this.closeOf(i);
      else if (')]}'.includes(ch) || ends.includes(ch)) return i;
    }
    return this.text.length;
  }

  /** Fim do tipo que começa em from: int, List<int>, (int a, string b), Cor?, int[,]; undefined se não é um tipo. */
  private typeEnd(from: number, nullable = true): number | undefined {
    const { text } = this;
    let at = this.skipSpace(from);
    if (text[at] === '(') at = this.closeOf(at) + 1;
    else {
      for (;;) {
        const word = matchAt(TYPE_NAME, text, at);
        if (!word || NOT_TYPES.has(word[1])) return undefined;
        at = word.index + word[0].length;
        if (text[at] === '<') {
          const close = this.angleEnd(at);
          if (close === undefined) return undefined;
          at = this.skipSpace(close + 1);
        }
        if (text[at] === '.' || text.startsWith('::', at)) at += text[at] === '.' ? 1 : 2;
        else break;
      }
    }
    return at + ((nullable ? /^(?:\s*(?:\?|\*|\[[\s,]*\]))*/ : /^(?:\s*\[[\s,]*\])*/).exec(text.slice(at, at + LOOK_BACK))?.[0].length ?? 0);
  }

  private angleEnd(open: number): number | undefined {
    let depth = 0;
    for (let i = open; i < this.text.length && /[\p{L}\p{N}_\s.,<>?[\]()*:]/u.test(this.text[i]); i++) {
      if (this.text[i] === '<') depth++;
      else if (this.text[i] === '>' && --depth === 0) return i;
    }
    return undefined;
  }

  /** O nome que vem em at e a posição depois dele. */
  private nameAt(at: number): { name: string; next: number } | undefined {
    const m = matchAt(NAME, this.text, at);
    return m && !NOT_NAMES.has(m[1]) ? { name: m[1], next: m.index + m[0].length } : undefined;
  }

  /** Os nomes de "(num, (nome, _))" e de "(int a, string b)"; typed: só os que vêm com o tipo. */
  private tupleNames(open: number, typed: boolean): string[] {
    const names: string[] = [];
    for (let at = open + 1; at < this.closeOf(open); at = this.pieceEnd(at, ',') + 1) {
      const start = this.skipSpace(at);
      const type = typed ? this.typeEnd(start) : start;
      if (!typed && this.text[start] === '(') names.push(...this.tupleNames(start, false));
      else if (type !== undefined) names.push(...[this.nameAt(type)?.name].filter((n) => n !== undefined));
    }
    return names;
  }

  private add(names: string[], end: number, at: number, scope: Scope, empty = false): void {
    if (names.length === 0) return;
    const section = this.sections.get(scope)?.find((s) => s.open <= at && at <= s.close);
    this.declarators.push({ names, scope, end, ...(empty ? { empty: true } : {}), ...(section ? { section } : {}) });
  }

  /** As variáveis que o comando que começa em from cria: int a = 1, b; var (x, y) = f(); (int a, string b) = f(). */
  private declare(from: number, label = false): void {
    const { text } = this;
    const scope = this.stack.at(-1) as Scope;
    const start = from + (matchAt(PREFIX, text, from)?.[0].length ?? 0);
    if (scope.kind === 'group') {
      // is Aluno { Nome: string n }: o padrão também cria variável.
      const type = label && text[scope.open] === '{' ? this.typeEnd(start, false) : undefined;
      const found = type === undefined ? undefined : this.nameAt(type);
      if (found && /[,}]/.test(text[found.next] ?? '')) this.expression(found.name, start);
      return;
    }
    const tuple = /^var\s*\(/.test(text.slice(start, start + LOOK_BACK)) ? text.indexOf('(', start) : text[start] === '(' ? start : -1;
    if (tuple >= 0) {
      const after = this.skipSpace(this.closeOf(tuple) + 1);
      const items = /^in(?![\p{L}\p{N}_$])/u.test(text.slice(after, after + 3));
      if (items || (text[after] === '=' && !/[=>]/.test(text[after + 1] ?? ''))) return this.add(this.tupleNames(tuple, tuple === start), items ? scope.close : this.pieceEnd(after, ';'), start, scope);
    }
    const type = this.typeEnd(start);
    if (type === undefined) return;
    for (let at = type; ; ) {
      const found = this.nameAt(at);
      if (!found || (at === type && /[\p{L}\p{N}_$]/u.test(text[at - 1]) && !/\s/.test(text[at] ?? ''))) return;
      const { name, next } = found;
      const sign = text[next];
      if (sign === '=' && !/[=>]/.test(text[next + 1] ?? '')) {
        const end = this.pieceEnd(next, ',;');
        this.add([name], end, start, scope);
        if (text[end] !== ',') return;
        at = end + 1;
      } else if (sign === ';' || sign === ',') {
        this.add([name], next, start, scope, true);
        if (sign === ';') return;
        at = next + 1;
      } else {
        // foreach (var item in lista) e catch (FormatException e).
        if ((sign === ')' && next === scope.close) || /^in(?![\p{L}\p{N}_$])/u.test(text.slice(next, next + 3))) this.add([name], scope.close, start, scope);
        return;
      }
    }
  }

  private keyword(i: number): void {
    const word = matchAt(KEYWORD, this.text, i)?.[0];
    if (!word) return;
    if (word === 'catch') return this.caught(i);
    if (word === 'case' && /(?<![\p{L}\p{N}_$])goto\s*$/u.test(this.before(i))) return;
    const from = this.skipSpace(i + word.length);
    const type = this.typeEnd(word === 'is' && /^not(?![\p{L}\p{N}_$])/u.test(this.text.slice(from, from + 4)) ? from + 3 : from, word === 'out');
    const found = type === undefined ? undefined : this.nameAt(type);
    if (!found) return;
    if (word === 'case') this.add([found.name], found.next, i, this.stack.at(-1) as Scope);
    else if (word === 'is' || /[,)]/.test(this.text[found.next] ?? '')) this.expression(found.name, i);
  }

  /** Variável criada no meio de um comando (out int x, is Circulo c): existe quando ele termina. */
  private expression(name: string, at: number): void {
    let k = this.stack.length - 1;
    let end = at;
    for (; this.stack[k].kind === 'group'; k--) {
      const { open, close, header } = this.stack[k];
      end = close + 1;
      if (header) return this.add([name], close, at, this.block(k));
      // Os parâmetros de uma função que a de fora declara.
      if (this.text[open] === '(' && /^\s*(?:=>|\{|where(?![\p{L}\p{N}_$]))/u.test(this.text.slice(end, end + LOOK_BACK))) return;
    }
    this.add([name], this.pieceEnd(end, ';'), at, this.stack[k]);
  }

  /** O bloco em volta do escopo k da pilha. */
  private block(k: number): Scope {
    while (this.stack[k].kind === 'group') k--;
    return this.stack[k];
  }

  private caught(from: number): void {
    const { text } = this;
    let at = this.skipSpace(from + 'catch'.length);
    let name: string | undefined;
    let filter: Catch['filter'];
    if (text[at] === '(') {
      const type = this.typeEnd(at + 1);
      name = type === undefined ? undefined : this.nameAt(type)?.name;
      at = this.skipSpace(this.closeOf(at) + 1);
    }
    if (/^when\s*\(/.test(text.slice(at, at + LOOK_BACK))) {
      const end = this.closeOf(text.indexOf('(', at));
      filter = [at, end];
      at = this.skipSpace(end + 1);
    }
    if (text[at] === '{') this.catches.push({ from, to: this.closeOf(at), ...(filter ? { filter } : {}), ...(name ? { name } : {}) });
  }
}

/** O texto é o mesmo a cada passo do F10. */
let last: { source: string; reader: Reader } | undefined;

function read(source: string): Reader {
  if (last?.source !== source) last = { source, reader: new Reader(source) };
  return last.reader;
}

/** Posição da parada no texto; sem a coluna, o começo da linha. */
function placeOf(text: string, line: number, column?: number): number {
  let start = 0;
  for (let k = 1; k < line; k++) start = lineEnd(text, start) + 1;
  return start + (column ? column - 1 : Math.max(0, text.slice(start, lineEnd(text, start)).search(/\S/)));
}

const within = (s: { open: number; close: number }, pos: number) => s.open <= pos && pos <= s.close;

/** Os blocos em volta da posição, até a função em que ela está. */
function around(scopes: readonly Scope[], pos: number): Set<Scope> {
  const out = new Set<Scope>();
  for (let k = scopes.length - 1; k >= 0; k--) {
    if (!within(scopes[k], pos)) continue;
    out.add(scopes[k]);
    if (scopes[k].kind === 'function') break;
  }
  return out;
}

/** O trecho em at só roda às vezes, e a parada não está nele: o corpo de um if, outro case, uma função de dentro. */
function mayHaveSkipped({ text, scopes }: Reader, at: number, pos: number): boolean {
  if (scopes.some((s) => s.kind !== 'group' && within(s, at) && !within(s, pos))) return true;
  // if (a) x = 1; else x = 2;
  const start = Math.max(...[';', '{', '}'].map((ch) => text.lastIndexOf(ch, at))) + 1;
  const head = text.slice(start, at);
  const control = /^\s*(?:(?:else|do)(?![\p{L}\p{N}_$])|(?:if|for|foreach|while)\s*\()/u.exec(head);
  if (!control) return false;
  let depth = 0;
  for (const ch of head) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
  }
  return !control[0].endsWith('(') || depth === 0;
}

/**
 * Variáveis que o debugger já lista e o programa ainda não criou: a declaração não terminou de rodar nesta passagem
 * pelo bloco, é de outro case ou não põe valor nenhum ("int x;") e ninguém pôs um depois dela.
 */
export function notYetRun(source: string, line: number, column: number | undefined, vars: readonly { name: string; value: string }[], before: Before = {}): Set<string> {
  const reader = read(source);
  const { text, scopes, declarators } = reader;
  const pos = placeOf(text, line, column);
  const near = around(scopes, pos);
  const values = new Map(vars.map((v) => [v.name, v.value]));
  const had = new Set(before.names);
  const lines = text.split('\n');
  const filled = (name: string, d: Declarator, other: boolean): boolean => {
    const uses = [...text.slice(d.end, d.scope.close + 1).matchAll(new RegExp(`(?<!${WORD}|\\.)${name.replace(/\$/g, '\\$&')}(?!${WORD})`, 'gu'))].map((m) => d.end + m.index);
    if (uses.some((at) => at < pos && !mayHaveSkipped(reader, at, pos)) || had.has(name)) return true;
    // O comando de onde o passo saiu pôs o valor. Na linha da própria declaração, o nome é o dela.
    const ran = before.line === undefined || placeOf(text, before.line) <= d.end ? '' : (before.code ?? lines[before.line - 1] ?? '');
    if (usesName(ran, name)) return true;
    if (before.stepped || other) return false;
    // Um F5 pode ter passado por aqui: a que alguém preenche no caminho mostra o que guarda.
    const passed = uses.some((at) => at < pos || [...near].some((s) => s.open > d.end && s.kind === 'block' && within(s, at)));
    return passed && !UNSET.test(values.get(name) ?? '');
  };
  const out = new Set<string>();
  for (const d of declarators) {
    if (!near.has(d.scope)) continue;
    const other = d.section !== undefined && !near.has(d.section);
    for (const name of d.names) if (values.has(name) && (d.end > pos || ((d.empty || other) && !filled(name, d, other)))) out.add(name);
  }
  return out;
}

/** O catch em que o programa está, com o nome que guarda o erro, se ele dá um; undefined fora de um. */
export function catchAround(source: string, line: number, column?: number): { name?: string } | undefined {
  const { text, scopes, catches } = read(source);
  const pos = placeOf(text, line, column);
  const fn = [...around(scopes, pos)].find((s) => s.kind === 'function');
  const found = catches.filter((c) => c.from <= pos && pos <= c.to && (fn?.open ?? -1) < c.from && !(c.filter && c.filter[0] <= pos && pos <= c.filter[1])).at(-1);
  return found && (found.name ? { name: found.name } : {});
}
