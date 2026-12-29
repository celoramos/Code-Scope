import type { Snapshot } from './snapshot';

/**
 * Lê o código da linha para saber que posição de um array ela usa. Só o
 * que dá para calcular sem rodar o programa: números, inteiros do snapshot,
 * "+", "-", "*", "/" e o tamanho de um array (arr.length, len(arr),
 * arr.size(), #arr). Qualquer outra coisa devolve undefined.
 */

export interface IndexAccess {
  array: string;
  /** O texto entre os colchetes, como está no código. */
  expr: string;
  /** A posição a partir de 0, como no desenho: no Lua, v[1] é a 0. */
  index?: number;
}

/** "notas[i + 1]" e "grade[i][j]" (só o primeiro nível) na linha. */
export function indexAccesses(code: string | undefined, snapshot: Snapshot): IndexAccess[] {
  if (!code) return [];
  const firsts = new Map(snapshot.arrays.map((a) => [a.name, a.first ?? 0]));
  const out: IndexAccess[] = [];
  for (const m of stripStrings(code).matchAll(/([\p{L}_$][\p{L}\p{N}_$]*)\s*\[([^[\]]+)\]/gu)) {
    const first = firsts.get(m[1]);
    if (first === undefined) continue;
    const at = evalIndex(m[2], snapshot);
    out.push({ array: m[1], expr: m[2].trim(), index: at === undefined ? undefined : at - first });
  }
  return out;
}

/** Valor de uma expressão de índice simples, ou undefined se não der para saber. */
export function evalIndex(expr: string, snapshot: Snapshot): number | undefined {
  const values = new Map(snapshot.pointers.map((p) => [p.name, p.value]));
  const lengths = new Map(snapshot.arrays.map((a) => [a.name, a.length]));
  const text = expr
    .trim()
    // Divisão inteira do Python; em JavaScript "//" seria comentário.
    .replace(/~?\/\/?/g, '/')
    .replace(/\bMath\s*\.\s*floor\b/g, '')
    // Tamanho de coleção em cada linguagem: len(v), count($v), #v, v.length, v.size(), v.len().
    .replace(/#([\p{L}_][\p{L}\p{N}_]*)/gu, (_, n: string) => String(lengths.get(n) ?? 'NaN'))
    .replace(/\b(?:len|count|sizeof)\s*\(\s*([\p{L}_$][\p{L}\p{N}_$]*)\s*\)/gu, (_, n: string) => String(lengths.get(n) ?? 'NaN'))
    .replace(/([\p{L}_$][\p{L}\p{N}_$]*)\s*\.\s*(?:length|size|len(?=\s*\())(?:\s*\(\s*\))?/gu, (_, n: string) => String(lengths.get(n) ?? 'NaN'))
    .replace(/[\p{L}_$][\p{L}\p{N}_$]*/gu, (n) => (values.has(n) ? `(${values.get(n)})` : 'NaN'));
  return arithmetic(text);
}

/** O resultado de uma conta em que só há números. */
export function arithmetic(text: string): number | undefined {
  if (!/^[\d\s+\-*/()]+$/.test(text)) return undefined;
  try {
    // Só dígitos, espaços, parênteses e + - * /: seguro de calcular.
    const v = Function(`"use strict"; return (${text});`)() as number;
    return Number.isFinite(v) ? Math.trunc(v) : undefined;
  } catch {
    return undefined;
  }
}

/** Troca o conteúdo de textos entre aspas por espaços, para "a[0]" dentro de uma string não contar. */
function stripStrings(code: string): string {
  return code.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, (s) => ' '.repeat(s.length));
}
