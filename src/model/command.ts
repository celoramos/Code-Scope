/*
 * O comando em que o programa parou, numa linha com mais de um. O js-debug para em cada comando e diz a
 * coluna, mas a coluna não é a do começo: em "v = baldes.flat()" é a do flat, e em "const v = [1]" é a do
 * colchete. É leitura de texto de uma linha só; o que começou em outra fica como está.
 */

export interface Command {
  /** Onde ele começa na linha, a partir de 0. */
  from: number;
  code: string;
}

/** Os parênteses depois destas palavras são o cabeçalho: o que vem depois deles é outro comando. */
const HEADER_WORD = /(?<![\p{L}\p{N}_$.])(?:if|for|foreach|while|switch|catch|with|using|lock|fixed)\s*(?:await\s*)?$/u;
/** Antes de uma chave: ela abre um objeto, e não um bloco. */
const BEFORE_OBJECT = /(?:[=(,:?[&|]|(?<![\p{L}\p{N}_$.])(?:return|yield|in|of|new))\s*$/u;
/** "else", "do", "case 1:" e "default:" não são parte do comando que vem depois deles. */
const PREFIX = /^\s*(?:(?:else|do|try|finally)(?![\p{L}\p{N}_$])\s*|(?:case\s[^:]*|default)\s*:\s*)/u;

/** Depois destas palavras, a chave abre um bloco; depois de qualquer outra coisa, uma função. */
const BLOCK_WORD = /^\s*(?:\}\s*)?(?:await\s+)?(?:if|else|for|foreach|while|do|switch|case|default|try|catch|finally|using|lock|fixed|checked|unchecked|unsafe)(?![\p{L}\p{N}_])/u;

/**
 * A chave em que o vsdbg parou. Ele para na que abre e na que fecha cada bloco, mesmo com outro comando na linha: em
 * "} while (x);", o bloco acabou e o while ainda não testou nada; em "if (x) {", o teste já foi. opens: o começo da
 * função, com o nome dela na linha.
 */
export function braceAt(line: string, column: number): (Command & { opens?: true }) | undefined {
  const from = column - 1;
  if (line[from] !== '{' && line[from] !== '}') return undefined;
  const opens = line[from] === '{' && line.slice(0, from).trim() !== '' && !BLOCK_WORD.test(line);
  return { from, code: line[from], ...(opens ? { opens } : {}) };
}

interface Open {
  char: string;
  /** Começo do comando de fora. */
  start: number;
  header: boolean;
  block: boolean;
}

export function commandAt(line: string, column: number): Command | undefined {
  const text = line
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (s) => 'x'.repeat(s.length))
    .replace(/\/\*.*?\*\//g, (s) => ' '.repeat(s.length))
    .replace(/\/\/.*$/, (s) => ' '.repeat(s.length));
  const col = Math.max(column - 1, text.search(/\S/));
  if (col < 0 || col >= text.trimEnd().length || text[col] === '}') return undefined;
  const open: Open[] = [];
  let start = 0;
  let arrow = -1;
  for (let i = 0; i < col; i++) {
    const ch = text[i];
    const before = text.slice(0, i);
    if (ch === '(' || ch === '[' || ch === '{') {
      const block = ch === '{' && !BEFORE_OBJECT.test(before);
      open.push({ char: ch, start, header: ch === '(' && HEADER_WORD.test(before), block });
      if (block) start = i + 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      const last = open.pop();
      // "});", "}," e "}.x" ainda são o comando de fora; "} y();" já é outro.
      const ends = last?.header || (last?.block && !/^\s*[;,).\]]/.test(text.slice(i + 1)));
      start = last === undefined || ends ? i + 1 : last.start;
    } else if (ch === ';' && open.at(-1)?.char !== '(') {
      start = i + 1;
    } else if (ch === '=' && text[i + 1] === '>' && !/^\s*\{/.test(text.slice(i + 2)) && i + 2 <= col) {
      // O corpo de (x) => x * 2 é um comando, e a vírgula acaba com ele.
      start = i + 2;
      arrow = start;
    }
  }
  const body = start === arrow;
  for (let prefix = PREFIX.exec(text.slice(start)); prefix && start + prefix[0].length <= col; prefix = PREFIX.exec(text.slice(start))) start += prefix[0].length;
  start += /^\s*/.exec(text.slice(start))?.[0].length ?? 0;
  if (start > col) start = col;
  const code = line.slice(start, endOf(text, start, body)).trimEnd();
  return code ? { from: start, code } : undefined;
}

/** Fim do comando que começa em start: o ";" dele, o fecho do que está em volta ou o fim do cabeçalho. */
function endOf(text: string, start: number, arrowBody: boolean): number {
  const header = /^(?:if|for|foreach|while|switch|catch|with|using|lock|fixed)\s*(?:await\s*)?\(/.test(text.slice(start));
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i])) {
      depth--;
      if (depth < 0) return i;
      if (depth === 0 && header) return i + 1;
    } else if (depth === 0 && (text[i] === ';' || (arrowBody && text[i] === ','))) return i;
  }
  return text.trimEnd().length;
}
