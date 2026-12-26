import type { SyntaxLanguage, SyntaxProblem } from './syntaxErrors';

/*
 * O erro que PHP, Ruby, Rust, Dart e Lua acham antes de rodar, no formato de cada um. Quem explica é o
 * syntaxErrors.ts.
 */

const unix = (text: string) => text.replace(/\r\n/g, '\n');
const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;
const problem = (language: SyntaxLanguage, file: string, line: number, type: string, message: string): SyntaxProblem => ({ language, file, line, type, message: message.trim() });

/** "Parse error: ... in arquivo on line 3"; com chave aberta, vale a linha que abriu. */
export function phpProblem(text: string): SyntaxProblem | undefined {
  const m = /^(?:PHP )?((?:Parse|Fatal) error):\s+(.+) in (.+) on line (\d+)$/m.exec(unix(text));
  const opened = m && /^Unclosed '.' on line (\d+)$/.exec(m[2])?.[1];
  return m ? problem('php', m[3], Number(opened ?? m[4]), m[1], m[2]) : undefined;
}

/** O Ruby 3.4 e os novos marcam com > as linhas do erro; os antigos dão uma linha só. */
export function rubyProblem(text: string, file: string): SyntaxProblem | undefined {
  const lines = unix(text).split('\n');
  const marks: { line: number; message: string }[] = [];
  let at: number | undefined;
  for (const text of lines) {
    const code = /^(>)?\s*(\d+) \|/.exec(text);
    if (code) at = code[1] ? Number(code[2]) : undefined;
    const note = /^\s+\|\s*\^~*\s*(.+)$/.exec(text)?.[1];
    if (note && at !== undefined) marks.push({ line: at, message: note });
  }
  // "Acabou antes da hora" é consequência: o que falta está na outra marca.
  const mark = marks.find((m) => /^expected/.test(m.message)) ?? marks[0];
  if (mark) return problem('ruby', file, mark.line, 'SyntaxError', mark.message);
  const old = /^.*?:(\d+): ((?:syntax error|unterminated).*)$/m.exec(unix(text));
  return old ? problem('ruby', file, Number(old[1]), 'SyntaxError', old[2]) : undefined;
}

export interface RustMessage {
  level?: string;
  message?: unknown;
  code?: { code?: string } | null;
  spans?: { file_name?: string; line_start?: number; is_primary?: boolean }[];
  children?: { level?: string; message?: string }[];
}

/** Uma mensagem do rustc em JSON, se for um erro com lugar no código. */
export function rustError(m: RustMessage): SyntaxProblem | undefined {
  const place = m.level === 'error' ? m.spans?.find((s) => s.is_primary) : undefined;
  if (!place?.file_name || !place.line_start || typeof m.message !== 'string') return undefined;
  const help = m.children?.find((c) => c.level === 'help')?.message;
  return problem('rust', place.file_name, place.line_start, m.code?.code ? `error[${m.code.code}]` : 'error', help ? `${m.message}\nhelp: ${help}` : m.message);
}

/** O que o editor sublinha no Dart, que é o mesmo que impede o programa de abrir. */
export const dartProblem = (file: string, line: number, message: string): SyntaxProblem => problem('dart', file, line, 'Error', message);

/** O Dart começa a rodar e escreve "arquivo:linha:coluna: Error: ...". */
export function dartFailure(text: string, file: string): SyntaxProblem | undefined {
  const m = /^(.+?):(\d+):\d+: Error: (.+)$/m.exec(unix(text));
  if (m) return baseName(m[1]) === baseName(file) ? dartProblem(file, Number(m[2]), m[3]) : undefined;
  const main = /^.*must have a 'main' function defined/m.exec(unix(text))?.[0];
  return main ? dartProblem(file, 1, main) : undefined;
}

/** O Lua corta o começo do caminho comprido ("...pasta/ola.lua:2: ..."): do lugar, só servem o nome e a linha. */
export function luaProblem(text: string, file: string): SyntaxProblem | undefined {
  for (const line of unix(text).split('\n')) {
    const m = /([^\\/:]+):(\d+): (.*(?:expected|unexpected symbol|unfinished|syntax error|malformed|invalid escape).*)$/.exec(line);
    if (m && m[1].trim() === baseName(file)) return problem('lua', file, Number(m[2]), 'Error', m[3]);
  }
  return undefined;
}
