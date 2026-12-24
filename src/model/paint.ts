/*
 * As cores do código no painel. O VS Code não conta ao painel as cores do editor, só as do próprio
 * debugger: texto, número e verdadeiro/falso. São elas que mostram que '18' e 18 não são a mesma coisa.
 */

export type Ink = 'text' | 'number' | 'boolean' | 'word' | 'note';
export interface Piece {
  text: string;
  /** Sem cor própria: nome de variável, sinal, espaço. */
  ink?: Ink;
}

const PYTHON = /\.pyw?$/i;
const BOOLEANS = new Set(['True', 'False', 'true', 'false']);
const PYTHON_WORDS = new Set(
  'and as assert async await break class continue def del elif else except finally for from global if import in is lambda None nonlocal not or pass raise return try while with yield'.split(' '),
);
const OTHER_WORDS = new Set(
  (
    'abstract async await auto bool boolean break byte case catch char class const continue default defer do double else enum export extends final finally float for foreach func function go goto if implements ' +
    'import instanceof int interface let long map namespace new nil null nullptr package private protected public range return short signed sizeof static string struct super switch template this throw throws try ' +
    'typedef typeof undefined unsigned using var void volatile while yield'
  ).split(' '),
);

const NO_WORDS = new Set<string>();

/** Texto e comentário que podem passar de uma linha para outra: o que abre e o que fecha. */
const PYTHON_LONG: [open: string, close: string, ink: Ink][] = [['"""', '"""', 'text'], ["'''", "'''", 'text']];
const OTHER_LONG: [open: string, close: string, ink: Ink][] = [['/*', '*/', 'note'], ['`', '`', 'text']];

/** Um pedaço de cada vez: texto entre aspas (mesmo sem fechar), número, nome, ou um sinal qualquer. */
const TOKEN = /"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|\d[\w.]*|[\p{L}_$][\p{L}\p{N}_$]*|[^]/uy;

/** Cada linha em pedaços; juntos, eles são sempre a linha original. */
export function paintLines(lines: string[], file: string): Piece[][] {
  const python = PYTHON.test(file);
  const words = python ? PYTHON_WORDS : OTHER_WORDS;
  const longs = python ? PYTHON_LONG : OTHER_LONG;
  /** O que ainda não fechou numa linha anterior. */
  let open: { close: string; ink: Ink } | undefined;

  return lines.map((line) => {
    const pieces: Piece[] = [];
    const add = (text: string, ink?: Ink) => {
      const last = pieces.at(-1);
      if (!text) return;
      if (last && last.ink === ink) last.text += text;
      else pieces.push(ink ? { text, ink } : { text });
    };
    let at = 0;
    /** Até o fecho, ou até o fim da linha quando ele está mais para baixo. */
    const closeFrom = (from: number, { close, ink }: { close: string; ink: Ink }) => {
      const found = line.indexOf(close, from);
      const end = found < 0 ? line.length : found + close.length;
      open = found < 0 ? { close, ink } : undefined;
      add(line.slice(at, end), ink);
      at = end;
    };
    if (open) closeFrom(0, open);
    while (at < line.length) {
      const long = longs.find(([start]) => line.startsWith(start, at));
      if (long) {
        closeFrom(at + long[0].length, { close: long[1], ink: long[2] });
        continue;
      }
      if (line.startsWith(python ? '#' : '//', at)) {
        add(line.slice(at), 'note');
        break;
      }
      TOKEN.lastIndex = at;
      const token = TOKEN.exec(line)?.[0] ?? line[at];
      add(token, inkOf(token, words));
      at += token.length;
    }
    return pieces;
  });
}

function inkOf(token: string, words: Set<string>): Ink | undefined {
  if (/^["']/.test(token)) return 'text';
  if (/^\d/.test(token)) return 'number';
  if (BOOLEANS.has(token)) return 'boolean';
  return words.has(token) ? 'word' : undefined;
}

/** A cor de um valor solto, como o que fica dentro de uma posição da lista. */
export const valueInk = (value: string): Ink | undefined => inkOf(value.replace(/^-/, ''), NO_WORDS);

/** Uma linha sozinha, como a que o painel mostra. */
export const paint = (line: string, file: string): Piece[] => paintLines([line], file)[0];
