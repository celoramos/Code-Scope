import { nodeProblem, pythonProblem, type SyntaxProblem } from '../model/syntaxErrors';

/*
 * Por que o programa acabou sem parar em linha nenhuma. O Python conta tudo no próprio erro; o debugger de
 * JavaScript só repassa a mensagem, sem a linha, e aí quem diz onde é o próprio Node (node --check, que lê
 * o arquivo sem rodar).
 */

export async function findProblem(errors: string, file: string, checkNode: (file: string) => Promise<string>): Promise<SyntaxProblem | undefined> {
  const python = pythonProblem(errors);
  if (python) return python;
  if (!/\.[cm]?js$/i.test(file) || !/SyntaxError/.test(errors)) return undefined;
  return nodeProblem(await checkNode(file));
}
