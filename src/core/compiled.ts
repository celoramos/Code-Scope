import * as path from 'node:path';
import { rustError, type RustMessage } from '../model/compilerErrors';
import { samePath, type SyntaxProblem } from '../model/syntaxErrors';

/** O programa que o compilador gerou. */
export interface Compiled {
  program: string;
  /** O nome que o Rust dá ao programa: o main dele é "crate::main". */
  crate: string;
}

interface CargoLine extends RustMessage {
  reason?: string;
  message?: string | RustMessage;
  target?: { name?: string; src_path?: string };
  executable?: string | null;
}

function* jsonLines(text: string): Generator<CargoLine> {
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try {
      yield JSON.parse(line) as CargoLine;
    } catch {
      // Linha cortada ou de outra ferramenta.
    }
  }
}

/** O primeiro erro do rustc, que o Cargo embrulha em outra mensagem. root: de onde partem os caminhos relativos. */
export function rustProblem(text: string, root: string): SyntaxProblem | undefined {
  for (const line of jsonLines(text)) {
    const problem = rustError(typeof line.message === 'object' ? line.message : line);
    if (problem) return { ...problem, file: path.resolve(root, problem.file) };
  }
  return undefined;
}

/** Sem lugar no código, o erro é da instalação ou do projeto. */
export function rustFailure(text: string): { missing: 'linker' } | { failed: string } {
  for (const line of jsonLines(text)) {
    const message = typeof line.message === 'object' ? line.message : line;
    if (message.level !== 'error' || typeof message.message !== 'string') continue;
    return /^linker `.+` not found/.test(message.message) ? { missing: 'linker' } : { failed: message.message };
  }
  return { failed: text.trim().slice(-600) };
}

/** O que o programa em Rust escreveu com eprintln: a mensagem do panic, que vem junto, o painel já explica. */
export const rustWrote = (errors: string): string => errors.replace(/\n?thread '.*' (?:\(\d+\) )?panicked at [\s\S]*$/, '').replace(/^note: run with `RUST_BACKTRACE=.*\n?/m, '');

/** O programa do Cargo que nasce deste arquivo; se o projeto só tem um, é ele. */
export function cargoProgram(text: string, file: string): Compiled | undefined {
  const made = [...jsonLines(text)].filter((l) => l.reason === 'compiler-artifact' && l.executable);
  const mine = made.find((l) => samePath(l.target?.src_path ?? '', file)) ?? (made.length === 1 ? made[0] : undefined);
  return mine && { program: mine.executable as string, crate: (mine.target?.name ?? '').replaceAll('-', '_') };
}

/** A linha da primeira instrução do main, onde o Dart vai parar. Na linha do "void main() {" ele para antes, sem nada para mostrar. */
export function dartMainLine(source: string): number | undefined {
  const main = /^[ \t]*(?:(?:void|int|dynamic|Future(?:Or)?(?:<\w+\??>)?)\s+)?main\s*\([^)]*\)\s*(?:async\s*)?(?:\{|=>)/m.exec(source);
  if (!main) return undefined;
  const start = main.index + main[0].length;
  const blank = /^(?:\s|\/\/.*|\/\*[\s\S]*?\*\/)*/.exec(source.slice(start))?.[0] ?? '';
  return source.slice(0, start + blank.length).split('\n').length;
}
