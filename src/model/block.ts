import type { Syntax } from './condition';

/*
 * Onde fica o corpo de um if ou de um laço. Sem isto, "a linha de baixo" passava por
 * "entrou no bloco", o que é falso quando o corpo está na própria linha (if (x) return;),
 * quando a chave está sozinha na linha de baixo e quando a condição ocupa várias linhas.
 * É leitura de texto, não um parser: na dúvida devolve undefined, e quem chama não afirma nada.
 */

export interface Block {
  /** Primeira e última linha do corpo. */
  from: number;
  to: number;
  /** O corpo está na mesma linha do if ou do laço. */
  inline?: true;
  /** O programa parou no corpo, e não na condição (o js-debug para mais de uma vez na mesma linha). */
  inside?: true;
}

const HEADER = /^\s*(?:\}\s*)?(?:else\s+)?(?:if|for|foreach|while)\s*\(/;
const GO_HEADER = /^\s*(?:\}\s*)?(?:else\s+)?(?:if|for)\b/;
const PY_HEADER = /^\s*(?:async\s+)?(?:if|elif|for|while)\b/;
/** Linhas lidas à procura do fim da condição ou do corpo. */
const MAX_LINES = 400;

/** Texto e comentário viram enchimento do mesmo tamanho: a coluna continua valendo. */
function code(line: string, python: boolean): string {
  const text = line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (s) => 'x'.repeat(s.length));
  return python ? text.replace(/#.*$/, '') : text.replace(/\/\*.*?\*\//g, (s) => ' '.repeat(s.length)).replace(/\/\/.*$/, '');
}

interface Place {
  row: number;
  col: number;
}

/** Primeiro caractere que não é espaço a partir de um ponto. */
function firstCode(rows: string[], at: Place): Place | undefined {
  for (let row = at.row, col = at.col; row < rows.length; row++, col = 0) {
    const k = rows[row].slice(col).search(/\S/);
    if (k >= 0) return { row, col: col + k };
  }
  return undefined;
}

/** Fecho do parêntese ou da chave aberta em at. */
function closing(rows: string[], at: Place, open: string, close: string): Place | undefined {
  let depth = 0;
  for (let row = at.row, col = at.col; row < rows.length; row++, col = 0) {
    for (; col < rows[row].length; col++) {
      if (rows[row][col] === open) depth++;
      else if (rows[row][col] === close && --depth === 0) return { row, col };
    }
  }
  return undefined;
}

/** Última linha do comando que começa em at: até o ";" dele, ou o fim do if ou laço que ele for. */
function statementEnd(rows: string[], at: Place): number | undefined {
  if (rows[at.row][at.col] === '{') return closing(rows, at, '{', '}')?.row;
  const rest = rows[at.row].slice(at.col);
  if (HEADER.test(rest)) {
    const paren = closing(rows, { row: at.row, col: at.col + rest.indexOf('(') }, '(', ')');
    const body = paren && firstCode(rows, { row: paren.row, col: paren.col + 1 });
    return body && statementEnd(rows, body);
  }
  let depth = 0;
  for (let row = at.row, col = at.col; row < rows.length; row++, col = 0) {
    for (; col < rows[row].length; col++) {
      const ch = rows[row][col];
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
      if (depth < 0 || (ch === ';' && depth === 0)) return row;
    }
    // JavaScript sem ponto e vírgula: a linha acabou com tudo fechado.
    if (depth === 0 && !/[-+*/%=<>&|,.?:]\s*$/.test(rows[row])) return row;
  }
  return undefined;
}

/** Corpo do if ou do laço que começa na linha; column é a coluna da parada (a partir de 1), quando se sabe. */
export function blockOf(lines: readonly string[], line: number, syntax: Syntax, column?: number): Block | undefined {
  const rows = lines.slice(line - 1, line - 1 + MAX_LINES).map((l) => code(l, syntax === 'python'));
  if (rows.length === 0) return undefined;
  const found = syntax === 'python' ? pythonBlock(rows) : braceBlock(rows, syntax === 'go');
  if (!found) return undefined;
  const { body, to } = found;
  const inline = body.row === 0;
  return {
    from: line + body.row,
    to: line + to,
    ...(inline ? { inline } : {}),
    ...(inline && column !== undefined && column > body.col ? { inside: true as const } : {}),
  };
}

/** O ":" que fecha a condição no Python: o primeiro fora de parênteses, colchetes e chaves. */
function headerColon(rows: string[]): Place | undefined {
  let depth = 0;
  for (let row = 0; row < rows.length; row++) {
    for (let col = 0; col < rows[row].length; col++) {
      const ch = rows[row][col];
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
      else if (ch === ':' && depth === 0 && rows[row][col + 1] !== '=' && !/\blambda\b[^:]*$/.test(rows[row].slice(0, col))) return { row, col };
    }
    if (depth === 0 && !/\\\s*$/.test(rows[row])) return undefined;
  }
  return undefined;
}

/** Posição do ":" numa linha só: "if x > 0: return x" para no de depois do 0. */
export function pythonColon(line: string): number | undefined {
  return headerColon([code(line, true)])?.col;
}

function pythonBlock(rows: string[]): { body: Place; to: number } | undefined {
  if (!PY_HEADER.test(rows[0])) return undefined;
  const end = headerColon(rows);
  const body = end && firstCode(rows, { row: end.row, col: end.col + 1 });
  if (!end || !body) return undefined;
  if (body.row === end.row) return { body: { row: end.row, col: body.col }, to: end.row };
  const indent = (s: string) => /^\s*/.exec(s)?.[0].length ?? 0;
  const base = indent(rows[0]);
  if (indent(rows[body.row]) <= base) return undefined;
  let to = body.row;
  for (let row = body.row; row < rows.length; row++) {
    if (!rows[row].trim()) continue;
    if (indent(rows[row]) <= base) break;
    to = row;
  }
  return { body, to };
}

function braceBlock(rows: string[], go: boolean): { body: Place; to: number } | undefined {
  let start: Place | undefined;
  if (go && GO_HEADER.test(rows[0])) {
    // Go não tem parênteses, e a chave do corpo é a última da linha: if v := (T{1}); v.ok {
    const col = rows[0].lastIndexOf('{');
    start = col < 0 ? undefined : { row: 0, col };
  } else if (HEADER.test(rows[0])) {
    const paren = closing(rows, { row: 0, col: rows[0].indexOf('(') }, '(', ')');
    start = paren && firstCode(rows, { row: paren.row, col: paren.col + 1 });
  }
  if (!start) return undefined;
  if (rows[start.row][start.col] !== '{') {
    const to = statementEnd(rows, start);
    return to === undefined ? undefined : { body: start, to };
  }
  const close = closing(rows, start, '{', '}');
  if (!close) return undefined;
  if (close.row === start.row) return { body: start, to: close.row };
  // "} else if (y) {" fecha este bloco e testa outra condição: parar ali é não ter entrado.
  const to = rows[close.row].slice(close.col + 1).trim() ? close.row - 1 : close.row;
  // Chave no fim da linha: o corpo começa na de baixo. Chave sozinha numa linha já é do corpo (o C# para nela).
  const alone = !rows[start.row].slice(0, start.col).trim();
  const body = alone ? start : firstCode(rows, { row: start.row, col: start.col + 1 });
  return body && { body, to };
}
