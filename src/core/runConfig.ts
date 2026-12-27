import { readsInput } from '../model/input';
import type { Compiled } from './compiled';

/*
 * "Ver rodando": o programa começa já parado na primeira linha, sem breakpoint e sem launch.json.
 * C, C++, C# e Go precisam compilar ou de um projeto, e continuam com o breakpoint e o F5. O Rust também
 * compila, mas um comando só serve em qualquer sistema: quem prepara ele e o Ruby é o programOpener.ts.
 */

export interface RunConfig {
  type: string;
  request: 'launch' | 'attach';
  name: string;
  [option: string]: unknown;
}

const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;
const folder = (file: string) => file.replace(/[\\/][^\\/]*$/, '');
const asks = (file: string, source: string) => source.split(/\r?\n/).some((line) => readsInput(line, file));

/** O console lê UTF-8, e o Java escreve na codificação do Windows se ninguém disser outra (stdout.encoding, do JDK 19). */
const JAVA_CONSOLE = { console: 'internalConsole', encoding: 'UTF-8', vmArgs: '-Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8' };

/**
 * O programa em Lua acaba antes de o debugger mandar ao painel a última linha escrita e o aviso de que chegou ao fim.
 * O Lua roda isto antes do programa, e o __gc, na saída: ele espera um instante. No 5.1, só userdata tem __gc.
 */
const LUA_WAITS =
  'local t = newproxy and newproxy(true) or {} local m = newproxy and getmetatable(t) or {} ' +
  'm.__gc = function() local e = os.clock() + 0.15 repeat until os.clock() > e end ' +
  'if not newproxy then setmetatable(t, m) end debug.getregistry()[t] = t';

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
      ...(asks(file, source) ? { console: 'integratedTerminal' } : JAVA_CONSOLE),
    }),
  ],
  [
    /\.php$/i,
    (file, source) => ({
      type: 'php',
      program: file,
      cwd: folder(file),
      stopOnEntry: true,
      // Porta livre, e o Xdebug ligado só nesta execução: quem está começando não mexeu no php.ini.
      port: 0,
      runtimeArgs: ['-dxdebug.start_with_request=yes'],
      env: { XDEBUG_MODE: 'debug,develop', XDEBUG_CONFIG: 'client_port=${port}' },
      // Sem isto, ele para mais uma vez no return, com uma $__RETURN_VALUE que a pessoa não escreveu.
      xdebugSettings: { breakpoint_include_return_value: 0 },
      ...(asks(file, source) ? { console: 'integratedTerminal', stream: { stdout: 1 } } : { console: 'internalConsole' }),
    }),
  ],
  // No terminal, o Dart não conta ao painel o que o programa escreve: só vai para lá quem lê do teclado.
  [/\.dart$/i, (file, source) => ({ type: 'dart', program: file, cwd: folder(file), console: asks(file, source) ? 'terminal' : 'debugConsole' })],
  [
    /\.lua$/i,
    (file, source) => ({
      type: 'lua',
      program: file,
      cwd: folder(file),
      stopOnEntry: true,
      env: { LUA_INIT: LUA_WAITS },
      ...(asks(file, source) ? { console: 'integratedTerminal', outputCapture: ['print', 'io.write'] } : { console: 'internalConsole' }),
    }),
  ],
];

/** Precisam de um preparo antes de o debugger abrir. */
const PREPARED = /\.(?:rs|rb)$/i;
const titled = (file: string) => `Code Scope: ${baseName(file)}`;

/**
 * As funções da biblioteca do Rust, com os nomes do GNU ("<[i32]>::swap", "<i32 as alloc::...>::to_string") e do MSVC
 * ("core::slice::impl$0::swap<i32>"). O que a pessoa escreveu num impl começa pelo nome do programa dela.
 */
const RUST_LIBRARY = '^<?(&|\\[|(std|core|alloc)::|[a-z0-9_]+>|[a-z0-9_]+ as (std|core|alloc)::)';

/** O Rust compilado, parado no main. A saída vai para dois arquivos: no Windows, o CodeLLDB não a conta ao painel. */
export const rustConfig = (file: string, made: Compiled & { cwd: string }, screen: string, errors: string): RunConfig => ({
  type: 'lldb',
  request: 'launch',
  name: titled(file),
  program: made.program,
  cwd: made.cwd,
  sourceLanguages: ['rust'],
  // stopOnEntry pararia no código de máquina, antes do main.
  preRunCommands: [`breakpoint set --one-shot true --name ${made.crate}::main`, `settings set target.process.thread.step-avoid-regexp ${RUST_LIBRARY}`],
  // Com terminal: 'console', o CodeLLDB ignora o stdio.
  terminal: 'integrated',
  stdio: [null, screen, errors],
});

/**
 * Depois do main, o editor pede o código de máquina para mostrar. Ninguém no primeiro dia quer ver isso, e no Windows,
 * com o programa feito pelo compilador da Microsoft, o CodeLLDB 1.12 cai ao responder. A extensão dele já pôs aqui os
 * ajustes da pessoa.
 */
export const withoutDisassembly = <T extends object>(config: T & { _adapterSettings?: object }) => ({ ...config, _adapterSettings: { ...config._adapterSettings, showDisassembly: 'never' } });

/** O Ruby já está aberto num terminal nosso, esperando o debugger. O launch da extensão não para na entrada nem conta a saída. */
export const rubyConfig = (file: string, port: number): RunConfig => ({ type: 'rdbg', request: 'attach', name: titled(file), debugPort: `127.0.0.1:${port}`, localfs: true });

const RUBY_UTF8 = "system('chcp 65001 > NUL'); exec(RbConfig.ruby, *ARGV)";

/**
 * No Windows, o Ruby 3 guarda o caminho do programa na página de código do console: "lição" chega ao debugger como
 * "li??o", e nem o require_relative acha os vizinhos. No Windows em inglês, nem o próprio arquivo é achado. Com o
 * console em UTF-8 o nome fica inteiro.
 */
export const rubyUtf8 = (args: string[], file: string, platform: string): string[] => (platform === 'win32' && /[^ -~]/.test(file) ? ['-e', RUBY_UTF8, '--', ...args] : args);

/** O programa parado antes da primeira linha, com a porta que ele escolheu escrita num arquivo. */
export const rubyArgs = (rdbg: string, file: string, port: string, platform: string): string[] =>
  rubyUtf8([rdbg, '--open', '--stop-at-load', '--host=127.0.0.1', `--port=0:${port}`, '--', file], file, platform);

/** O arquivo com o que o programa em Ruby escreve. */
export const RUBY_SCREEN_ENV = 'CODE_SCOPE_SCREEN';

/**
 * O script de início do debugger do Ruby (RUBY_DEBUG_INIT_SCRIPT): copia para um arquivo o que o programa escreve, e
 * deixa o debugger contar ao editor o erro que ninguém tratou. Ele manda uma lista de linhas para uma conversa que só
 * aceita texto, e quebrava ali (gem debug 1.11). Com o nome <internal:...>, o debugger não entra neste código.
 */
export const RUBY_SCREEN = `if (path = ENV['${RUBY_SCREEN_ENV}'])
  eval(<<~'RUBY', binding, '<internal:code-scope>', 1)
    screen = File.open(path, 'ab')
    screen.sync = true
    $stdout.singleton_class.prepend(Module.new { define_method(:write) { |*parts| screen.write(*parts); super(*parts) } })
    $stdout.sync = true
    DEBUGGER__::SESSION.instance_variable_get(:@ui).define_singleton_method(:puts) { |text = nil| super(text.is_a?(Array) ? text.join("\n") : text) }
  RUBY
end
`;

/** Sem pasta aberta, o editor recusa o ${workspaceFolder} que a extensão do Lua acrescenta: vale a pasta do arquivo. */
export function withoutFolder<T extends object>(config: T & { cwd?: unknown }): T {
  const swap = (value: unknown): unknown =>
    typeof value === 'string' ? value.replaceAll('${workspaceFolder}', String(config.cwd))
    : Array.isArray(value) ? value.map(swap)
    : value;
  return Object.fromEntries(Object.entries(config).map(([key, value]) => [key, swap(value)])) as T;
}

export function canRun(file: string): boolean {
  return PREPARED.test(file) || CONFIGS.some(([files]) => files.test(file));
}

export function runConfig(file: string, source: string): RunConfig | undefined {
  const options = CONFIGS.find(([files]) => files.test(file))?.[1](file, source);
  return options && { type: options.type as string, request: 'launch', name: titled(file), ...options };
}
