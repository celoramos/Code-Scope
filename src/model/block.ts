import type { Syntax } from './condition';
import { NAME_START } from './names';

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
  /** O programa parou no corpo, e não na condição (o js-debug e o vsdbg param mais de uma vez na mesma linha). */
  inside?: true;
  /** O programa parou depois do corpo, ainda na mesma linha: if (a) x(); y(); */
  after?: true;
  /** do { ... } while (x): o corpo vem antes do teste. */
  tail?: true;
  /** Onde o if ou o laço começa no texto da linha (sem o recuo), quando não é o primeiro dela. */
  at?: number;
}

/** O if ou o laço da linha em que o programa parou. */
export interface HeaderPlace {
  /** Coluna em que ele começa, a partir de 0. */
  from: number;
  where: 'header' | 'body' | 'after';
}

/**
 * Marca que o texto com chaves (braced.ts) põe no until e no unless do Ruby e do Lua: until(x) em outra
 * linguagem é uma função qualquer.
 */
export const NEGATED = '\uE001';

const HEADER = /^\s*(?:\}\s*)?(?:else\s*)?(?:if|for|foreach|while|(?:until|unless)\uE001)\s*\(/;
const GO_HEADER = /^\s*(?:\}\s*)?(?:else\s+)?(?:if|for|while|loop)\b/;
const PY_HEADER = /^\s*(?:async\s+)?(?:(?:if|elif|for|while)\b|case\s+[^=\s])/;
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

/** Fim do comando que começa em at: o ";" dele, ou o fim do if ou laço que ele for. */
function statementEnd(rows: string[], at: Place): Place | undefined {
  if (rows[at.row][at.col] === '{') return closing(rows, at, '{', '}');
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
      if (depth < 0 || (ch === ';' && depth === 0)) return { row, col };
    }
    // JavaScript sem ponto e vírgula: a linha acabou com tudo fechado.
    if (depth === 0 && !/[-+*/%=<>&|,.?:]\s*$/.test(rows[row])) return { row, col: rows[row].length };
  }
  return undefined;
}

const rowsFrom = (lines: readonly string[], line: number, syntax: Syntax) =>
  lines.slice(line - 1, line - 1 + MAX_LINES).map((l) => code(l, syntax === 'python'));

/** Cabeçalhos no meio da linha: for (...) for (...) if (...), e o while dentro de uma arrow. */
const ANY_HEADER = new RegExp(`(?<![\\p{L}\\p{N}_$.])(?:if|for|foreach|while|(?:until|unless)\\uE001)\\s*\\(`, 'gu');

/**
 * Em qual if ou laço da linha o programa parou. Sem a coluna (ou com a do começo da linha, que é o que
 * dizem os debuggers que param uma vez por linha), é o primeiro. undefined quando não é em nenhum.
 */
export function headerAt(lines: readonly string[], line: number, syntax: Syntax, column?: number): HeaderPlace | undefined {
  const rows = rowsFrom(lines, line, syntax);
  if (rows.length === 0) return undefined;
  const indent = Math.max(rows[0].search(/\S/), 0);
  const first: HeaderPlace = { from: indent, where: 'header' };
  if (column === undefined || column - 1 <= indent) return first;
  const col = column - 1;
  if (syntax !== 'c') {
    const found = syntax === 'python' ? pythonBlock(rows) : braceBlock(rows, true);
    return found && found.body.row === 0 && col >= found.body.col ? { from: indent, where: 'body' } : first;
  }
  let body: HeaderPlace | undefined;
  let after: HeaderPlace | undefined;
  let header: HeaderPlace | undefined;
  for (const m of rows[0].matchAll(ANY_HEADER)) {
    if (m.index > col) break;
    const paren = closing(rows, { row: 0, col: m.index + m[0].length - 1 }, '(', ')');
    if (!paren || paren.row > 0 || col <= paren.col) {
      header = { from: m.index, where: 'header' };
      continue;
    }
    const start = firstCode(rows, { row: paren.row, col: paren.col + 1 });
    const end = start && start.row === 0 ? statementEnd(rows, start) : undefined;
    if (!end) continue;
    if (end.row > 0 || col <= end.col) body = { from: m.index, where: 'body' };
    else after = { from: m.index, where: 'after' };
  }
  // O de dentro ganha: em for (...) if (x) y(), parar no x é estar no teste do if.
  if (header && (!body || header.from > body.from)) return header;
  return body ?? after;
}

/** Corpo do if ou do laço que começa na linha; column é a coluna da parada (a partir de 1), quando se sabe. */
export function blockOf(lines: readonly string[], line: number, syntax: Syntax, column?: number): Block | undefined {
  const place = headerAt(lines, line, syntax, column);
  if (!place) return undefined;
  const rows = rowsFrom(lines, line, syntax);
  const indent = rows[0].search(/\S/);
  const doLoop = syntax !== 'c' ? undefined : place.from > indent && doBefore(rows[0].slice(0, place.from)) ? { from: line, to: line, inline: true as const, tail: true as const, at: place.from - indent } : doWhile(lines, line, rows);
  if (doLoop) return doLoop;
  // O que vem antes do cabeçalho vira espaço: as colunas continuam valendo.
  if (place.from > indent) rows[0] = ' '.repeat(place.from) + rows[0].slice(place.from);
  const found = syntax === 'python' ? pythonBlock(rows) : braceBlock(rows, syntax === 'go');
  if (!found) return undefined;
  const { body, to } = found;
  const inline = body.row === 0;
  return {
    from: line + body.row,
    to: line + to,
    ...(inline ? { inline } : {}),
    ...(place.where === 'body' ? { inside: true as const } : {}),
    ...(place.where === 'after' ? { after: true as const } : {}),
    ...(place.from > indent ? { at: place.from - indent } : {}),
  };
}

const LOOP_LINE = /^\s*(?:for|foreach|while|loop|until\uE001)(?![\p{L}\p{N}_$])/u;

/**
 * As duas linhas estão no corpo do mesmo laço? O while (true), o for (;;) e o loop não têm teste em que
 * parar: a volta cai direto na primeira linha do corpo.
 */
export function inSameLoop(lines: readonly string[], a: number, b: number, syntax: Syntax): boolean {
  const [low, high] = [Math.min(a, b), Math.max(a, b)];
  for (let line = low - 1, first = Math.max(1, low - MAX_LINES); line >= first; line--) {
    if (!LOOP_LINE.test(code(lines[line - 1] ?? '', syntax === 'python'))) continue;
    const body = blockOf(lines, line, syntax);
    if (body && low >= body.from && high <= body.to) return true;
  }
  return false;
}

const SWITCH = /(?<![\p{L}\p{N}_$.])(?:switch|select)(?![\p{L}\p{N}_$])/u;
const LOOP = /(?<![\p{L}\p{N}_$.])(?:for|foreach|while|do|until\uE001)(?![\p{L}\p{N}_$])/u;

/**
 * De onde sai o break em que o programa parou: do switch ou do laço mais perto. undefined quando a parada
 * não é num break; column é a coluna dela (a partir de 1), para o break no meio da linha.
 */
export function breaksOut(lines: readonly string[], line: number, column?: number): 'switch' | 'loop' | undefined {
  const here = code(lines[line - 1] ?? '', false);
  const start = Math.max(here.search(/\S/), (column ?? 1) - 1);
  if (!/^break(?![\p{L}\p{N}_$])/u.test(here.slice(start))) return undefined;
  let closed = 0;
  // O comando em que a leitura está, até onde ele começa: o do break e, a cada chave de fora, o dono dela.
  let owner = '';
  let reading = true;
  for (let row = line - 1, first = Math.max(0, row - MAX_LINES); row >= first; row--) {
    const text = row === line - 1 ? here.slice(0, start) : code(lines[row], false);
    for (let col = text.length - 1; col >= 0; col--) {
      const ch = text[col];
      // O ";" de for (;;) não separa comandos.
      const boundary = closed === 0 && '{};'.includes(ch) && owner.split(')').length <= owner.split('(').length;
      if (boundary && reading) {
        if (LOOP.test(owner)) return 'loop';
        if (SWITCH.test(owner)) return 'switch';
      }
      if (boundary) {
        reading = ch === '{';
        owner = '';
      } else if (reading) owner = ch + owner;
      if (ch === '}') closed++;
      else if (ch === '{' && closed > 0) closed--;
    }
    if (reading) owner = ` ${owner}`;
  }
  return SWITCH.test(owner) ? 'switch' : 'loop';
}

/** "do i++; " ou "do { i++; } " antes do while, na mesma linha. */
function doBefore(text: string): boolean {
  const at = [...text.matchAll(/(?<![\p{L}\p{N}_$.])do(?![\p{L}\p{N}_$])/gu)].pop()?.index;
  const body = at === undefined ? '' : text.slice(at + 2).trim();
  return body.startsWith('{') ? closing([body], { row: 0, col: 0 }, '{', '}')?.col === body.length - 1 : body.endsWith(';');
}

/** A linha fecha um do { ... } while (x);? O corpo está para cima, da chave em diante: é nela que o C# começa outra volta. */
function doWhile(lines: readonly string[], line: number, rows: string[]): Block | undefined {
  if (!/^\s*(?:\}\s*)?(?:while|until\uE001)\s*\(.*\)\s*;?\s*$/.test(rows[0])) return undefined;
  // A chave que fecha o corpo está na própria linha, ou sozinha na de cima.
  let row = line - 1;
  if (!/^\s*\}/.test(rows[0])) {
    do row--;
    while (row >= 0 && !lines[row].trim());
    if (row < 0 || !/^\s*\}\s*$/.test(code(lines[row], false)) || !/;\s*$/.test(rows[0])) return undefined;
  }
  let depth = 0;
  for (const end = row, first = Math.max(0, row - MAX_LINES); row >= first; row--) {
    const text = code(lines[row], false);
    for (let col = row === end ? text.indexOf('}') : text.length - 1; col >= 0; col--) {
      if (text[col] === '}') depth++;
      else if (text[col] === '{' && --depth === 0) {
        const before = text.slice(0, col).trim() || (row > 0 ? code(lines[row - 1], false).trim() : '');
        return /(?:^|[^\p{L}\p{N}_$])do$/u.test(before) ? { from: row + 1, to: line - 1, tail: true } : undefined;
      }
    }
  }
  return undefined;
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

/**
 * A chave do corpo de um if sem parênteses (Go e Rust), de 0. No fim da linha é a última: if v := (T{1}); v.ok {.
 * Com o corpo na mesma linha, é a primeira fora de parênteses: if total == 2 { break; }.
 */
export function openBrace(line: string): number {
  const text = code(line, false).trimEnd();
  if (text.endsWith('{')) return text.length - 1;
  let depth = 0;
  for (let col = 0; col < text.length; col++) {
    if ('(['.includes(text[col])) depth++;
    else if (')]'.includes(text[col])) depth--;
    else if (text[col] === '{' && depth === 0) return col;
  }
  return -1;
}

function braceBlock(rows: string[], go: boolean): { body: Place; to: number } | undefined {
  let start: Place | undefined;
  if (go && GO_HEADER.test(rows[0])) {
    const col = openBrace(rows[0]);
    start = col < 0 ? undefined : { row: 0, col };
  } else if (HEADER.test(rows[0])) {
    const paren = closing(rows, { row: 0, col: rows[0].indexOf('(') }, '(', ')');
    start = paren && firstCode(rows, { row: paren.row, col: paren.col + 1 });
  }
  if (!start) return undefined;
  if (rows[start.row][start.col] !== '{') {
    const end = statementEnd(rows, start);
    return end && { body: start, to: end.row };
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

/** O nome guarda o erro do catch (ou do except) em que o programa está, e não um valor qualquer. */
export function inCatch(lines: readonly string[], line: number, python: boolean, name: string): boolean {
  const word = `${NAME_START}${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
  if (python) {
    const clause = new RegExp(`\\bas\\s+${word}\\s*$`, 'u');
    const indent = (s: string) => /^\s*/.exec(s)?.[0].length ?? 0;
    const binds = (row: number) => {
      if (!/^\s*except\b/.test(lines[row] ?? '')) return false;
      const rows = rowsFrom(lines, row + 1, 'python');
      const colon = headerColon(rows);
      return colon !== undefined && clause.test([...rows.slice(0, colon.row), rows[colon.row].slice(0, colon.col)].join(' '));
    };
    if (binds(line - 1)) return true;
    let inside = indent(lines[line - 1] ?? '');
    for (let row = line - 2; row >= Math.max(0, line - 1 - MAX_LINES) && inside > 0; row--) {
      const text = code(lines[row], true);
      if (!text.trim() || indent(text) >= inside) continue;
      if (binds(row)) return true;
      inside = indent(text);
    }
    return false;
  }
  const bound = new RegExp(`${word}\\s*(?::[^()]*)?$`, 'u');
  for (let row = line - 1; row >= Math.max(0, line - 1 - MAX_LINES); row--) {
    const rows = rowsFrom(lines, row + 1, 'c');
    for (const m of rows[0].matchAll(/(?<![\p{L}\p{N}_$.])catch\s*\(/gu)) {
      const open = { row: 0, col: m.index + m[0].length - 1 };
      const close = closing(rows, open, '(', ')');
      if (!close) continue;
      const between = rows.slice(0, close.row + 1).join('\n').slice(open.col + 1);
      const inner = between.slice(0, between.length - (rows[close.row].length - close.col));
      if (!bound.test(inner.trim())) continue;
      // C#: catch (E e) when (e.Code == 1) { ... }
      const body = braceAfter(rows, { row: close.row, col: close.col + 1 });
      const end = body && closing(rows, body, '{', '}');
      if (end && row + 1 + end.row >= line) return true;
    }
  }
  return false;
}

function braceAfter(rows: string[], at: Place): Place | undefined {
  for (let row = at.row, col = at.col; row < rows.length; row++, col = 0) {
    const k = rows[row].indexOf('{', col);
    if (k >= 0) return { row, col: k };
  }
  return undefined;
}
