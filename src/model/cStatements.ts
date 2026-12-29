import { IDENT } from './names';

/*
 * Os comandos de um pedaço de C ou C++, só com o que decide o que roda: if, laço e saída. O texto já vem sem comentário e sem
 * o que está entre aspas (masked, em cTypes.ts).
 */

/** from e to: onde o comando começa e termina no texto. */
export type Statement = { from: number; to: number } & Body;

type Body =
  | { kind: 'simple'; code: string }
  | { kind: 'block'; body: Statement[] }
  | { kind: 'if'; test: string; then: Statement; other?: Statement }
  /** after: a pergunta vem depois da volta (do...while). */
  | { kind: 'loop'; init: string; test: string; step: string; body: Statement; after?: true }
  /** for (No *p : v) */
  | { kind: 'each'; name: string; of: string; body: Statement }
  /** O corpo de um switch ou de um catch: ninguém sabe o que roda. */
  | { kind: 'maybe'; word: 'switch' | 'catch'; test: string; body: Statement };

const EACH = new RegExp(`(${IDENT})\\s*:(?!:)\\s*(.*)$`, 'su');
const CLOSES: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** start: a posição do pedaço no texto inteiro. */
export function parseStatements(text: string, start = 0): Statement[] {
  let at = 0;
  const take = (re: RegExp): string | undefined => {
    re.lastIndex = at;
    const m = re.exec(text);
    if (m) at = re.lastIndex;
    return m?.[0];
  };
  const inside = (): string => {
    const close = closing(text, at);
    const content = text.slice(at + 1, close);
    at = close + 1;
    return content;
  };
  const one = (): Statement => {
    take(/\s*(?:(?:case\b[^:;{}]*|default\s*):(?!:)\s*)*/y);
    const from = start + at;
    const body = read();
    return { ...body, from, to: start + at };
  };
  const read = (): Body => {
    if (text[at] === '{') {
      const first = start + at + 1;
      return { kind: 'block', body: parseStatements(inside(), first) };
    }
    const word = take(/(?:if(?:\s+constexpr)?|while|for|switch|do|try|catch)\b\s*/y)?.trim().split(/\s/)[0];
    switch (word) {
      case 'if': {
        const test = inside();
        const then = one();
        return { kind: 'if', test, then, ...(take(/\s*else\b/y) !== undefined ? { other: one() } : {}) };
      }
      case 'while':
        return { kind: 'loop', init: '', test: inside(), step: '', body: one() };
      case 'do': {
        const body = one();
        take(/\s*while\s*/y);
        return { kind: 'loop', init: '', test: inside(), step: '', body, after: true };
      }
      case 'for': {
        const head = inside();
        const [init, test, step = ''] = head.split(';');
        if (test !== undefined) return { kind: 'loop', init, test, step, body: one() };
        const [, name = '', of = ''] = EACH.exec(head) ?? [];
        return { kind: 'each', name, of, body: one() };
      }
      case 'try':
        return one();
      case 'switch':
      case 'catch':
        return { kind: 'maybe', word, test: inside(), body: one() };
      default: {
        const first = at;
        while (at < text.length && text[at] !== ';' && text[at] !== '}') at = CLOSES[text[at]] ? closing(text, at) + 1 : at + 1;
        return { kind: 'simple', code: text.slice(first, at++) };
      }
    }
  };
  const all: Statement[] = [];
  // Um pedaço do meio da função começa com o que fecha o comando de cima: "} else free(p);".
  for (take(/[\s;}]*(?:else\b\s*)?/y); at < text.length; take(/[\s;}]*/y)) all.push(one());
  return all;
}

/** Posição do par de um parêntese, colchete ou chave; o fim do texto quando ele não fecha. */
export function closing(text: string, open: number): number {
  const waiting: string[] = [];
  for (let i = open; i < text.length; i++) {
    if (CLOSES[text[i]]) waiting.push(CLOSES[text[i]]);
    else if (text[i] === waiting.at(-1)) {
      waiting.pop();
      if (waiting.length === 0) return i;
    }
  }
  return text.length;
}

/** As partes separadas por vírgula, fora de parênteses. */
export function splitArguments(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (CLOSES[text[i]]) i = closing(text, i);
    else if (text[i] === ',') {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...out, text.slice(start).trim()];
}
