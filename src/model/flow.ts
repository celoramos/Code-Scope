/**
 * Explica o caminho que o programa tomou entre duas paradas, olhando só para
 * o texto das linhas: "if", "for" e "while" no começo da linha. Vale para a
 * família de C (Java, JavaScript, C#, C, Go), para Python ("elif") e para
 * Rust e Kotlin, que escrevem os laços do mesmo jeito. Linguagens com outra
 * forma de laço ("loop", "repeat") só não ganham a frase de fluxo.
 */

import type { Block } from './block';
import { MESSAGES, type Language } from './messages';

export interface LineRef {
  line: number;
  code?: string;
  /** Corpo do if ou do laço desta linha, lido do código. Sem ele, vale a linha seguinte. */
  block?: Block;
}

const CONDITION = /^(?:\}\s*)?(?:else\s+if|elif|if)\b/;
const LOOP = /^(?:\}\s*)?(?:async\s+)?(?:for|foreach|while)\b/;
/** Sair de um laço de uma linha por aqui não é a condição ter ficado falsa. */
const EARLY_EXIT = /\b(?:break|return|throw|raise|goto)\b/;

/** result: o que a condição da linha que rodou deu, quando o painel pôde perguntar antes. */
export function explainFlow(executed: LineRef | undefined, next: LineRef, language: Language = 'pt', result?: boolean): string | undefined {
  const m = MESSAGES[language];
  // O laço de dentro, em for (...) for (...), começa no meio da linha.
  const code = executed?.code?.slice(executed.block?.at ?? 0);
  if (!executed || code === undefined) return undefined;

  if (/^break\b/.test(code)) return m.flowBreak;

  if (LOOP.test(next.code ?? '') && next.line < executed.line && !executed.block?.tail) {
    return m.flowLoopEnd(next.line);
  }

  if (CONDITION.test(code)) {
    const entered = wentIn({ ...executed, code }, next, result, false);
    if (entered !== undefined) return entered ? m.flowIfTrue(executed.line) : m.flowIfFalse(executed.line);
  } else if (LOOP.test(code)) {
    const entered = wentIn({ ...executed, code }, next, result, true);
    if (entered !== undefined) return entered ? m.flowLoopEnter(executed.line) : m.flowLoopExit(executed.line);
  }
  return undefined;
}

/** O programa entrou no corpo? undefined quando as linhas não bastam para dizer. */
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
  if (next.line >= block.from && next.line <= block.to) return true;
  // Ainda na condição, que ocupa várias linhas.
  if (next.line >= executed.line && next.line < block.from) return undefined;
  return !loop && result === true;
}
