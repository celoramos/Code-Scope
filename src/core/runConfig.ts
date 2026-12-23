import { readsInput } from '../model/input';

/*
 * "Ver rodando": o programa começa já parado na primeira linha, sem breakpoint e sem launch.json.
 * Só entram as linguagens que rodam um arquivo solto; C, C++, C# e Go precisam compilar ou de um
 * projeto, e continuam com o breakpoint e o F5.
 */

export interface RunConfig {
  type: string;
  request: 'launch';
  name: string;
  [option: string]: unknown;
}

const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;

/** O console lê UTF-8, e o Java escreve na codificação do Windows se ninguém disser outra (stdout.encoding, do JDK 19). */
const JAVA_CONSOLE = { console: 'internalConsole', encoding: 'UTF-8', vmArgs: '-Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8' };

const CONFIGS: [files: RegExp, options: (file: string, source: string) => Omit<RunConfig, 'name' | 'request'>][] = [
  // redirectOutput: sem ele, o que o print escreve só aparece no terminal.
  [/\.py$/i, (file) => ({ type: 'debugpy', program: file, console: 'integratedTerminal', redirectOutput: true, stopOnEntry: true, justMyCode: true })],
  [/\.[cm]?js$/i, (file) => ({ type: 'node', program: file, console: 'integratedTerminal', stopOnEntry: true, skipFiles: ['<node_internals>/**', '**/node_modules/**'] })],
  [
    /\.java$/i,
    (file, source) => ({
      type: 'java',
      mainClass: file,
      stopOnEntry: true,
      stepFilters: { skipClasses: ['$JDK', '$Libraries'], skipSynthetics: true },
      // No console de debug a saída chega ao painel, mas não dá para digitar.
      ...(source.split(/\r?\n/).some((line) => readsInput(line, file)) ? { console: 'integratedTerminal' } : JAVA_CONSOLE),
    }),
  ],
];

export function canRun(file: string): boolean {
  return CONFIGS.some(([files]) => files.test(file));
}

export function runConfig(file: string, source: string): RunConfig | undefined {
  const options = CONFIGS.find(([files]) => files.test(file))?.[1](file, source);
  return options && { type: options.type as string, request: 'launch', name: `Code Scope: ${baseName(file)}`, ...options };
}
