import { callDepth } from './calls';
import { runsBody } from './condition';
import type { Snapshot } from './snapshot';

/*
 * Quantas voltas um laço deu, contadas pelo caminho do programa: cada vez que ele sai do cabeçalho e entra
 * no corpo é uma volta. Vale para for, for-each e while em qualquer linguagem, sem calcular nada.
 */

export interface LoopRounds {
  /** Linha do cabeçalho. */
  line: number;
  rounds: number;
}

export interface LoopsAt {
  /** O laço que está começando nesta parada. */
  starting?: number;
  /** Os que terminaram neste passo, do de dentro para o de fora. */
  ended: LoopRounds[];
}

interface Active extends LoopRounds {
  file: string;
  from: number;
  to: number;
  depth: number;
  /** Quantas dessas chamadas são de funções do aluno. */
  own: number;
  /** O programa está no cabeçalho: entrar no corpo é uma volta nova. */
  waiting: boolean;
  /** O painel viu o laço começar; sem isso, a conta sairia menor. */
  whole: boolean;
}

const LOOP = /^(?:\}\s*)?(?:async\s+)?(?:for|foreach|while|until)\b/;

/** Cabeçalho de laço com o corpo nas linhas de baixo. */
const isHeader = (s: Snapshot) => LOOP.test(s.code ?? '') && !!s.block && !s.block.inline && !s.block.tail;

/** A função da biblioteca sai da pilha enquanto roda a do aluno que ela chamou, e o laço dela continua aberto. */
const ownDepth = (s: Snapshot) => callDepth(s) - (s.calls ?? []).filter((c) => c.library).length;

export function loopsAt(past: readonly Snapshot[]): LoopsAt {
  let active: Active[] = [];
  let ended: LoopRounds[] = [];
  let starting: number | undefined;
  for (const [k, s] of past.entries()) {
    ended = [];
    starting = undefined;
    // O programa andou sem o painel ver: as voltas do meio se perderam.
    const lost = k > 0 && Boolean(s.jumped || s.skipped);
    if (lost) active = [];
    const depth = callDepth(s);
    const own = ownDepth(s);
    const inside = (a: Active) => own > a.own || depth > a.depth || (depth === a.depth && s.file === a.file && (s.line === a.line || (s.line >= a.from && s.line <= a.to)));
    for (let a = active.at(-1); a && !inside(a); a = active.at(-1)) {
      if (a.whole) ended.push({ line: a.line, rounds: a.rounds });
      active.pop();
    }
    const top = active.at(-1);
    if (isHeader(s) && s.block && !(top?.line === s.line && top.depth === depth)) {
      enterBody(top, depth);
      const loop = { line: s.line, rounds: 0, file: s.file, from: s.block.from, to: s.block.to, depth, own, waiting: true };
      const before = past[k - 1];
      const whole = !lost && !(before && callDepth(before) === depth && before.file === s.file && before.line >= s.line && before.line <= s.block.to);
      active.push({ ...loop, whole });
      if (whole) starting = s.line;
    } else if (top && top.depth === depth) {
      if (s.line === top.line) top.waiting = true;
      else enterBody(top, depth);
    }
  }
  // O fim do programa só encerra o laço com certeza se a condição já tinha dado falsa.
  const last = past.at(-1);
  const open = active.at(-1);
  const test = last?.condition;
  if (last?.finished && open?.waiting && open.whole && test?.result !== undefined && !runsBody(test.keyword, test.result)) ended.push({ line: open.line, rounds: open.rounds });
  return { ...(starting !== undefined ? { starting } : {}), ended };
}

function enterBody(loop: Active | undefined, depth: number) {
  if (!loop?.waiting || loop.depth !== depth) return;
  loop.rounds++;
  loop.waiting = false;
}
