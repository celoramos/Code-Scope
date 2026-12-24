import { IDENT } from './names';

/*
 * Onde cada variável de uma função de C ou C++ é declarada, e em que bloco. É leitura de texto, não um
 * compilador: a linha que não parece declaração não vira uma, e a variável dela continua no painel.
 */

export interface Declaration {
  name: string;
  /** Linha do nome, a partir de 1. */
  line: number;
  /** Declarada no cabeçalho de um for: o programa volta a essa linha com ela já existindo. */
  inFor: boolean;
  /** Primeira e última linha do bloco em que ela vale. */
  from: number;
  to: number;
  /** "int temp;" não põe valor nenhum: linha do primeiro uso, que é quem põe. */
  filledAt?: number;
}

export interface CFunction {
  start: number;
  end: number;
  declarations: Declaration[];
}

const CONTAINER = /^(?:typedef\s+)?(?:template\s*<.*>\s*)?(?:(?:class|struct|union|namespace)\b[^()]*|extern\s*)$/s;
const CONTROL = /(?:for|if|while|switch|catch)\b\s*(?:constexpr\b\s*)?(?=\()/y;
const PREFIX = /(?:else|do|try)\b|(?:case\b[^:;{}]*|default\s*|public\s*|private\s*|protected\s*|[\p{L}_][\p{L}\p{N}_]*\s*):(?!:)/uy;
const QUALIFIER = /(const|static|unsigned|signed|long|short|volatile|register|constexpr|inline|extern|mutable|thread_local|struct|class|enum|union)\b\s*/y;
const QUALIFIED_NAME = new RegExp(`(?:::\\s*)?${IDENT}(?:\\s*::\\s*${IDENT})*`, 'uy');
const DECLARATOR = new RegExp(`(?:[\\s*&]|const\\b)*(${IDENT})\\s*(?=$|[=[({]|:(?!:))`, 'uy');
const FUNCTION_POINTER = new RegExp(`\\s*\\(\\s*\\*+\\s*(${IDENT})`, 'uy');
const LAMBDA = /\[[^[\]]*\]\s*(?:\((?:[^()]|\([^()]*\))*\)\s*)?(?:(?:mutable|noexcept)\s*)*(?:->[^{;]*)?(?=\{)/g;
/** Palavras que vêm antes de um nome sem declarar nada ("return soma;"). */
const NOT_TYPES = new Set(['return', 'goto', 'sizeof', 'typedef', 'throw', 'new', 'delete', 'using', 'break', 'continue', 'operator', 'friend', 'co_return', 'co_yield', 'co_await', 'this']);
const NUMBER_WORDS = new Set(['int', 'char', 'double', 'long', 'short']);
/** Tipos que nascem com o lixo da memória; os outros podem ter um construtor. */
const RAW_TYPE = /^(?:int|char|float|double|bool|_Bool|wchar_t|size_t|\w+_t)$/;
const CLOSES: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** Texto, comentário e diretiva viram espaço: as posições continuam valendo. */
function masked(source: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|(?<![\p{L}\p{N}_])'(?:[^'\\\n]|\\.)*'/gu, (s) => (s[0] === '/' ? blank(s) : `0${blank(s.slice(1))}`))
    .replace(/^[ \t]*#(?:[^\n]*\\\r?\n)*[^\n]*/gm, blank);
}

let last: { source: string; functions: CFunction[] } | undefined;

/** As funções do arquivo, com o que cada uma declara. */
export function cFunctions(source: string): CFunction[] {
  // A mesma parada pergunta uma vez por chamada da pilha.
  if (last?.source !== source) last = { source, functions: new Reader(source).functions };
  return last.functions;
}

class Reader {
  readonly functions: CFunction[] = [];
  private readonly text: string;
  private readonly lineStarts = [0];

  constructor(source: string) {
    this.text = masked(source);
    for (let i = this.text.indexOf('\n'); i >= 0; i = this.text.indexOf('\n', i + 1)) this.lineStarts.push(i + 1);
    this.outside(0, this.text.length);
  }

  private line(at: number): number {
    let [low, high] = [0, this.lineStarts.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.lineStarts[mid] <= at) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  }

  /** Posição do par de um parêntese, colchete ou chave; o fim do trecho quando ele não fecha. */
  private pair(open: number, to: number): number {
    const waiting: string[] = [];
    for (let i = open; i < to; i++) {
      const ch = this.text[i];
      if (CLOSES[ch]) waiting.push(CLOSES[ch]);
      else if (ch === waiting.at(-1)) {
        waiting.pop();
        if (waiting.length === 0) return i;
      }
    }
    return to;
  }

  private skipSpace(at: number, to: number): number {
    while (at < to && /\s/.test(this.text[at])) at++;
    return at;
  }

  private match(re: RegExp, at: number): RegExpExecArray | null {
    re.lastIndex = at;
    return re.exec(this.text);
  }

  /** Fora das funções: entra em namespace, classe e struct, e acha as funções. */
  private outside(from: number, to: number): void {
    let start = from;
    for (let i = from; i < to; i++) {
      const ch = this.text[i];
      if (ch === ';') start = i + 1;
      if (ch !== '{') continue;
      const close = this.pair(i, to);
      const header = this.text.slice(start, i).replace(/^\s*(?:(?:public|private|protected)\s*:\s*)+/, '').trim();
      if (CONTAINER.test(header) && !/=\s*$/.test(header)) this.outside(i + 1, close);
      else if (header.includes('(') && !/[=,(]\s*$/.test(header)) this.enter(this.skipSpace(start, i), i, close);
      // Dados entre chaves (int v[] = {1, 2}) e a lista do construtor (: vidas{7} {) continuam o mesmo trecho.
      if (!/(?:=|[,:]\s*[\p{L}_][\p{L}\p{N}_]*)\s*$/u.test(this.text.slice(start, i))) start = close + 1;
      i = close;
    }
  }

  private enter(start: number, open: number, close: number): void {
    const fn: CFunction = { start: this.line(start), end: this.line(close), declarations: [] };
    this.functions.push(fn);
    this.block(open + 1, close, fn, open, close);
  }

  /** Os comandos de um bloco. O bloco vai de open a close. */
  private block(from: number, to: number, fn: CFunction, open: number, close: number): void {
    let i = from;
    while ((i = this.skipSpace(i, to)) < to) {
      if (this.text[i] === ';' || this.text[i] === '}') {
        i++;
        continue;
      }
      if (this.text[i] === '{') {
        const end = this.pair(i, to);
        this.block(i + 1, end, fn, i, end);
        i = end + 1;
        continue;
      }
      const control = this.match(CONTROL, i);
      if (control) {
        const paren = i + control[0].length;
        const end = this.pair(paren, to);
        const body = this.statementEnd(end + 1, to);
        this.declare(paren + 1, this.pieceEnd(paren + 1, end), fn, i, body, control[0].startsWith('for'));
        this.lambdas(paren + 1, end);
        i = end + 1;
        continue;
      }
      const prefix = this.match(PREFIX, i);
      if (prefix && i + prefix[0].length <= to) {
        i += prefix[0].length;
        continue;
      }
      const end = this.pieceEnd(i, to);
      this.declare(i, end, fn, open, close, false);
      this.lambdas(i, end);
      i = end + 1;
    }
  }

  /** O corpo de uma lambda é outra função para o debugger: as variáveis de fora não aparecem lá. */
  private lambdas(from: number, to: number): void {
    LAMBDA.lastIndex = from;
    for (let m = LAMBDA.exec(this.text); m && m.index < to; m = LAMBDA.exec(this.text)) {
      const open = m.index + m[0].length;
      const close = this.pair(open, to);
      this.enter(m.index, open, close);
      LAMBDA.lastIndex = close;
    }
  }

  /** Fim do comando ou do pedaço que começa em from: o ponto e vírgula fora de parênteses e chaves. */
  private pieceEnd(from: number, to: number): number {
    for (let i = from; i < to; i++) {
      if (CLOSES[this.text[i]]) i = this.pair(i, to);
      else if (this.text[i] === ';') return i;
    }
    return to;
  }

  /** Fim do corpo de um if ou de um laço, com ou sem chaves. */
  private statementEnd(from: number, to: number): number {
    const at = this.skipSpace(from, to);
    if (this.text[at] === '{') return this.elseEnd(this.pair(at, to), to);
    const control = this.match(CONTROL, at);
    if (control) return this.statementEnd(this.pair(at + control[0].length, to) + 1, to);
    const word = /(?:else|do)\b/y;
    word.lastIndex = at;
    if (word.test(this.text)) return this.statementEnd(word.lastIndex, to);
    return this.elseEnd(this.pieceEnd(at, to), to);
  }

  private elseEnd(end: number, to: number): number {
    const next = this.skipSpace(end + 1, to);
    return /^else\b/.test(this.text.slice(next, next + 5)) ? this.statementEnd(next + 4, to) : end;
  }

  /** Anota as variáveis que o trecho declara, se ele for uma declaração. */
  private declare(from: number, to: number, fn: CFunction, open: number, close: number, inFor: boolean): void {
    let at = this.skipSpace(from, to);
    let sized = false;
    let tagged = false;
    for (let q = this.match(QUALIFIER, at); q; q = this.match(QUALIFIER, at)) {
      sized ||= /^(?:unsigned|signed|long|short)$/.test(q[1]);
      tagged ||= /^(?:struct|union|enum)$/.test(q[1]);
      at += q[0].length;
    }
    let type = '';
    const name = this.match(QUALIFIED_NAME, at);
    if (name && (!sized || NUMBER_WORDS.has(name[0]))) {
      type = name[0];
      at += type.length;
      if (NOT_TYPES.has(type)) return;
    } else if (!sized && !tagged) return;
    at = this.skipSpace(at, to);
    if (this.text[at] === '<') {
      const end = this.templateEnd(at, to);
      if (end === undefined) return;
      at = this.skipSpace(end + 1, to);
      const inner = this.match(/::\s*\w+\s*/y, at);
      if (inner) at += inner[0].length;
    }
    // struct { int x, y; } p;
    if (tagged && this.text[at] === '{') at = this.pair(at, to) + 1;
    if (at >= to) return;
    const raw = sized || tagged || RAW_TYPE.test(type.replace(/^std::/, '')) || this.isPlainStruct(type);
    const add = (n: string, where: number, filled: boolean) => {
      const filledAt = filled ? undefined : this.firstUse(n, to, close);
      fn.declarations.push({ name: n, line: this.line(where), inFor, from: this.line(open), to: this.line(close), ...(filledAt === undefined ? {} : { filledAt }) });
    };
    // auto [d, u] = par;
    const unpacked = type === 'auto' ? this.match(/\s*&{0,2}\s*\[/y, at) : null;
    if (unpacked) {
      const start = at + unpacked[0].length;
      const end = this.text.indexOf(']', start);
      for (const m of this.text.slice(start, end).matchAll(new RegExp(IDENT, 'gu'))) add(m[0], start + m.index, true);
      return;
    }
    // Colado no tipo, o que vem não é uma variável: "v[i] = 3", "soma(a, b)".
    for (let first = true; at < to; first = false) {
      let end = at;
      while (end < to && this.text[end] !== ',') end = CLOSES[this.text[end]] ? this.pair(end, to) + 1 : end + 1;
      const pointer = this.match(FUNCTION_POINTER, at);
      const d = pointer ?? this.declarator(at, end);
      if (!d || at + d[0].length > end) {
        if (first) return;
      } else {
        const where = at + d[0].lastIndexOf(d[1]);
        const after = this.text.slice(at + d[0].length, end).replace(/^\s*(?:\[[^\]]*\]\s*)+/, '').trim();
        const filled = pointer ? after.includes('=') : /^[=({:]/.test(after) || !(raw || /\*/.test(d[0]));
        add(d[1], where, filled);
      }
      at = end + 1;
    }
  }

  private declarator(at: number, end: number): RegExpExecArray | null {
    const piece = this.text.slice(at, end);
    DECLARATOR.lastIndex = 0;
    return DECLARATOR.exec(piece);
  }

  private templateEnd(open: number, to: number): number | undefined {
    let depth = 0;
    for (let i = open; i < to; i++) {
      const ch = this.text[i];
      if (ch === '<') depth++;
      else if (ch === '>' && --depth === 0) return i;
      else if (/[;{}=+|&]/.test(ch) && !(ch === '&' && /[\s,>&]/.test(this.text[i + 1]))) return undefined;
      else if (ch === '(') i = this.pair(i, to);
    }
    return undefined;
  }

  /** Struct do C, que não tem construtor: typedef struct { ... } Par; */
  private isPlainStruct(type: string): boolean {
    return /^\w+$/.test(type) && new RegExp(`\\btypedef\\s+struct\\b[^;{}]*(?:\\{[^{}]*\\})?\\s*${type}\\s*[,;]`).test(this.text);
  }

  private firstUse(name: string, from: number, to: number): number | undefined {
    const use = new RegExp(`(?<![\\p{L}\\p{N}_$.]|->)${name}(?![\\p{L}\\p{N}_$])`, 'gu');
    use.lastIndex = from;
    const m = use.exec(this.text);
    return m && m.index < to ? this.line(m.index) : undefined;
  }
}
