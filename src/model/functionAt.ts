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
  /** Há um yield ou um await entre o começo da função e a linha: ela já pode ter pausado. */
  pausesBefore: boolean;
  /** A função tem yield ou await em algum lugar. */
  pauses: boolean;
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
const PAUSE = /\b(?:yield|await)\b/;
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

/** As linhas com os textos e os comentários em branco, no mesmo lugar. */
const plainLines = (source: string) => source.split(/\r?\n/).map((l) => l.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$/g, (s) => ' '.repeat(s.length)));

let last: { source: string; plain: string[]; functions: BraceFunction[] } | undefined;

/** As linhas que braceFunctions já preparou. */
function plainOf(source: string): string[] {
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

/** O que está entre as chaves. */
function bodyText(source: string, f: BraceFunction): string {
  const lines = plainOf(source).slice(f.open - 1, f.end);
  lines.push((lines.pop() ?? '').slice(0, f.to));
  return [lines[0].slice(f.from + 1), ...lines.slice(1)].join('\n');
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
      pausesBefore: PAUSE.test(lines.slice(f.open, line - 1).join('\n')),
      pauses: PAUSE.test(lines.slice(f.start - 1, f.end).join('\n')),
    };
  }
  return undefined;
}

/** Primeira linha com código a partir de uma linha (de 1). */
function firstCode(lines: string[], from: number): number | undefined {
  for (let i = from; i <= lines.length; i++) if (/\S/.test(lines[i - 1]) && !/^\s*(?:\/\/|#|\*|\/\*)/.test(lines[i - 1])) return i;
  return undefined;
}

const withoutDefaults = (params: string) => params.replace(/=(?!>)[^,)]*/g, '');

function pythonFunctionAt(source: string, line: number, name: string): FunctionPlace | undefined {
  const lines = source.split(/\r?\n/);
  const indent = (s: string) => /^\s*/.exec(s)?.[0].length ?? 0;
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
    return {
      start: i + 1,
      body,
      params: withoutDefaults(head.slice(Math.max(0, head.indexOf('(')))),
      text: lines.slice(open + 1, end).join('\n'),
      ...(m[1] === 'class' ? { classBody: true as const } : {}),
      pausesBefore: PAUSE.test(lines.slice(open + 1, line - 1).join('\n')),
      pauses: PAUSE.test(lines.slice(open + 1, end).join('\n')),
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
    .map((m): FunctionPlace => ({ start: at.line, column: m.index + 1, body: at.line, params: withoutDefaults(m[1]), text: text.slice(m.index + m[0].length), pausesBefore: false, pauses: false }))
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
  const text = bodyText(source, f);
  return {
    start: f.start,
    ...(f.start === f.end ? { column: f.from + 1 } : {}),
    body: firstCode(lines, f.open + 1) ?? f.open,
    params: withoutDefaults(params),
    text,
    pausesBefore: PAUSE.test(lines.slice(f.open, line - 1).join('\n')),
    pauses: PAUSE.test(text),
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
