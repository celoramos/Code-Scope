import { cFunctions } from './cDeclarations';
import type { TypeNames } from './cTypes';
import type { Stopped } from './detour';
import { braceFunctions } from './functionAt';
import { IDENT, NAME_START, usesName } from './names';
import type { Snapshot } from './snapshot';
import { isThrough } from './through';

/*
 * Em C, o debugger mostra todas as variáveis da função desde a primeira
 * linha, mas a que é declarada mais abaixo ainda não recebeu valor: guarda o
 * lixo que estava na memória. Um ponteiro com lixo parece apontar para um
 * struct e desenharia um nó que não existe. Por isso a variável só entra no
 * painel depois que a linha que a declara roda.
 */

/** O que se sabe do passo anterior na mesma chamada: a linha em que ela estava e as variáveis que já apareciam. */
export interface Before {
  line?: number;
  names?: Iterable<string>;
  /** O comando em que a chamada estava parada, quando o debugger para em cada um da linha. */
  code?: string;
  /** Um passo levou de lá até aqui: nada rodou no meio sem o painel ver. */
  stepped?: boolean;
  /** Ela espera outra chamada terminar: se a linha é a mesma, ainda não acabou. */
  waiting?: boolean;
  /** A parada anterior, quando foi nesta mesma chamada. */
  stopped?: Stopped;
}

/**
 * Variáveis da função parada que ainda não têm valor: a declaração está na linha parada ou abaixo, ou não
 * põe valor nenhum ("int temp;") e a primeira linha que usa a variável ainda não rodou.
 */
export function notYetDeclared(source: string, line: number, names: string[], before: Before = {}, types?: TypeNames): Set<string> {
  // A função de dentro (lambda, método de classe local) vem com a linha mais perto.
  const fn = cFunctions(source, types)
    .filter((f) => f.start <= line && f.end >= line)
    .sort((a, b) => b.start - a.start)[0];
  const out = new Set<string>();
  if (!fn) return out;
  const had = new Set(before.names);
  const ran = (at: number) => before.line !== undefined && (before.waiting ? before.line > at : before.line >= at);
  for (const name of new Set(names)) {
    const all = fn.declarations.filter((d) => d.name === name);
    const around = all.filter((d) => d.from <= line && d.to >= line);
    // O bloco de dentro esconde o nome igual do de fora.
    const at = around.sort((a, b) => b.from - a.from || a.to - b.to)[0] ?? all.find((d) => d.line >= line);
    if (!at) continue;
    // O for volta para a própria linha a cada volta: ali a variável dele já existe.
    if (at.line > line || (at.line === line && !at.inFor)) out.add(name);
    else if (at.filledAt !== undefined && line <= at.filledAt && !had.has(name) && !ran(at.filledAt)) out.add(name);
  }
  return out;
}

/**
 * Ruby: toda variável do método já existe desde a primeira linha, valendo nil. A que o código só cita na
 * linha parada ou abaixo dela ainda não foi criada. braced é o texto com chaves (braced.ts). A função que
 * começa na própria linha (f = ->(x) { x + 1 }) está sendo criada, e o programa não está dentro dela.
 */
export function notYetAssigned(braced: string, line: number, names: string[]): Set<string> {
  const functions = braceFunctions(braced);
  const around = functions.filter((f) => f.start < line && f.end >= line).sort((a, b) => b.start - a.start)[0];
  const lines = braced.split('\n');
  const from = around?.start ?? 1;
  const before = lines
    .slice(from - 1, line - 1)
    // Outra função no meio do caminho tem as variáveis dela.
    .filter((_, i) => !functions.some((f) => f !== around && f.start <= from + i && f.end >= from + i && !(f.start <= line && f.end >= line)))
    .join('\n')
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$/gm, '');
  return new Set(names.filter((n) => !usesName(before, n)));
}

/** Variáveis que o cabeçalho de um for nesta linha cria. */
export function loopVariables(source: string, line: number): Set<string> {
  return new Set(cFunctions(source).flatMap((f) => f.declarations.filter((d) => d.inFor && d.line === line).map((d) => d.name)));
}

export const variableNames = (s: Snapshot): string[] => [...s.arrays, ...s.pointers, ...(s.scalars ?? []), ...(s.refs ?? []), ...(s.maps ?? [])].map((v) => v.name);

/** Tira as variáveis do passo, o que está no lugar para onde elas apontam (*p) e os objetos que só elas alcançavam. */
export function dropVariables(s: Snapshot, dropped: ReadonlySet<string>): void {
  if (dropped.size === 0) return;
  const names = { has: (n: string) => dropped.has(isThrough(n) ? n.replace(/^\*+/, '') : n) };
  const top = s.calls?.at(-1);
  if (top) {
    top.vars = top.vars.filter((v) => !names.has(v.name));
    if (top.args) top.args = top.args.filter((n) => !names.has(n));
  }
  const refs = (s.refs ?? []).filter((r) => names.has(r.name));
  s.arrays = s.arrays.filter((a) => !names.has(a.name));
  s.pointers = s.pointers.filter((p) => !names.has(p.name));
  if (s.scalars) s.scalars = s.scalars.filter((v) => !names.has(v.name));
  if (s.maps) s.maps = s.maps.filter((m) => !names.has(m.name));
  if (s.refs) s.refs = s.refs.filter((r) => !names.has(r.name));
  if (!s.heap || refs.length === 0) return;
  const reach = (roots: (string | null | undefined)[]) => {
    const byId = new Map(s.heap?.map((o) => [o.id, o]));
    const seen = new Set<string>();
    const stack = roots.filter((r): r is string => !!r);
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const f of byId.get(id)?.fields ?? []) if (f.ref) stack.push(f.ref);
    }
    return seen;
  };
  const kept = reach([...(s.refs ?? []).map((r) => r.ref), ...s.arrays.flatMap((a) => a.refs ?? [])]);
  const lost = reach(refs.map((r) => r.ref));
  s.heap = s.heap.filter((o) => kept.has(o.id) || !lost.has(o.id));
}

const FROM_LIBRARY = `['"](?!\\.)[^'"]+['"]`;
const REQUIRED = new RegExp(`\\b(?:const|let|var)\\s+(${IDENT})\\s*=\\s*require\\(\\s*${FROM_LIBRARY}\\s*\\)\\s*(?:[;,\\n]|$)`, 'gu');
const IMPORTED = new RegExp(`\\bimport\\s+(?:\\*\\s*as\\s+)?(${IDENT})\\s*(?:,[^;'"]*)?\\bfrom\\s*${FROM_LIBRARY}`, 'gu');
/** Módulo é um pacote de funções; um parâmetro chamado path, com os dados do aluno, não é. */
const FUNCTION_ENTRY = /^(?:async )?(?:ƒ|class\b)/;

/**
 * Dicionários do passo que são módulos de biblioteca do JavaScript (const fs = require('fs')): cem
 * funções do Node, e nenhum dado do programa. O arquivo do aluno (require('./grafo')) continua no painel.
 */
export function libraryModules(source: string, maps: Snapshot['maps'] = []): Set<string> {
  const names = new Set([...source.matchAll(REQUIRED), ...source.matchAll(IMPORTED)].map((m) => m[1]));
  return new Set(maps.filter((m) => names.has(m.name) && m.entries.some((e) => FUNCTION_ENTRY.test(e.value))).map((m) => m.name));
}

const LISTED = (list: string) =>
  list
    .replace(/[(){}\\\r\n]/g, ' ')
    .split(',')
    .map((p) => p.trim().split(/\s+as\s+|\s*:\s*/).pop() ?? '')
    .filter(Boolean);

/**
 * Funções e classes que o arquivo escreve ou importa: o painel mostra dados, e o código delas já está
 * no editor. Vale também para a decorada (@cache), que o debugger mostra como um objeto da biblioteca.
 */
export function definedFunctions(source: string, python: boolean): Set<string> {
  const all = (re: RegExp) => [...source.matchAll(re)].map((m) => m[1]);
  if (python) {
    return new Set([
      ...all(new RegExp(`^[ \\t]*(?:async\\s+)?(?:def|class)\\s+(${IDENT})`, 'gmu')),
      ...all(new RegExp(`${NAME_START}(${IDENT})\\s*(?::[^=\\n]+)?=\\s*lambda\\b`, 'gu')),
      ...all(/^[ \t]*from\s+\S+\s+import\s+(\([^)]*\)|.*)/gm).flatMap(LISTED),
      ...all(/^[ \t]*import\s+(.*)/gm).flatMap(LISTED),
    ]);
  }
  return new Set([
    ...all(new RegExp(`(?<![\\p{L}\\p{N}_$.])(?:function\\s*\\*?|class)\\s+(${IDENT})`, 'gu')),
    ...all(new RegExp(`(?<![\\p{L}\\p{N}_$.])(${IDENT})\\s*(?::[^=;\\n]+)?=\\s*(?:async\\s*)?(?:function\\b|class\\b|(?:\\((?:[^()]|\\([^()]*\\))*\\)|${IDENT})\\s*(?::[^=;\\n]+)?=>|->|(?:lambda|proc|Proc\\.new)\\b|(?:move\\s+)?\\|)`, 'gu')),
    // Go: dobro := func(n int) int { ... }
    ...all(new RegExp(`(?<![\\p{L}\\p{N}_$.])(${IDENT})\\s*:=\\s*func\\b`, 'gu')),
    ...all(new RegExp(`\\bvar\\s+(${IDENT})[^=\\n]*=\\s*func\\b`, 'gu')),
    ...all(/(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:await\s+)?(?:require|import)\s*\(/g).flatMap(LISTED),
    ...all(/\bimport\s*(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\b/g).flatMap(LISTED),
  ]);
}

/** Tira do passo as funções que o arquivo define; a guardada com outro nome (op = soma) fica. */
export function dropDefinitions(s: Snapshot, source: string, python: boolean): void {
  if (!s.scalars?.some((v) => v.callable || v.value.startsWith('<'))) return;
  const names = definedFunctions(source, python);
  s.scalars = s.scalars.filter((v) => !names.has(v.name) || !(v.callable || (python && v.value.startsWith('<'))));
}
