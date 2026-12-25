/*
 * A função em que uma chamada está, achada no código pelo nome e pela linha. O nome que o
 * debugger dá não basta: duas classes têm __init__, e o Java tem busca(v, x) e busca(v, x, i).
 * É leitura de texto: na dúvida devolve undefined, e quem chama compara só os nomes.
 */

import { NAME_END, NAME_START, usesName } from './names';

export interface FunctionPlace {
  /** Linha do cabeçalho. */
  start: number;
  /** Primeira linha do corpo. */
  body: number;
  /** Texto dos parâmetros, sem os valores padrão. */
  params: string;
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
}

// O if pode ser um valor: x = if (a > b) { do Ruby, let x = match f(y) { do Rust.
const CONTROL = /^\s*(?:\}\s*)?(?:[^(){}]*=\s*|return\s+)?(?:else\s*)?(?:if|for|while|switch|catch|try|do|else|synchronized|foreach|using|lock|unless|until|loop|match|unsafe)\b/;
const FUNCTION_HEADER = /(?:\)\s*(?:throws\s+[\w.,\s]+|const|noexcept|override|final|async\*?|sync\*|:\s*[\w<>[\]|.,?\\&\s]+)*\s*$|=>\s*$|^\s*(?:func\b|(?:pub(?:\([^)]*\))?\s+)?(?:(?:const|async|unsafe)\s+)*fn\b))/;
const PAUSE = /\b(?:yield|await)\b/;
/** Linhas de um cabeçalho quebrado em várias. */
const MAX_HEADER = 12;

const count = (text: string, ch: string) => text.split(ch).length - 1;

let last: { source: string; functions: BraceFunction[] } | undefined;

/** Funções de uma linguagem de chaves, na ordem em que fecham (a de dentro antes da de fora). */
export function braceFunctions(source: string): BraceFunction[] {
  // A mesma parada pergunta por várias linhas do mesmo arquivo.
  if (last?.source === source) return last.functions;
  const clean = source.split(/\r?\n/).map((l) => l.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$/g, ''));
  const functions: BraceFunction[] = [];
  const open: { start: number; line: number; header: string; isFunction: boolean }[] = [];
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
        open.push({ start: start + 1, line: i + 1, header, isFunction: FUNCTION_HEADER.test(header) && !CONTROL.test(header) });
      } else if (text[c] === '}') {
        const block = open.pop();
        if (block?.isFunction) functions.push({ start: block.start, open: block.line, end: i + 1, header: block.header });
      }
    }
  }
  last = { source, functions };
  return functions;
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
    if (/=>\s*$/.test(f.header) && !new RegExp(`${NAME_START}${escape(plain)}\\s*[=:]`, 'u').test(f.header) && call.test(f.header)) continue;
    const lines = source.split(/\r?\n/);
    const paren = f.header.indexOf('(', Math.max(0, f.header.search(named)));
    return {
      start: f.start,
      body: firstCode(lines, f.open + 1) ?? f.open,
      params: withoutDefaults(paren < 0 ? f.header : f.header.slice(paren)),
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

/** O nome é um dos parâmetros? "int v[], int n" tem v e n; "{ x, y }" tem x e y. */
export function isParameter(place: FunctionPlace, name: string): boolean {
  return usesName(place.params, name);
}

/** Posição do parâmetro no cabeçalho, para listar os valores na ordem em que o aluno escreveu. */
export function parameterOrder(place: FunctionPlace, name: string): number {
  return place.params.search(new RegExp(`${NAME_START}${escape(name)}${NAME_END}`, 'u'));
}
