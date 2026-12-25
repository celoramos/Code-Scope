import { NEGATED, openBrace, pythonColon } from './block';
import type { Ahead } from './forHeader';
import { evalIndex } from './indexExpr';
import { MESSAGES, type Language } from './messages';
import { IDENT, NAME_END, NAME_START } from './names';
import type { Snapshot } from './snapshot';

/*
 * A condição da linha onde o programa parou, antes de ela rodar: o if, o
 * while, o elif ou o meio do for. Ela é quebrada nas partes ligadas por && e
 * || (and e or no Python), e cada parte vai virar verdadeiro ou falso no
 * painel, com os valores no lugar dos nomes ("3 < 5").
 */

export type Syntax = 'c' | 'python' | 'go';

export interface ParsedCondition {
  /** until e unless (Ruby e Lua) são o contrário do while e do if: o corpo roda com a condição falsa. */
  keyword: 'if' | 'elif' | 'unless' | 'while' | 'until' | 'for';
  /** A condição inteira, como está no código. */
  text: string;
  parts: string[];
  /** Operador entre cada parte e a seguinte: "&&" ou "||" (and/or viram estes). */
  ops: ('&&' | '||')[];
}

export interface ConditionPart {
  text: string;
  /** O texto com os valores do passo no lugar dos nomes, quando dá para saber. */
  values?: string;
  /** undefined: não foi avaliada (insegura, deu erro ou o curto-circuito pulou). */
  value?: boolean;
  /** O curto-circuito decidiu antes desta parte: ela nem roda. */
  skipped?: boolean;
}

export interface ConditionInfo {
  keyword: ParsedCondition['keyword'];
  line: number;
  text: string;
  parts: ConditionPart[];
  ops: ParsedCondition['ops'];
  result?: boolean;
  /** No for, o começo ou o passo ainda vão rodar antes do teste: os valores das partes já são os de depois. */
  ahead?: Ahead;
  /** O laço está começando: nenhuma volta rodou ainda. */
  first?: true;
}

/** Frases do modo iniciante sobre a condição que vai ser testada. */
const STORES = /^(?:\}\s*)?(?:else\s+)?(?:if|while)\s*\(\s*([\p{L}_$][\p{L}\p{N}_$.]*)\s*=\s*(-?\d[\w.]*|'[^']*'|"[^"]*"|true|false|null|undefined|NULL)\s*\)/u;

/**
 * Um = no lugar do == na condição. Só com um valor escrito à direita: if (p = malloc(4)) e
 * while ((c = getchar()) != EOF) são o jeito do C de guardar e testar.
 */
export function storesNote(code: string | undefined, file: string, language: Language): string | undefined {
  const m = STORES.exec(code ?? '');
  return m ? MESSAGES[language].storesInCondition(m[1], m[2], /\.[cm]?[jt]sx?$/i.test(file) ? '===' : '==') : undefined;
}

export function explainCondition(c: ConditionInfo | undefined, language: Language): string[] {
  if (!c || c.result === undefined) return [];
  const m = MESSAGES[language];
  const out = [m.conditionResult(c.keyword, c.line, c.result, c.first === true)];
  if (c.ahead?.code) {
    const vars = c.ahead.vars.flatMap((v) => (v.value === undefined ? [] : [{ name: v.name, value: v.value }]));
    out.unshift(m.forAhead(c.ahead.phase, c.ahead.code, vars.length === c.ahead.vars.length ? vars : []));
  }
  // A última parte avaliada antes das puladas foi a que decidiu.
  const firstSkipped = c.parts.findIndex((p) => p.skipped);
  const decider = firstSkipped > 0 ? c.parts[firstSkipped - 1] : undefined;
  if (decider?.value !== undefined) out.push(m.shortCircuit(decider.text, decider.value));
  return out;
}

/** O corpo vai rodar? Só no until e no unless é o contrário do que a condição dá. */
export const runsBody = (keyword: ParsedCondition['keyword'], result: boolean): boolean => (keyword === 'until' || keyword === 'unless' ? !result : result);

export const isLoop = (keyword: ParsedCondition['keyword']): boolean => keyword === 'while' || keyword === 'until' || keyword === 'for';

/** Acha a condição da linha; undefined se a linha não testa nada. */
export function parseCondition(code: string | undefined, syntax: Syntax): ParsedCondition | undefined {
  if (!code) return undefined;
  const line = code.trim();
  let keyword: ParsedCondition['keyword'];
  let text: string | undefined;

  if (syntax === 'python') {
    const m = /^(if|elif|while)\b/.exec(line);
    const colon = m ? pythonColon(line) : undefined;
    if (!m || colon === undefined) return undefined;
    keyword = m[1] as ParsedCondition['keyword'];
    text = line.slice(m[0].length, colon).trim();
  } else if (syntax === 'go') {
    // Sem parênteses: if x > 0 {, for i < n {, for i := 0; i < n; i++ {, if v := f(); v > 0 {.
    // O while e o "for x in v" são do Rust; if let Some(x) = y abre o valor, em vez de testar um.
    const brace = openBrace(line);
    const m = brace < 0 ? null : /^(?:\}\s*)?(?:else\s+)?(if|for|while)\s+(.+)$/.exec(line.slice(line.startsWith('}') ? 1 : 0, brace).trim());
    if (!m || /\brange\b|^let\b/.test(m[2]) || (m[1] === 'for' && /\sin\s/.test(m[2]))) return undefined;
    keyword = m[1] as ParsedCondition['keyword'];
    const pieces = splitTop(m[2], [';']).parts;
    text = (pieces.length === 3 ? pieces[1] : pieces.at(-1))?.trim();
  } else {
    const m = /^(?:\}\s*)?(?:else\s*)?(if|while|for|(?:until|unless)\uE001)\s*\(/.exec(line);
    if (!m) return undefined;
    keyword = m[1].replace(NEGATED, '') as ParsedCondition['keyword'];
    const inside = balanced(line, m[0].length - 1);
    if (inside === undefined) return undefined;
    if (keyword === 'for') {
      // for (init; condição; passo). O for-each (x : lista, x of lista) não testa nada.
      const pieces = splitTop(inside, [';']).parts;
      if (pieces.length !== 3) return undefined;
      text = pieces[1].trim();
    } else {
      text = inside.trim();
    }
  }
  if (!text) return undefined;
  // and e or também valem em C++, PHP, Ruby e Lua.
  const { parts, ops } = splitTop(text, syntax === 'python' ? [' and ', ' or '] : ['&&', '||', ' and ', ' or ']);
  return {
    keyword,
    text,
    parts: parts.map((p) => stripParens(p.trim())),
    ops: ops.map((o) => (o.trim() === 'and' || o === '&&' ? '&&' : '||')),
  };
}

/** Funções e métodos que só leem: avaliar não muda nada no programa. */
const PURE_CALL =
  /^(len|abs|min|max|str|int|float|bool|ord|chr|Math\.(abs|max|min|floor|ceil|round|sqrt))$|\.(size|length|isEmpty|equals|Equals|SequenceEqual|equalsIgnoreCase|charAt|get|getOrDefault|containsKey|containsValue|contains|includes|has|startsWith|endsWith|indexOf|toLowerCase|toUpperCase|trim|compareTo|peek|isdigit|isalpha|isupper|islower|lower|upper|strip|keys|values)$/;

/** Textos entre aspas: o que está dentro deles não é código. */
const STRINGS = /(["'`])(?:\\.|(?!\1).)*\1/g;
/** Texto que roda código dentro: `${f()}` do JavaScript, f"{f()}" do Python e $"{f()}" do C#. */
const INTERPOLATED = /`[^`]*\$\{|(?<![\p{L}\p{N}_$])(?:[ft]r?|r[ft])["']|\$@?"|@\$"/iu;
/** Texto comum com código dentro: "${f()}" do Dart, "{$x->f()}" do PHP e "#{f()}" do Ruby. */
const CODE_IN_TEXT = /["'][^"']*(?:\$\{|\{\$|#\{)/;
/** Comparações que têm "=" no nome. Em >>= e <<= o "=" é atribuição, e o sinal antes dele denuncia. */
const COMPARISON = /[=!~]==?|(?<![<>])[<>]=/g;
/** Conversão de tipo: em "(double)(a + b)", o segundo parêntese não chama nada. */
const CAST_WORD = '(?:unsigned|signed|const|int|long|short|char|byte|sbyte|float|double|bool|boolean|decimal|uint|ulong|ushort|Integer|Long|Double|\\w+_t)';
const CAST = new RegExp(`(?<![\\p{L}\\p{N}_$)\\]>]\\s*)\\(\\s*${CAST_WORD}(?:\\s+${CAST_WORD})*\\s*\\)(?=\\s*\\()`, 'gu');
/** Chamada pelo nome: "fila.pop(", "lê(". */
const NAMED_CALL = /([\p{L}_$][\p{L}\p{N}_$.]*)\s*\(/gu;
/** Palavras que vêm antes de um parêntese sem chamar nada. */
const NOT_CALLED = /^(?:not|and|or|in|is|if|else|typeof|instanceof|sizeof)$/;
/** Chamada sem nome colado no parêntese: acoes[i](), (*compara)(a, b), acao?.() e proximo<int>(x). */
const UNNAMED_CALL = /(?:[)\]]|\?\.|[\p{L}\p{N}_$]\s*<[\p{L}\p{N}_$.,:*?[\]\s]*>+)\s*\(/u;
/** Template com função na frente, que também é chamada: consome`x`. */
const TAGGED = /[\p{L}\p{N}_$)\]]`/u;

/**
 * A parte pode ser avaliada pelo debugger sem efeito colateral: sem
 * atribuição, sem ++/--, sem new e só com chamadas que leem. Ela roda dentro
 * do programa do aluno, então na dúvida a resposta é não: o painel diz que não
 * dá para saber antes, em vez de mudar o resultado do programa.
 */
export function isSafe(part: string, pure?: RegExp): boolean {
  if (CODE_IN_TEXT.test(part)) return false;
  const bare = part.replace(STRINGS, '$1$1');
  if (TAGGED.test(bare)) return false;
  // Num texto interpolado há código: ele fica inteiro para ser examinado.
  const code = (INTERPOLATED.test(part) ? part : bare).replace(CAST, ' ');
  if (/\+\+|--|\b(?:new|del|delete|await|yield)\b/.test(code)) return false;
  if (code.replace(COMPARISON, ' ').includes('=')) return false;
  if (UNNAMED_CALL.test(code)) return false;
  // dict.get(chave) lê; get() sem argumento é o da queue.Queue do Python, que tira o item e espera por um.
  if (/\.get\s*\(\s*\)/.test(code)) return false;
  for (const m of code.matchAll(NAMED_CALL)) {
    const callee = m[1];
    if (NOT_CALLED.test(callee) || pure?.test(callee)) continue;
    const method = callee.includes('.') ? `.${callee.split('.').pop()}` : callee;
    if (!PURE_CALL.test(method) && !PURE_CALL.test(callee)) return false;
  }
  return true;
}

// Nomes com acento (números, posição): o \w e o \b só conhecem letras sem acento.
const INDEXED = new RegExp(`(${IDENT})\\s*\\[([^[\\]]+)\\]`, 'gu');
const ROW_LENGTH = new RegExp(
  `(?:${NAME_START}(?:len|count)\\s*\\(\\s*)(${IDENT})\\s*\\[([^[\\]]+)\\]\\s*\\)|(${IDENT})\\s*\\[([^[\\]]+)\\]\\s*\\.\\s*(?:(?:length|size)${NAME_END}(?!\\s*\\()|(?:size|len)\\s*\\(\\s*\\))`,
  'gu',
);
// len(v) do Python, count($v) do PHP, #v do Lua, v.size do Ruby e v.len() do Rust.
const LENGTH = new RegExp(`(?:${NAME_START}(?:len|count)\\s*\\(\\s*)(${IDENT})\\s*\\)|(?<![\\w.$])#(${IDENT})(?!\\s*[[.(])|(${IDENT})\\s*\\.\\s*(?:(?:length|size)${NAME_END}(?!\\s*\\()|(?:size|len)\\s*\\(\\s*\\))`, 'gu');
/** v.is_empty() do Rust. */
const EMPTY = new RegExp(`(${IDENT})\\s*\\.\\s*is_empty\\s*\\(\\s*\\)`, 'gu');
/** Um texto entre aspas, um nome ou o caminho até um campo: c.saldo, $this->saldo, @saldo. */
const TEXT_OR_NAME = new RegExp(`(["'\`])(?:\\\\.|(?!\\1).)*\\1|@?${IDENT}(?:(?:\\.|->)${IDENT})*`, 'gu');
/** O nome é de outra coisa: o campo em f(x).saldo, o membro em Cor::Azul. O 1..n do Ruby e o ...v do JavaScript são outra coisa. */
const MEMBER = /(?:(?<!\.)\.|->|::|@)\s*$/;

/** O valor de um campo simples, seguindo as setas: "self.dona.idade". undefined quando o caminho não acaba num valor. */
function fieldValue(path: string, called: boolean, s: Snapshot): string | undefined {
  const [root, ...names] = path.startsWith('@') ? ['self', ...path.split(/\.|->/)] : path.split(/\.|->/);
  let id = s.refs?.find((r) => r.name === root)?.ref;
  for (const [k, name] of names.entries()) {
    const field = id ? s.heap?.find((o) => o.id === id)?.fields.find((f) => f.name === name) : undefined;
    if (!field) return undefined;
    id = field.ref;
    if (id) continue;
    const rest = names.slice(k + 1);
    // "c.saldo()" chama um método: o campo de mesmo nome não é o resultado dele.
    if ((rest.length === 0 && called) || !field.value || field.value === '?') return undefined;
    return [field.value, ...rest].join('.');
  }
  return undefined;
}

/** O texto da parte com os valores conhecidos no lugar dos nomes: "numeros[j] > numeros[j + 1]" vira "5 > 1". */
export function substitute(part: string, s: Snapshot): string | undefined {
  const values = new Map<string, string>([
    ...s.pointers.map((p): [string, string] => [p.name, String(p.value)]),
    ...(s.scalars ?? []).map((v): [string, string] => [v.name, v.value]),
  ]);
  const lengths = new Map(s.arrays.map((a) => [a.name, a.length]));
  const arrays = new Map(s.arrays.map((a) => [a.name, a]));
  let changed = false;
  // O tamanho de uma linha da matriz vira o número: "j < grade[i].length" é "0 < 3", não "0 < [1, 2, 3].length".
  let out = part.replace(ROW_LENGTH, (whole, a?: string, ai?: string, b?: string, bi?: string) => {
    const arr = arrays.get((a ?? b) as string);
    const i = arr?.rows ? evalIndex((ai ?? bi) as string, s) : undefined;
    const row = i === undefined ? undefined : arr?.rows?.[i];
    if (!row) return whole;
    changed = true;
    return String(row.length);
  });
  out = out.replace(INDEXED, (whole, name: string, expr: string) => {
    const arr = arrays.get(name);
    const at = arr ? evalIndex(expr, s) : undefined;
    // A posição 1 de uma lista do Lua é a primeira.
    const i = at === undefined ? undefined : at - (arr?.first ?? 0);
    if (!arr || i === undefined || i < 0 || i >= arr.values.length) return whole;
    changed = true;
    return arr.values[i];
  });
  out = out.replace(LENGTH, (whole, a?: string, b?: string, c?: string) => {
    const n = lengths.get((a ?? b ?? c) as string);
    if (n === undefined) return whole;
    changed = true;
    return String(n);
  });
  out = out.replace(EMPTY, (whole, name: string) => {
    const n = lengths.get(name);
    if (n === undefined) return whole;
    changed = true;
    return String(n === 0);
  });
  out = out.replace(TEXT_OR_NAME, (token, _quote: string | undefined, offset: number, all: string) => {
    if (/^["'`]/.test(token) || MEMBER.test(all.slice(0, offset))) return token;
    const field = /[.@]|->/.test(token) ? fieldValue(token, /^\s*[([]/.test(all.slice(offset + token.length)), s) : undefined;
    const root = /^[^.@-]+/.exec(token)?.[0] ?? token;
    const value = field ?? values.get(root);
    if (value === undefined) return token;
    changed = true;
    return field ?? value + token.slice(root.length);
  });
  return changed && out !== part ? out : undefined;
}

/**
 * Junta os valores das partes como a linguagem faz, da esquerda para a
 * direita, com && antes de ||. undefined quando falta alguma parte decisiva.
 */
export function combine(values: (boolean | undefined)[], ops: ('&&' | '||')[]): boolean | undefined {
  // Grupos de && separados por ||.
  const groups: (boolean | undefined)[][] = [[values[0]]];
  ops.forEach((op, k) => (op === '||' ? groups.push([values[k + 1]]) : groups[groups.length - 1].push(values[k + 1])));
  let unknown = false;
  for (const g of groups) {
    if (g.some((v) => v === false)) continue;
    if (g.every((v) => v === true)) return true;
    unknown = true;
  }
  return unknown ? undefined : false;
}

/** Texto entre o "(" na posição open e o ")" que fecha ele. */
export function balanced(text: string, open: number): string | undefined {
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  return undefined;
}

/** Parte o texto nos separadores que estão fora de parênteses, colchetes e aspas. */
export function splitTop(text: string, seps: string[]): { parts: string[]; ops: string[] } {
  const parts: string[] = [];
  const ops: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth === 0) {
      const sep = seps.find((s) => text.startsWith(s, i));
      if (sep) {
        parts.push(text.slice(start, i));
        ops.push(sep);
        i += sep.length - 1;
        start = i + 1;
      }
    }
  }
  parts.push(text.slice(start));
  return { parts, ops };
}

/** "(i < n)" vira "i < n" quando os parênteses envolvem a parte inteira. */
function stripParens(part: string): string {
  if (part.startsWith('(') && balanced(part, 0)?.length === part.length - 2) return part.slice(1, -1).trim();
  return part;
}
