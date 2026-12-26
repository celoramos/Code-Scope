import { dartFailure, luaProblem } from '../model/compilerErrors';
import { nodeProblem, pythonProblem, samePath, type SyntaxProblem } from '../model/syntaxErrors';

/*
 * Por que o programa acabou sem parar em linha nenhuma. Python, Dart e Lua contam tudo no próprio erro; o debugger de
 * JavaScript só repassa a mensagem, sem a linha, e aí quem diz onde é o próprio Node (node --check, que lê
 * o arquivo sem rodar).
 */

export async function findProblem(errors: string, file: string, checkNode: (file: string) => Promise<string>): Promise<SyntaxProblem | undefined> {
  const python = pythonProblem(errors);
  if (python) return python;
  if (/\.dart$/i.test(file)) return dartFailure(errors, file);
  if (/\.lua$/i.test(file)) return luaProblem(errors, file);
  if (!/\.[cm]?js$/i.test(file) || !/SyntaxError/.test(errors)) return undefined;
  return nodeProblem(await checkNode(file));
}

export interface JavaError {
  file: string;
  line: number;
  message: string;
}

const folder = (file: string) => file.replace(/[^\\/]*$/, '');

/** O erro que faz o Java perguntar antes de rodar o programa: o do próprio arquivo, ou o mais perto dele. */
export function blockingJava(errors: readonly JavaError[], program: string): JavaError | undefined {
  const distance = (file: string) => (samePath(file, program) ? 0 : samePath(folder(file), folder(program)) ? 1 : 2);
  return [...errors].sort((a, b) => distance(a.file) - distance(b.file) || a.file.localeCompare(b.file) || a.line - b.line)[0];
}
