/*
 * A função em que uma chamada está, achada no código pelo nome e pela linha. O nome que o
 * debugger dá não basta: duas classes têm __init__, e o Java tem busca(v, x) e busca(v, x, i).
 * É leitura de texto: na dúvida devolve undefined, e quem chama compara só os nomes.
 */

import { IDENT, NAME_END, NAME_START, usesName } from './names';

export interface FunctionPlace {
  /** Linha do cabeçalho. */
  start: number;
  /** Coluna da função que cabe numa linha: v.filter(x => x > 1).map(x => x * 2) tem duas. */
  column?: number;
  /** Primeira linha do corpo. */
  body: number;
  /** Texto dos parâmetros, sem os valores padrão. */
  params: string;
  /** O código dela, sem o cabeçalho. */
  text: string;
  /** Corpo de uma class do Python, que roda uma vez, quando a classe é definida. */
  classBody?: true;
  /** async def do Python. */
  async?: true;
  pauses: Pauses;
}

export type Pause = 'yield' | 'await';

/** Onde um código pausa, visto de uma linha dele. Não conta o que está numa função de dentro, num texto ou num comentário. */
export interface Pauses {
  /** Acima da linha: ele já pausou. */
  before?: Pause;
  /** No comando da linha. */
  here?: Pause;
  /** Sem o before: ele pode ter pausado numa volta de antes do laço em que a linha está, ou num yield from acima dela. */
  maybe?: Pause;
  /** Da linha em diante, com as voltas que ainda faltam do laço. */
  ahead?: Pause;
  /** O comando da linha não pausa: prende a thread ali até uma tarefa acabar (o .Result e o .Wait() do C#). */
  holds?: true;
}

export interface BraceFunction {
  /** Linha onde o cabeçalho começa, a partir de 1. */
  start: number;
  /** Linha da chave que abre. */
  open: number;
  end: number;
  header: string;
  /** Posição das chaves nas linhas delas, a partir de 0. */
  from: number;
  to: number;
  /** Os parâmetros de uma função sem nome: a lambda, a arrow, o func do Go. */
  unnamed?: string;
}

// O if pode ser um valor: x = if (a > b) { do Ruby, let x = match f(y) { do Rust.
const CONTROL = /^\s*(?:\}\s*)?(?:[^(){}]*=\s*|return\s+)?(?:else\s*)?(?:if|for|while|switch|catch|try|do|else|synchronized|foreach|using|lock|unless|until|loop|match|unsafe)\b/;
const FUNCTION_HEADER = /(?:\)\s*(?:throws\s+[\w.,\s]+|const|noexcept|override|final|async\*?|sync\*|:\s*[\w<>[\]|.,?\\&\s]+)*\s*$|=>\s*$|^\s*(?:func\b|(?:pub(?:\([^)]*\))?\s+)?(?:(?:const|async|unsafe)\s+)*fn\b))/;
const LOOP = /\b(?:for|foreach|while|do|loop|until|repeat)\b/;
/** Linhas de um cabeçalho quebrado em várias. */
const MAX_HEADER = 12;

const PARAMS = '\\((?:[^()]|\\([^()]*\\))*\\)';
/** O fim do cabeçalho de uma função sem nome, com os parâmetros no grupo. */
const UNNAMED = [
  // (a, b) => {   async (a: number): number => {   n -> {
  new RegExp(`(?:(?<![\\p{L}\\p{N}_$])|\\basync)(${PARAMS})\\s*(?::[^=()]*)?(?:=>|->)$`, 'u'),
  new RegExp(`${NAME_START}(${IDENT})\\s*(?:=>|->)$`, 'u'),
  // function (a) use ($soma): int {   delegate (int n) {
  new RegExp(`\\b(?:function\\s*\\*?|delegate)\\s*(${PARAMS})\\s*(?:use\\s*\\([^()]*\\)\\s*)?(?::[^(){}]*)?$`, 'u'),
  // func(i, j int) bool {
  new RegExp(`\\bfunc(${PARAMS})\\s*(?:[^\\s(){][^(){]*|${PARAMS})?$`, 'u'),
  // |n| {   move |a, b| -> i32 {
  new RegExp(`(?:^|[(,=]|\\bmove)\\s*\\|([^|]*)\\|\\s*(?:->[^{}]*)?$`, 'u'),
  // [&](int a, int b) mutable -> bool {
  new RegExp(`(?<![\\p{L}\\p{N}_$\\])])\\[[^[\\]]*\\]\\s*(${PARAMS})[\\w\\s]*(?:->[^{}]*)?$`, 'u'),
  // (n) {   do Dart, dentro de uma chamada ou depois de um =
  new RegExp(`(?:^|[(,=:?]|\\breturn)\\s*(${PARAMS})\\s*(?:async\\*?|sync\\*)?$`, 'u'),
];
/** func contador() func() int {: a do fim é o tipo do que ela devolve. */
const NAMED_GO = /^\s*func\s+(?:\([^()]*\)\s*)?[\p{L}_]/u;
/** f = () => {   return () => { */
const NOT_ARM = /(?<![=!<>])=(?![=>])|\breturn\b/;

const count = (text: string, ch: string) => text.split(ch).length - 1;
/** Nenhum parêntese do cabeçalho ficou aberto: em "if (v.some(x => {", a chave é da função, e não do if. */
const closed = (header: string) => count(header, '(') === count(header, ')');

/** O ramo de um match do Rust ou de um switch do Java também usa a seta: "None => {", "case 1 -> {". */
const isArm = (header: string, parent = '') => /\b(?:match|switch)\b/.test(parent) && /[=-]>\s*$/.test(header) && closed(header) && !NOT_ARM.test(header);

/** Os parâmetros, quando o cabeçalho é de uma função sem nome. */
function unnamedParams(header: string): string | undefined {
  const text = header.trimEnd();
  if ((CONTROL.test(text) && closed(text)) || NAMED_GO.test(text)) return undefined;
  for (const form of UNNAMED) {
    const params = form.exec(text)?.[1];
    if (params !== undefined) return params;
  }
  return undefined;
}

/** Espaços no lugar de um texto. O await da conta que está dentro dele, "{await busca(1)}", continua lá: ele pausa. */
function blank(text: string): string {
  if (!text.includes('await')) return ' '.repeat(text.length);
  const parts = text.split(/(\{[^{}]*\bawait\b[^{}]*\})/);
  return parts.map((part, k) => (k % 2 ? part.replace(/\bawait\b|[^]/g, (s) => (s === 'await' ? s : ' ')) : ' '.repeat(part.length))).join('');
}

/** As linhas com os textos e os comentários em branco, no mesmo lugar. */
const plainLines = (source: string) => source.split(/\r?\n/).map((l) => l.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$/g, blank));

let last: { source: string; plain: string[]; functions: BraceFunction[] } | undefined;

/** Só pelas palavras, para quem não achou a função no código. O yield break do C# não pausa: acaba com a função. */
export const pauseIn = (code: string): Pause | undefined => /\b(yield(?!\s+break\b)|await)\b/.exec(code)?.[1] as Pause | undefined;

/** yield from conta(), yield* conta(): se a outra não entregar nada, esta nem pausa. */
const DELEGATES = /\byield\s*(?:from\b|\*)/g;

/** string.Join(", ", v) não espera ninguém; thread.Join() espera. */
const HOLDS = /\.(?:Result(?![\p{L}\p{N}_]|\s*\(|\s*=(?!=))|Wait(?:All|Any)?\s*\(|GetResult\s*\(|Join\s*\(\s*\))/u;

/** Onde o corpo pausa, visto da linha k dele. body já vem sem os textos, os comentários e as funções de dentro. */
function pausesAt(body: string[], k: number, python: boolean): Pauses {
  const holding = !python && body.some((l) => HOLDS.test(l));
  if (!holding && !body.some(pauseIn)) return {};
  // No cabeçalho, a função ainda não começou.
  const [from, to] = statementAt(body, Math.max(0, k));
  const holds = holding && HOLDS.test(body.slice(from, to + 1).join(' '));
  const [start, end] = loopsIn(body, python).filter(([a, b]) => a <= from && from <= b).sort(([a], [b]) => a - b)[0] ?? [from, from - 1];
  // O gerador async tem os dois: o yield é o que faz dele um gerador.
  const pause = (lines: string[]): Pause | undefined => (lines.some((l) => /\byield\b(?!\s+break\b)/.test(l)) ? 'yield' : lines.some(pauseIn) ? 'await' : undefined);
  const above = body.slice(0, from);
  const before = pause(above.map((l) => l.replace(DELEGATES, '')));
  const found = { before, here: pause(body.slice(from, to + 1)), maybe: before ? undefined : pause([...above, ...body.slice(start, end + 1)]), ahead: pause(body.slice(start)) };
  return { ...Object.fromEntries(Object.entries(found).filter(([, p]) => p)), ...(holds ? { holds } : {}) };
}

const balance = (code: string) => count(code, '(') + count(code, '[') - count(code, ')') - count(code, ']');

/** Primeira e última linha do comando que passa pela linha k: await gather(a, b) pode ocupar várias. */
function statementAt(body: string[], k: number): [number, number] {
  let from = k;
  for (let i = k - 1, open = 0; i >= 0 && k - i <= MAX_HEADER; i--) {
    open += balance(body[i]);
    if (open <= 0) continue;
    from = i;
    open = 0;
  }
  let to = from;
  for (let open = balance(body[from] ?? ''); to < body.length - 1 && to - k < MAX_HEADER && (open > 0 || to < k); open += balance(body[to])) to++;
  return [from, to];
}

/** Os laços de um corpo: a linha do cabeçalho e a última de cada um. */
function loopsIn(body: string[], python: boolean): [number, number][] {
  const loops: [number, number][] = [];
  /** Linha do cabeçalho de cada chave aberta, quando ela é de um laço. */
  const open: (number | undefined)[] = [];
  for (const [i, text] of body.entries()) {
    if (python) {
      if (!/^\s*(?:await\s+)?(?:for|while)\b/.test(text)) continue;
      let end = i;
      while (end + 1 < body.length && (!body[end + 1].trim() || indentOf(body[end + 1]) > indentOf(text))) end++;
      loops.push([i, end]);
      continue;
    }
    // for (...) sem chaves: o corpo está na mesma linha ou na de baixo.
    if (LOOP.test(text) && !/[{}]/.test(text)) loops.push([i, /;\s*$/.test(text) ? i : i + 1]);
    for (let c = 0; c < text.length; c++) {
      if (text[c] === '{') {
        // A chave sozinha na linha é do cabeçalho de cima.
        let at = i;
        if (!text.slice(0, c).trim()) while (at > 0 && !body[--at].trim());
        open.push(LOOP.test(body[at]) ? at : undefined);
      } else if (text[c] === '}') {
        const at = open.pop();
        if (at !== undefined) loops.push([at, i]);
      }
    }
  }
  return loops;
}

const indentOf = (s: string) => /^\s*/.exec(s)?.[0].length ?? 0;

/** As linhas de um trecho com chaves, sem o que está dentro das funções de dentro dele. */
function withoutInner(lines: string[], from: number, functions: BraceFunction[]): string[] {
  const own = [...lines];
  for (const f of functions)
    for (let i = Math.max(f.open - from, 0); i <= f.end - from && i < own.length; i++) {
      const [start, end] = [i === f.open - from ? f.from + 1 : 0, i === f.end - from ? f.to : own[i].length];
      own[i] = own[i].slice(0, start) + ' '.repeat(Math.max(0, end - start)) + own[i].slice(end);
    }
  return own.map((l) => withoutArrows(l.replace(/`(?:[^`\\]|\\.)*`/g, blank)));
}

/** ids.forEach(async (id) => await busca(id)): o await é da arrow, e não de quem chamou o forEach. */
function withoutArrows(line: string): string {
  let out = line;
  for (const m of line.includes('=>') ? [...line.matchAll(ARROW('=>'))].reverse() : []) {
    let end = m.index + m[0].length;
    for (let open = 0; end < out.length; end++) {
      if (/[([{]/.test(out[end])) open++;
      else if (/[)\]}]/.test(out[end]) && open-- === 0) break;
      else if (/[,;]/.test(out[end]) && open === 0) break;
    }
    out = `${out.slice(0, m.index + m[0].length)} ${out.slice(end)}`;
  }
  return out;
}

/** Textos e comentários do Python. O segundo grupo são as aspas do texto que continua nas linhas de baixo. */
const PYTHON_TEXT = /("""|''')[^]*?\1|("""|''')[^]*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#.*$/g;

/** As linhas do Python com os textos e os comentários em branco, no mesmo lugar. */
export function plainPython(lines: readonly string[]): string[] {
  let quotes = '';
  return lines.map((l) => {
    const end = quotes ? l.indexOf(quotes) : 0;
    if (end < 0) return '';
    const rest = quotes ? ' '.repeat(end + 3) + l.slice(end + 3) : l;
    quotes = '';
    return rest.replace(PYTHON_TEXT, (s: string, _closed?: string, opened = '') => {
      quotes = opened || quotes;
      return blank(s);
    });
  });
}

/** O corpo de uma def, sem os textos, os comentários e as funções e classes de dentro. */
function ownPython(lines: string[]): string[] {
  let inner = Infinity;
  return plainPython(lines).map((code) => {
    if (!code.trim() || indentOf(code) > inner) return '';
    inner = /^\s*(?:async\s+)?(?:def|class)\b/.test(code) ? indentOf(code) : Infinity;
    // O async for e o async with esperam sem escrever a palavra.
    return code.replace(/\basync(?=\s+(?:for|with)\b)/g, 'await');
  });
}

/** As linhas que braceFunctions já preparou, com os textos e os comentários em branco. */
export function plainOf(source: string): string[] {
  braceFunctions(source);
  return last?.plain ?? [];
}

/** Funções de uma linguagem de chaves, na ordem em que fecham (a de dentro antes da de fora). */
export function braceFunctions(source: string): BraceFunction[] {
  // A mesma parada pergunta por várias linhas do mesmo arquivo.
  if (last?.source === source) return last.functions;
  const clean = plainLines(source);
  const functions: BraceFunction[] = [];
  const open: { start: number; line: number; column: number; header: string; unnamed?: string; isFunction: boolean }[] = [];
  for (let i = 0; i < clean.length; i++) {
    const text = clean[i];
    for (let c = 0; c < text.length; c++) {
      if (text[c] === '{') {
        let header = text.slice(0, c);
        let start = i;
        // Chave sozinha na linha de baixo ("void ordena(int v[], int n)\n{"), o jeito de muito livro de C.
        if (!header.trim()) {
          let prev = i - 1;
          while (prev >= 0 && !clean[prev].trim()) prev--;
          if (prev >= 0) {
            header = clean[prev];
            start = prev;
          }
        }
        // Cabeçalho quebrado em linhas: volta até abrir o parêntese que fecha aqui.
        for (let k = 0; k < MAX_HEADER && start > 0 && count(header, ')') > count(header, '('); k++) header = `${clean[--start]} ${header}`;
        const arm = isArm(header, open.at(-1)?.header);
        const unnamed = arm ? undefined : unnamedParams(header);
        open.push({ start: start + 1, line: i + 1, column: c, header, unnamed, isFunction: unnamed !== undefined || (!arm && FUNCTION_HEADER.test(header) && !CONTROL.test(header)) });
      } else if (text[c] === '}') {
        const block = open.pop();
        if (block?.isFunction) functions.push({ start: block.start, open: block.line, end: i + 1, header: block.header, from: block.column, to: c, ...(block.unnamed === undefined ? {} : { unnamed: block.unnamed }) });
      }
    }
  }
  last = { source, plain: clean, functions };
  return functions;
}

/** O que está entre as chaves. As colunas da primeira linha continuam no lugar. */
function bodyLines(source: string, f: BraceFunction): string[] {
  const lines = plainOf(source).slice(f.open - 1, f.end);
  lines.push((lines.pop() ?? '').slice(0, f.to));
  return [' '.repeat(f.from + 1) + lines[0].slice(f.from + 1), ...lines.slice(1)];
}

const bodyText = (source: string, f: BraceFunction) => bodyLines(source, f).join('\n');

function bracePauses(source: string, f: BraceFunction, line: number): Pauses {
  const inner = braceFunctions(source).filter((g) => g !== f && (g.open > f.open || (g.open === f.open && g.from > f.from)) && (g.end < f.end || (g.end === f.end && g.to < f.to)));
  return pausesAt(withoutInner(bodyLines(source, f), f.open, inner), line - f.open, false);
}

/** O mesmo para o código de fora das funções, que também pausa no JavaScript e no C#. */
export function filePauses(source: string, line: number): Pauses {
  return /\bawait\b/.test(source) || HOLDS.test(source) ? pausesAt(withoutInner(plainOf(source), 1, braceFunctions(source)), line - 1, false) : {};
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function braceFunctionAt(source: string, line: number, name: string): FunctionPlace | undefined {
  const plain = name.replace(/^new\s+/, '');
  // "fat(", "fat = (n) =>", "fat: function (n)"; o construtor do JavaScript aparece com o nome da classe.
  const named = new RegExp(`${NAME_START}${escape(plain)}\\s*(?:<[^>]*>\\s*)?\\(|${NAME_START}${escape(plain)}\\s*[=:]\\s*(?:async\\b|function\\b|\\(|[\\p{L}_$])|${NAME_START}constructor\\s*\\(`, 'u');
  const call = new RegExp(`${NAME_START}${escape(plain)}\\s*\\(`, 'u');
  for (const f of braceFunctions(source)) {
    if (line < f.start || line > f.end || !named.test(f.header)) continue;
    // "resolve(x, () => {": a arrow está dentro de uma chamada, e não é a função resolve.
    if (f.unnamed !== undefined && !new RegExp(`${NAME_START}${escape(plain)}\\s*[=:]`, 'u').test(f.header) && call.test(f.header)) continue;
    const lines = source.split(/\r?\n/);
    const paren = f.header.indexOf('(', Math.max(0, f.header.search(named)));
    return {
      start: f.start,
      body: firstCode(lines, f.open + 1) ?? f.open,
      params: withoutDefaults(paren < 0 ? f.header : f.header.slice(paren)),
      text: bodyText(source, f),
      pauses: bracePauses(source, f, line),
    };
  }
  return undefined;
}

/** Primeira linha com código a partir de uma linha (de 1). */
function firstCode(lines: string[], from: number): number | undefined {
  for (let i = from; i <= lines.length; i++) if (/\S/.test(lines[i - 1]) && !/^\s*(?:\/\/|#|\*(?=[\s/]|$)|\/\*)/.test(lines[i - 1])) return i;
  return undefined;
}

const withoutDefaults = (params: string) => params.replace(/=(?!>)[^,)]*/g, '');

function pythonFunctionAt(source: string, line: number, name: string): FunctionPlace | undefined {
  const lines = source.split(/\r?\n/);
  const indent = indentOf;
  const header = new RegExp(`^\\s*(?:async\\s+)?(def|class)\\s+${escape(name)}${NAME_END}`, 'u');
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = header.exec(lines[i]);
    if (!m) continue;
    // Uma def mais funda que a linha parada é outra função, já fechada.
    if (i !== line - 1 && indent(lines[i]) >= indent(lines[line - 1] ?? '')) continue;
    let head = lines[i];
    let open = i;
    while (open - i < MAX_HEADER && open + 1 < lines.length && count(head, '(') > count(head, ')')) head += ` ${lines[++open]}`;
    let end = open + 1;
    while (end < lines.length && (lines[end].trim() === '' || indent(lines[end]) > indent(lines[i]))) end++;
    let body = firstCode(lines, open + 2) ?? open + 1;
    const doc = /^\s*[rRuU]?("""|''')/.exec(lines[body - 1] ?? '');
    if (doc) {
      // A docstring não é uma parada do debugger.
      while (body < end && !(lines[body - 1].trim().length > 3 && lines[body - 1].trimEnd().endsWith(doc[1]))) body++;
      body = firstCode(lines, body + 1) ?? body;
    }
    // Nem o global e o nonlocal.
    while (body < end && /^\s*(?:global|nonlocal)\b/.test(lines[body - 1])) body = firstCode(lines, body + 1) ?? end;
    return {
      start: i + 1,
      body,
      params: withoutDefaults(head.slice(Math.max(0, head.indexOf('(')))),
      text: lines.slice(open + 1, end).join('\n'),
      ...(m[1] === 'class' ? { classBody: true as const } : {}),
      ...(/^\s*async\b/.test(lines[i]) ? { async: true as const } : {}),
      pauses: pausesAt(ownPython(lines.slice(open + 1, end)), line - open - 2, true),
    };
  }
  return undefined;
}

export function functionAt(source: string, line: number, name: string, python: boolean): FunctionPlace | undefined {
  return python ? pythonFunctionAt(source, line, name) : braceFunctionAt(source, line, name);
}

/** Antes da função que é só uma expressão. Sem isto, "int soma(int a) => a" e o ramo "Circulo c => c.raio" também seriam uma. */
const BEFORE = '(?<=(?:^|[(,=:?>]|\\b(?:return|async|static))\\s*)';
const ARROW = (arrow: string) => new RegExp(`${BEFORE}(${PARAMS}|${IDENT})\\s*${arrow}(?!\\s*(?:\\{|$))`, 'gu');
/** A função que é só uma expressão, com os parâmetros no grupo. */
const INLINE: Record<string, RegExp> = {
  python: /\blambda\b([^:]*):/g,
  java: ARROW('->'),
  javascript: ARROW('=>'),
  csharp: ARROW('=>'),
  dart: ARROW('=>'),
  php: new RegExp(`\\bfn\\s*(${PARAMS})\\s*(?::[^=()]*)?=>`, 'gu'),
  rust: /(?<=(?:[(,=]|\bmove)\s*)\|([^|]*)\|(?!\s*(?:\{|->|$))/g,
};

/** Nestas, as variáveis de fora que a função usa vêm em outro escopo: o que está nas locais é dela. */
const OWN_SCOPE = new Set(['javascript', 'lua']);

/**
 * A função sem nome em que uma chamada está. Na linha do cabeçalho, quem está parado pode ser ela ou quem a
 * cria: decide quem tem os parâmetros que o debugger mostra (own).
 */
export function unnamedAt(source: string, at: { line: number; column?: number }, own: ReadonlySet<string>, language: string): FunctionPlace | undefined {
  const python = language === 'python';
  const text = (python ? source.split(/\r?\n/) : plainOf(source))[at.line - 1] ?? '';
  // Sem a coluna, vários debuggers mandam 0 ou 1.
  const column = at.column && at.column > 1 ? at.column : Infinity;
  // As que podem ser, da mais de dentro para a mais de fora.
  const places = [...text.matchAll(INLINE[language] ?? /(?!)/g)]
    .filter((m) => m.index < column)
    .map((m): FunctionPlace => {
      const body = text.slice(m.index + m[0].length);
      return { start: at.line, column: m.index + 1, body: at.line, params: withoutDefaults(m[1]), text: body, pauses: pausesAt([withoutArrows(body)], 0, python) };
    })
    .reverse();
  /** A que tem a linha no meio dela: só perde para as de dentro. */
  let around: FunctionPlace | undefined;
  for (const f of python ? [] : braceFunctions(source)) {
    if (at.line < f.start || at.line > f.end || (f.start === f.end && column > f.to + 1)) continue;
    if (f.unnamed === undefined) break;
    const place = unnamedPlace(source, f, at.line, f.unnamed);
    places.push(place);
    if (at.line === f.start || at.line === f.end) continue;
    around = place;
    break;
  }
  const mine = places.findIndex((p) => [...own].some((name) => isParameter(p, name)));
  const empty = places.filter((p) => !/[\p{L}$]/u.test(p.params));
  if (mine >= 0) return OWN_SCOPE.has(language) || !empty.some((p) => places.indexOf(p) < mine) ? places[mine] : undefined;
  return empty.length > 0 ? (empty.length === 1 ? empty[0] : undefined) : around;
}

function unnamedPlace(source: string, f: BraceFunction, line: number, params: string): FunctionPlace {
  const lines = source.split(/\r?\n/);
  return {
    start: f.start,
    ...(f.start === f.end ? { column: f.from + 1 } : {}),
    body: firstCode(lines, f.open + 1) ?? f.open,
    params: withoutDefaults(params),
    text: bodyText(source, f),
    pauses: bracePauses(source, f, line),
  };
}

/**
 * O código da função pode mudar este parâmetro? Com aliases (C++ e PHP), a função que o recebe também pode. É leitura
 * de texto: na dúvida, pode.
 */
export function mayChange({ text }: FunctionPlace, name: string, aliases: boolean): boolean {
  const n = `${NAME_START}${escape(name)}${NAME_END}`;
  const forms = [
    // n = 2   n += 2   if let Some(n) = x   e o v.map(n => n * 2), que esconde o de fora
    String.raw`${n}[\s)]*(?:[-+*/%&|^.?:]{0,3}|~/|<<|>>>?)=(?!=)`,
    // n, m = m, n   (n, m) = (m, n)
    String.raw`(?:^|[;{])\s*\(?[^=;\n(]*?${n}\s*,[^=;\n(]*=(?!=)`,
    // [n, m] = [m, n]   { n } = obj, mas não v[n] = 2
    String.raw`(?<![\p{L}\p{N}_$\])])[[{][^[\]{}=;]*${n}[^[\]{}=;]*[\]}]\s*=(?!=)`,
    String.raw`\blet\s+(?:mut\s+)?${n}\s*:`,
    String.raw`${n}\s*(?:\+\+|--)|(?:\+\+|--)\s*${n}`,
    // &n do C e do Go, ref n do C#
    String.raw`(?<!&)&\s*(?:mut\s+)?${n}|\b(?:ref|out)\s+${n}`,
    // for n in v   for (int n : v)   except Erro as n   foreach ($v as $k => $n)
    String.raw`\bfor(?:each)?\b(?:(?!\b(?:in|of)\b)[^\n;])*${n}[^\n;]*?\b(?:in|of)\b|\bfor\s*\([^;:)\n]*${n}\s*:(?!:)`,
    String.raw`\bas\s+(?:[$\w]+\s*=>\s*)?${n}`,
  ];
  if (aliases) forms.push(String.raw`[(,]\s*${n}\s*[,)]|>>\s*${n}`);
  return new RegExp(forms.join('|'), 'mu').test(text);
}

/** O nome é um dos parâmetros? "int v[], int n" tem v e n; "{ x, y }" tem x e y. */
export function isParameter(place: FunctionPlace, name: string): boolean {
  return usesName(place.params, name);
}

/** Posição do parâmetro no cabeçalho, para listar os valores na ordem em que o aluno escreveu. */
export function parameterOrder(place: FunctionPlace, name: string): number {
  return place.params.search(new RegExp(`${NAME_START}${escape(name)}${NAME_END}`, 'u'));
}
