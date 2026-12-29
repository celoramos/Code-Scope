import type { Snapshot } from './snapshot';

/*
 * O tipo de cada variável simples, do jeito que quem começa precisa ver: 18 é número, '18' é texto.
 * Vem do valor escrito pelo debugger, que já traz as aspas; na dúvida, a variável fica sem etiqueta.
 */

export type VarKind = 'integer' | 'decimal' | 'number' | 'text' | 'letter' | 'boolean' | 'none' | 'function' | 'address';

const SCRIPT = /\.[cm]?[jt]sx?$/i;
/** Linguagens em que as aspas simples guardam uma letra só. */
const LETTER_QUOTES = /\.(?:java|kt|c|h|cc|cpp|cxx|hpp|cs|go|rs)$/i;
const HAS_POINTERS = /\.(?:c|h|cc|cpp|cxx|hh|hpp|go)$/i;

function kindOf(value: string, file: string): VarKind | undefined {
  if (/^(?:true|false)$/i.test(value)) return 'boolean';
  if (/^(?:None|null|undefined|nil|nullptr|NULL)$/.test(value)) return 'none';
  // O gdb escreve o código antes da letra: 97 'a'.
  if (LETTER_QUOTES.test(file) && /^(?:-?\d+\s+)?'(?:[^'\\]|\\.[^']*)'$/u.test(value)) return 'letter';
  if (/^(["'`])[\s\S]*\1$/.test(value) && value.length > 1) return 'text';
  if (SCRIPT.test(file) && /^(?:-?(?:\d[\d.]*(?:e[+-]?\d+)?|Infinity)n?|NaN)$/i.test(value)) return 'number';
  // Para onde um ponteiro aponta: &x, &v[2] ou só o endereço.
  if (HAS_POINTERS.test(file) && /^(?:&[\p{L}_]|0x[0-9a-f]+$)/iu.test(value)) return 'address';
  if (/^-?\d+$/.test(value)) return 'integer';
  if (/^-?\d+\.\d*(?:e[+-]?\d+)?$|^-?\d+e[+-]?\d+$/i.test(value)) return 'decimal';
  return undefined;
}

export function variableKinds(s: Snapshot): Record<string, VarKind> {
  const out: Record<string, VarKind> = {};
  for (const p of s.pointers) out[p.name] = SCRIPT.test(s.file) ? 'number' : 'integer';
  for (const v of s.scalars ?? []) {
    const kind = v.callable ? 'function' : kindOf(v.value, s.file);
    if (kind) out[v.name] = kind;
  }
  return out;
}
