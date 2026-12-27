import { MESSAGES, type Language } from './messages';
import { NAME_START } from './names';
import { plainCode } from './plainCode';
import type { Snapshot } from './snapshot';

/*
 * A linha que espera a pessoa digitar. Enquanto ela não responde, o programa fica parado sem avisar,
 * e quem está começando acha que travou.
 */

const PYTHON = /\.pyw?$/i;
/** Quem lê uma linha do teclado, por extensão do arquivo, e como transformar o texto em número. */
const READERS: [files: RegExp, call: RegExp, toNumber?: string][] = [
  [PYTHON, new RegExp(`${NAME_START}(?<!\\.)input\\s*\\(|\\bsys\\.stdin\\.readline\\s*\\(`, 'u'), 'int(...)'],
  [/\.[cm]?[jt]sx?$/i, new RegExp(`${NAME_START}(?<!\\.)prompt\\s*\\(|\\.question\\s*\\(`, 'u'), 'Number(...)'],
  [/\.java$/i, /\.next(?:Line|Int|Double|Float|Long|Boolean|Short|Byte)?\s*\(\s*\)|\.readLine\s*\(\s*\)|\bIO\.readln\s*\(/, 'Integer.parseInt(...)'],
  [/\.(?:c|h|cc|cpp|cxx|hpp)$/i, /\b(?:scanf|gets|getchar|getline)\s*\(|\bfgets\s*\(.*\bstdin\b|\bcin\s*>>/],
  [/\.cs$/i, /\bConsole\.Read(?:Line|Key)?\s*\(/, 'int.Parse(...)'],
  [/\.php$/i, /\b(?:fgets|fgetc|fscanf|stream_get_line)\s*\(\s*STDIN\b|(?<![\w>:$])readline\s*\(/, 'intval(...)'],
  // Sem ponto antes: arquivo.gets lê do arquivo.
  [/\.rb$/i, /(?<![\w.@$])gets\b|(?:\$stdin|STDIN)\.(?:gets|readline|getc)\b/, '.to_i'],
  [/\.rs$/i, /\.read_line\s*\(/, '.trim().parse()'],
  [/\.dart$/i, /\bstdin\.read(?:LineSync|ByteSync)\s*\(/, 'int.parse(...)'],
  [/\.lua$/i, /\bio\.(?:read\b|stdin:read\b|lines\s*\(\s*\))/, 'tonumber(...)'],
  [/\.go$/i, /\bfmt\.(?:F?scan|F?Scan|Scan)(?:ln|f)?\s*\(/, 'strconv.Atoi(...)'],
];

const readerOf = (file: string) => READERS.find(([files]) => files.test(file));

export function readsInput(code: string | undefined, file: string): boolean {
  const reader = readerOf(file);
  return Boolean(code && reader?.[1].test(plainCode(code, PYTHON.test(file), file)));
}

/** Um número digitado que virou texto: a conta seguinte junta em vez de somar, ou dá erro. */
export function inputNote(prev: Snapshot | undefined, next: Snapshot, language: Language): string | undefined {
  if (!prev || !readsInput(prev.code, prev.file)) return undefined;
  const before = new Map((prev.scalars ?? []).map((v) => [v.name, v.value]));
  const typed = (next.scalars ?? []).find((v) => before.get(v.name) !== v.value && /^(["'])\s*-?\d+(?:[.,]\d+)?\s*\1$/.test(v.value));
  const toNumber = readerOf(prev.file)?.[2];
  return typed && toNumber ? MESSAGES[language].typedNumber(typed.value, toNumber) : undefined;
}
