import { lessonFile, lessonsOf, type LessonLanguage } from '../src/model/trail';
import type { Language } from '../src/model/messages';

/** Como resolver o desafio de cada lição: o que trocar no arquivo e o que ele passa a escrever por último. */
const SOLUTIONS: Record<string, [from: RegExp, to: string, last: Record<Language, string>]> = {
  variavel: [/(pontos|points) = 0/, '$1 = 10', { pt: '10', en: '10' }],
  conta: [/(compra|purchase) = total/, '$1 = total + 4', { pt: '19', en: '19' }],
  texto: [/(completo|full) = (nome|name)/, '$1 = $2 + " " + "Souza"', { pt: 'Ana Souza', en: 'Ana Souza' }],
  tela: [/\(""\)/, '("@")', { pt: 'Eu sei programar', en: 'I can code' }],
  teclado: [/(futuro|future) = (idade|age)/, '$1 = $2 + 10', { pt: '30', en: '30' }],
  if: [/(nota|grade) > 7/, '$1 >= 7', { pt: 'aprovado', en: 'passed' }],
  while: [/(numero|number) < 10/, '$1 < 100', { pt: '128', en: '128' }],
  // "$111" é o grupo 1 seguido de 11.
  for: [/(1, |n < )10/, '$111', { pt: '55', en: '55' }],
  funcao: [/return n(;?)$/m, 'return n * 3$1', { pt: '15', en: '15' }],
  lista: [/ < (maior|highest)/, ' > $1', { pt: '9', en: '9' }],
};

export function solved(language: LessonLanguage, index: number, ui: Language) {
  const file = lessonFile(language, index, ui);
  const [from, to, last] = SOLUTIONS[lessonsOf(language)[index].id];
  const source = file.source.replace(from, to.replace('@', last[ui]));
  return { ...file, solution: source, last: last[ui] };
}
