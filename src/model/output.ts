import type { Snapshot } from './snapshot';

/** O que o programa escreveu na tela até um passo. */
export interface OutputView {
  before: string;
  /** O que a linha que acabou de rodar escreveu. */
  fresh: string;
  /** Linhas antigas que não aparecem. */
  hidden: number;
}

/** Linhas mostradas: o bastante para um programa de aula, sem virar um terminal. */
const MAX_LINES = 40;

export function outputView(past: readonly Snapshot[]): OutputView | undefined {
  const all = past.map((s) => s.printed ?? '');
  const end = past.at(-1)?.finished;
  if (end) all.push(end.printed ?? '');
  if (all.every((p) => p === '')) return undefined;
  const fresh = all[all.length - 1];
  const lines = all.slice(0, -1).join('').split(/(?<=\n)/);
  const room = Math.max(0, MAX_LINES - fresh.split(/(?<=\n)/).filter(Boolean).length);
  const hidden = Math.max(0, lines.filter(Boolean).length - room);
  return { before: lines.slice(hidden).join(''), fresh, hidden };
}

/** O texto escrito, quando cabe numa frase: uma linha só, curta. */
export function shortOutput(printed: string | undefined): string | undefined {
  const text = printed?.replace(/\r/g, '').replace(/\n$/, '');
  return text && text.length <= 80 && !text.includes('\n') ? text : undefined;
}
