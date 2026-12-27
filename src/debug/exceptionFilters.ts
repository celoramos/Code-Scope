/** Filtros de exceção do DAP, sem depender do VS Code (os testes unitários usam). */

import { NAME_CHAR } from '../model/names';

/** Nome de exceção, com pacote e acento: banco.SaldoInsuficienteExceção, ErroDeValidação. */
const QUALIFIED = `(?:${NAME_CHAR}|\\.)+`;
const TYPE_AND_MESSAGE = new RegExp(`^(${QUALIFIED}):\\s*(.*)$`, 'u');
const TYPE_PREFIX = new RegExp(`^(${QUALIFIED}):\\s*`, 'u');

/** "Uncaught DivisionByZeroError: Division by zero in C:\\p\\erro.php:4" */
const PHP_UNCAUGHT = /^Uncaught ([\w\\]+)(?:: (.*))? in .+:\d+$/;

export interface ExceptionFilter {
  filter: string;
  label?: string;
}

export interface SetExceptionBreakpointsArgs {
  filters?: string[];
  filterOptions?: { filterId: string }[];
  [key: string]: unknown;
}

/** O filtro de exceções não tratadas que o debugger oferece, se houver. */
export function uncaughtFilter(filters: readonly ExceptionFilter[], type?: string): string | undefined {
  // Os filtros do PHP param também no erro que o programa trata. O que ninguém tratou vira este erro fatal, e o
  // nome vai entre aspas porque a extensão o copia para o comando do Xdebug.
  if (type === 'php') return '"Fatal error"';
  return (filters.find((f) => f.filter === 'uncaught') ?? filters.find((f) => /uncaught|unhandled/i.test(f.filter) && !/^user/i.test(f.filter)))?.filter;
}

/** Os argumentos do VS Code com o filtro a mais, ou undefined se ele já estava lá. */
export function withFilter(args: SetExceptionBreakpointsArgs | undefined, id: string): SetExceptionBreakpointsArgs | undefined {
  const base: SetExceptionBreakpointsArgs = { filters: [], ...args };
  if (base.filters?.includes(id) || base.filterOptions?.some((o) => o.filterId === id)) return undefined;
  // Debuggers com filterOptions recebem o filtro lá; os outros, na lista simples.
  if (Array.isArray(base.filterOptions) && base.filterOptions.length > 0) {
    return { ...base, filterOptions: [...base.filterOptions, { filterId: id }] };
  }
  return { ...base, filters: [...(base.filters ?? []), id] };
}

/**
 * No Windows, o CodeLLDB põe o breakpoint do panic do Rust depois do começo da função rust_panic. No programa feito
 * com o compilador da Microsoft, isso cai num trecho que só roda ao abortar: o programa quebra sem parar. Marcado de
 * novo com target.skip-prologue desligado, ele fica na entrada da função. O ajuste volta em seguida, porque é ele que
 * faz o breakpoint da pessoa parar com os parâmetros já preenchidos.
 */
export function panicAtEntry(args: SetExceptionBreakpointsArgs | undefined, type: string, platform: string): [command: string, args: object][] | undefined {
  const marked = args?.filters?.includes('rust_panic') || args?.filterOptions?.some((o) => o.filterId === 'rust_panic');
  if (!args || !marked || type !== 'lldb' || platform !== 'win32') return undefined;
  const skipPrologue = (on: boolean): [string, object] => ['evaluate', { expression: `settings set target.skip-prologue ${on}`, context: '_command' }];
  return [skipPrologue(false), ['setExceptionBreakpoints', args], skipPrologue(true)];
}

export interface ExceptionInfoBody {
  exceptionId?: string;
  description?: string;
  details?: { typeName?: string; fullTypeName?: string; message?: string };
}

/** Com o caminho curto, o Lua põe o lugar na frente: "/aula/ola.lua:2: attempt to index a nil value". */
const LUA_PLACE = /^.*?\.lua:\d+: /;
const RUST_PANIC = /panicked at (?:'(.*)', .*|.*:\d+:\d+:\r?\n(.*))/g;
const RUBY_ERROR = /^#<([\w:]+):\s*([\s\S]*)>$/;
const DART_ERROR = /^_?(\w+) \(([\s\S]*)\)$/;

/**
 * Tipo e mensagem de quem não responde ao exceptionInfo: o Dart põe o erro no aviso da parada, o Ruby numa
 * mensagem antes dela, e o Rust escreve na tela.
 */
export function readErrorText(text: string): { type: string; message: string } | undefined {
  const panic = [...text.matchAll(RUST_PANIC)].pop();
  if (panic) return { type: 'panic', message: (panic[1] ?? panic[2]).trim() };
  const ruby = RUBY_ERROR.exec(text.trim());
  if (ruby) {
    const message = ruby[2].replace(/^"([\s\S]*)"$/, '$1').replace(/\\n|\s+/g, ' ').trim();
    // Sem mensagem, o Ruby repete o nome da classe.
    return { type: ruby[1].split('::').pop() ?? ruby[1], message: message === ruby[1] ? '' : message };
  }
  const dart = DART_ERROR.exec(text.trim());
  // "RangeError (length): Invalid value...": o tipo de novo, às vezes com o nome do que estava errado.
  return dart ? { type: dart[1], message: dart[2].split('\n')[0].replace(new RegExp(`^${dart[1]}(?: \\([^)]*\\))?: `), '').trim() } : undefined;
}

/**
 * Tipo curto e mensagem a partir da resposta de exceptionInfo. Cada debugger
 * preenche de um jeito: o Java põe o nome completo da classe em exceptionId;
 * o js-debug põe "TypeError: Cannot read..." inteiro, às vezes com a pilha
 * nas linhas seguintes.
 */
export function readExceptionInfo(info: ExceptionInfoBody): { type: string; message: string } {
  let type = (info.details?.typeName ?? info.details?.fullTypeName ?? info.exceptionId ?? '').split('\n')[0].trim().replace(LUA_PLACE, '');
  let message = (info.details?.message ?? info.description ?? '').split('\n')[0].trim();
  const joined = TYPE_AND_MESSAGE.exec(type);
  if (joined) {
    type = joined[1];
    if (!message || message === info.exceptionId?.split('\n')[0].trim()) message = joined[2];
  }
  const uncaught = PHP_UNCAUGHT.exec(message);
  if (uncaught) [type, message] = [uncaught[1].split('\\').pop() ?? type, uncaught[2] ?? ''];
  // Uma frase não é nome de classe: o ponto dela fica.
  if (!/\s/.test(type)) type = type.split(/[.$]/).pop() ?? type;
  // O Java põe a mensagem entre aspas; outros repetem o tipo na frente ("TypeError: ...",
  // "java.lang.ArrayIndexOutOfBoundsException: ...").
  message = message.replace(/^"(.*)"$/, '$1');
  const prefix = TYPE_PREFIX.exec(message);
  if (type && prefix && prefix[1].split(/[.$]/).pop() === type) message = message.slice(prefix[0].length);
  return { type, message };
}
