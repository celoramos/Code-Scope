/**
 * Explica o caminho que o programa tomou entre duas paradas, olhando só para
 * o texto das linhas: "if", "for" e "while" no começo da linha. Vale para a
 * família de C (Java, JavaScript, C#, C, Go), para Python ("elif"), para
 * Ruby ("elsif"), PHP e Lua ("elseif") e para Rust e Kotlin, que escrevem os laços do mesmo jeito. Linguagens com outra
 * forma de laço ("loop", "repeat") só não ganham a frase de fluxo.
 */

import type { Block } from './block';
import type { Command } from './command';
import { isLoop, runsBody, type ConditionInfo } from './condition';
import { MESSAGES, type Language, type Messages } from './messages';

export interface LineRef {
  line: number;
  code?: string;
  /** Corpo do if ou do laço desta linha, lido do código. Sem ele, vale a linha seguinte. */
  block?: Block;
  /** O comando em que o programa parou, quando não é a linha toda. */
  here?: Command;
  /** De onde sai o break em que o programa parou. */
  breaks?: 'switch' | 'loop';
  /** O que a linha testa. No Ruby, o if pode vir no fim: return 1 if n <= 1. */
  condition?: Pick<ConditionInfo, 'keyword' | 'result'>;
}

const CONDITION = /^(?:\}\s*)?(?:else\s*if|elif|elsif|if)\b/;
const LOOP = /^(?:\}\s*)?(?:async\s+)?(?:for|foreach|while)\b/;
const NEGATED = /^(?:\}\s*)?(until|unless)(?![\p{L}\p{N}_])/u;
/** Sair de um laço de uma linha por aqui não é a condição ter ficado falsa. */
const EARLY_EXIT = /\b(?:break|return|throw|raise|goto)\b/;

/** until(x) só é um laço onde há o corpo dele: em outra linguagem, é uma função. */
const negatedIn = (at: LineRef, code = at.code ?? '') => (at.block ? (NEGATED.exec(code)?.[1] as 'until' | 'unless' | undefined) : undefined);
const startsLoop = (at: LineRef) => LOOP.test(at.code ?? '') || negatedIn(at) === 'until';

export function explainFlow(executed: LineRef | undefined, next: LineRef, language: Language = 'pt'): string | undefined {
  const m = MESSAGES[language];
  // O laço de dentro, em for (...) for (...), começa no meio da linha.
  const code = executed?.code?.slice(executed.block?.at ?? 0);
  if (!executed || code === undefined) return undefined;

  const keyword = executed.condition?.keyword ?? negatedIn(executed, code);
  // O break if x do Ruby pode não ter rodado.
  if (/^break\b/.test(executed.here?.code ?? code) && !keyword) return executed.breaks === 'switch' ? m.flowBreakSwitch : m.flowBreak;

  const choice = explainChoice(executed.line, code, next, executed.block, m);
  if (choice) return choice;

  if (startsLoop(next) && next.line < executed.line && !executed.block?.tail) {
    return m.flowLoopEnd(next.line);
  }

  const loop = LOOP.test(code) || (keyword !== undefined && !CONDITION.test(code) && isLoop(keyword));
  if (!loop && !keyword && !CONDITION.test(code)) return undefined;
  const result = executed.condition?.result;
  const entered = wentIn({ ...executed, code }, next, keyword && result !== undefined ? runsBody(keyword, result) : undefined, loop);
  if (entered === undefined) return undefined;
  if (keyword === 'until') return m.flowUntil(executed.line, entered);
  if (keyword === 'unless') return m.flowUnless(executed.line, entered);
  if (loop) return entered ? m.flowLoopEnter(executed.line) : m.flowLoopExit(executed.line);
  return entered ? m.flowIfTrue(executed.line) : m.flowIfFalse(executed.line);
}

/** switch (x) {, com ou sem os parênteses do Go. */
const SWITCH = /^switch\b\s*(.*?)\s*\{?\s*$/;
const MATCH = /^match\s+([^=\s].*?)\s*:\s*$/;
const CASE = /^case\s+[^=\s].*:/;

/** O caminho num switch, que vai direto para um case, e num match, que testa um por um. */
function explainChoice(line: number, code: string, next: LineRef, block: Block | undefined, m: Messages): string | undefined {
  const value = SWITCH.exec(code)?.[1].replace(/^\((.*)\)$/, '$1');
  if (value) return next.line === line ? undefined : m.flowSwitch(value, next.line);
  const subject = MATCH.exec(code)?.[1];
  if (subject) return CASE.test(next.code ?? '') ? m.flowMatch(subject) : undefined;
  // Só o match do Python tem corpo no case: o do switch não é testado, o programa já cai no certo.
  if (!block || !CASE.test(code)) return undefined;
  if (CASE.test(next.code ?? '') && next.line > line) return m.flowCase(line, 'next');
  if (block.inline) return undefined;
  return m.flowCase(line, next.line >= block.from && next.line <= block.to ? 'in' : 'out');
}

/** O programa entrou no corpo? result diz se o corpo ia rodar; undefined quando as linhas não bastam para dizer. */
function wentIn(executed: LineRef & { code: string }, next: LineRef, result: boolean | undefined, loop: boolean): boolean | undefined {
  const { block } = executed;
  if (!block) {
    // Sem o código do arquivo: a linha seguinte é o corpo; mais adiante, passou por cima dele.
    return next.line === executed.line + 1 ? true : next.line > executed.line + 1 ? false : undefined;
  }
  // Já estava no corpo, ou depois dele, na mesma linha: a condição foi testada num passo anterior.
  if (block.inside || block.after) return undefined;
  // do i++; while (i < 3); numa linha só: voltar para qualquer ponto dela que não seja o teste é mais uma volta.
  if (block.inline && block.tail) return next.line !== executed.line ? false : next.block?.at === block.at ? undefined : true;
  if (block.inline) {
    if (next.line === executed.line) {
      if (!next.block) return undefined;
      // for (...) for (...) na mesma linha: ir para o de dentro é entrar no corpo; voltar para o de fora, sair.
      const [here, there] = [block.at ?? 0, next.block.at ?? 0];
      if (there !== here) return there > here ? true : EARLY_EXIT.test(executed.code) ? undefined : false;
      return next.block.inside ? true : next.block.after ? result : undefined;
    }
    if (!loop) return result;
    return EARLY_EXIT.test(executed.code) ? undefined : false;
  }
  // A chave que abre o corpo, no fim da linha da condição, já é ele.
  if ((next.line >= block.from && next.line <= block.to) || (next.line === executed.line && next.block?.inside)) return true;
  // Ainda na condição, que ocupa várias linhas.
  if (next.line >= executed.line && next.line < block.from) return undefined;
  return !loop && result === true;
}
