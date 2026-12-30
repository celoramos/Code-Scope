import { isLoop, runsBody, type ConditionInfo } from './condition';
import { evalIndex } from './indexExpr';
import { loopsAt } from './loops';
import type { Snapshot } from './snapshot';
import { nullValues } from './held';
import { traceValues } from './trace';

/*
 * Modo de adivinhar: antes de a linha rodar, o painel pergunta quanto vai
 * valer a variável que ela muda. Chutar antes de ver é o que faz o aluno
 * pensar no código, em vez de só assistir.
 */

export interface Prediction {
  /** O que perguntar: "soma" ou "numeros[3]". Também é a chave da resposta no passo seguinte. */
  target: string;
}

/** Uma pergunta sobre o caminho do programa: a resposta já se sabe, menos no caso das voltas. */
export type Question =
  | ({ kind: 'value' } & Prediction)
  /** Vai entrar no if? */
  | { kind: 'enter'; keyword: ConditionInfo['keyword']; text: string; answer: boolean }
  /** O laço vai dar mais uma volta? */
  | { kind: 'again'; line: number; text: string; answer: boolean }
  /** Quantas voltas o laço vai dar? A resposta chega quando ele acabar. */
  | { kind: 'rounds'; line: number };

/** O que perguntar antes de a linha rodar. */
export function questionFor(past: readonly Snapshot[]): Question | undefined {
  const s = past.at(-1);
  if (!s || s.finished || s.exception) return undefined;
  const line = loopsAt(past).starting;
  if (line !== undefined) return { kind: 'rounds', line };
  const c = s.condition;
  if (c?.result !== undefined) {
    const answer = runsBody(c.keyword, c.result);
    return isLoop(c.keyword) ? { kind: 'again', line: c.line, text: c.keyword === 'until' ? `until ${c.text}` : c.text, answer } : { kind: 'enter', keyword: c.keyword, text: c.text, answer };
  }
  const value = predictionFor(s);
  return value && { kind: 'value', ...value };
}

/** Palavras que começam linha mas não são atribuição. */
const NOT_ASSIGNMENT = /^(if|else|for|while|return|print|console|System|def|class|switch|case|do|try|catch|elif|elsif|elseif|unless|until|repeat|local\s+function|puts|echo|fn|match|loop)\b/;

/** A variável (ou posição) que a linha vai mudar, se der para saber só lendo. */
export function predictionFor(s: Snapshot): Prediction | undefined {
  const code = s.code?.trim().replace(/;\s*$/, '');
  if (!code || NOT_ASSIGNMENT.test(code)) return undefined;

  // numeros[j] = temp, grade[i][j] += 1 (só o primeiro índice).
  const cell = /^([\p{L}_$][\p{L}\p{N}_$]*)\s*\[([^\]]+)\]\s*(?:[+\-*/%]?=)(?!=)/u.exec(code);
  if (cell) {
    const arr = s.arrays.find((a) => a.name === cell[1] && !a.rows);
    const i = arr ? evalIndex(cell[2], s) : undefined;
    const first = arr?.first ?? 0;
    return arr && i !== undefined && i >= first && i - first < arr.length ? { target: `${cell[1]}[${i}]` } : undefined;
  }
  // i++, ++i, i--.
  const step = /^(?:([\p{L}_$][\p{L}\p{N}_$]*)\s*(\+\+|--)|(\+\+|--)\s*([\p{L}_$][\p{L}\p{N}_$]*))$/u.exec(code);
  if (step) return { target: step[1] ?? step[4] };
  // soma = soma + x, int temp = numeros[j], const meio = ..., total += 2.
  const assign = /^(?:(?:final\s+)?(?:const|let|var|[\p{L}_$][\p{L}\p{N}_$<>,\s]*?(?:\[\])*)\s+)?([\p{L}_$][\p{L}\p{N}_$]*)\s*(?:[+\-*/%]|\/\/)?=(?!=)/u.exec(code);
  if (assign) return { target: assign[1] };
  return undefined;
}

/**
 * Respostas que o painel pode precisar conferir no passo: o valor de cada
 * variável e de cada posição de array, como texto.
 */
export function answers(s: Snapshot): Record<string, string> {
  const out: Record<string, string> = Object.fromEntries([...nullValues(s), ...traceValues(s)]);
  for (const a of s.arrays) {
    if (a.rows) continue;
    a.values.forEach((v, i) => (out[`${a.name}[${i + (a.first ?? 0)}]`] = v));
  }
  return out;
}

/** Compara o palpite com a resposta sem ligar para aspas, espaços e 7 contra 7.0. */
export function sameAnswer(guess: string, actual: string): boolean {
  const clean = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  const a = clean(guess);
  const b = clean(actual);
  if (a === b) return true;
  const na = Number(a.replace(',', '.'));
  const nb = Number(b.replace(',', '.'));
  if (a !== '' && !Number.isNaN(na) && !Number.isNaN(nb)) return na === nb;
  return a.toLowerCase() === b.toLowerCase() && /^(true|false)$/i.test(a);
}
