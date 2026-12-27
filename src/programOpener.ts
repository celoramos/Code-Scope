import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings } from './config';
import { cargoProgram, dartMainLine, rustFailure, rustProblem, type Compiled } from './core/compiled';
import { RUBY_SCREEN, RUBY_SCREEN_ENV, rubyArgs, rubyConfig, rubyUtf8, runConfig, rustConfig, type RunConfig } from './core/runConfig';
import { ScreenFile } from './core/screenFile';
import { findTool, runTool } from './core/tools';
import { dartProblem, phpProblem, rubyProblem } from './model/compilerErrors';
import { readsInput } from './model/input';
import type { Tool } from './model/missingTools';
import type { SyntaxProblem } from './model/syntaxErrors';

/*
 * O que PHP, Ruby, Rust e Dart precisam antes de o debugger abrir: achar a ferramenta, conferir o arquivo,
 * compilar. O Lua não precisa de nada, porque o programa que o roda vem na extensão dele.
 */

/** Um programa pronto para o debugger, com o que é preciso limpar quando ele acabar. */
export interface Opening {
  config: RunConfig;
  /** O que o programa escreve, quando o debugger não conta. */
  screen?: ScreenFile;
  /** O que ele escreve no canal de erros. */
  errors?: ScreenFile;
  /** O terminal que nós abrimos; nos outros casos, quem abre é o debugger. */
  terminal?: vscode.Terminal;
  /** Onde o programa para, quando a linguagem não tem parada na entrada. */
  breakpoint?: vscode.SourceBreakpoint;
  /** A pasta temporária desta execução. */
  folder?: string;
}

/** O programa não começa: falta uma ferramenta, há um erro no código, ou a ferramenta falhou por outro motivo. */
export type NotOpened = { missing: Tool } | { problem: SyntaxProblem } | { failed: string };

/** A primeira compilação de um projeto em Rust baixa e compila as dependências dele. */
const CARGO_MS = 10 * 60_000;
const RUSTC_MS = 120_000;
/** Do comando até o Ruby dizer em que porta está esperando. */
const RUBY_OPENS_MS = 30_000;

const newFolder = () => fs.mkdtemp(path.join(os.tmpdir(), 'code-scope-'));
const setting = (name: string) => vscode.workspace.getConfiguration().get<string>(name)?.trim() || undefined;

export async function closeOpening(opening: Opening): Promise<void> {
  removeBreakpoint(opening);
  opening.terminal?.dispose();
  if (opening.folder) await removeFolder(opening.folder);
}

/** No Windows, o arquivo do programa que acabou agora ainda fica preso por um instante. */
const removeFolder = (folder: string) => fs.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);

export function removeBreakpoint(opening: Opening) {
  if (opening.breakpoint) vscode.debug.removeBreakpoints([opening.breakpoint]);
  opening.breakpoint = undefined;
}

export async function openProgram(doc: vscode.TextDocument): Promise<Opening | NotOpened> {
  const file = doc.fileName;
  if (/\.php$/i.test(file)) return openPhp(doc);
  if (/\.rb$/i.test(file)) return openRuby(doc);
  if (/\.rs$/i.test(file)) return openRust(doc);
  if (/\.dart$/i.test(file)) return openDart(doc);
  return { config: configOf(doc) };
}

function configOf(doc: vscode.TextDocument): RunConfig {
  const config = runConfig(doc.fileName, doc.getText());
  if (!config) throw new Error(`sem configuração para ${path.basename(doc.fileName)}`);
  return config;
}

/** O Xdebug vem separado do PHP, e sem ele o programa roda inteiro sem parar. */
async function openPhp(doc: vscode.TextDocument): Promise<Opening | NotOpened> {
  const php = setting('php.debug.executablePath') ?? findTool('php');
  if (!php) return { missing: 'php' };
  // Sem isto, um php.ini com o Xdebug ligado tenta falar com um debugger já nesta conferência.
  const env = { ...process.env, XDEBUG_MODE: 'off' };
  const [about, check] = await Promise.all([
    runTool(php, ['-r', "echo PHP_BINARY, PHP_EOL, extension_loaded('xdebug') ? 'xdebug' : 'none';"], { env }),
    runTool(php, ['-d', 'display_errors=1', '-l', doc.fileName], { env }),
  ]);
  const problem = phpProblem(`${check.out}\n${check.errors}`);
  if (problem) return { problem: { ...problem, file: doc.fileName } };
  const [binary, xdebug] = about.out.trim().split(/\r?\n/).slice(-2);
  if (about.ok && xdebug === 'none') return { missing: 'xdebug' };
  // Um php.bat (Herd, Scoop) só abre pelo shell: vai o PHP que está por trás dele.
  return { config: { ...configOf(doc), runtimeExecutable: about.ok && binary ? binary : php } };
}

const DART_SETTINGS = ['dart.sdkPath', 'dart.flutterSdkPath'];

async function openDart(doc: vscode.TextDocument): Promise<Opening | NotOpened> {
  // Antes de achar o SDK, a extensão do Dart recusa o programa.
  await vscode.extensions.getExtension('dart-code.dart-code')?.activate();
  const problem = dartError(doc);
  if (problem) return { problem };
  const config = configOf(doc);
  const line = dartMainLine(doc.getText());
  if (line === undefined) return { config };
  const taken = vscode.debug.breakpoints.some((b) => b instanceof vscode.SourceBreakpoint && b.enabled && b.location.range.start.line === line - 1 && b.location.uri.toString() === doc.uri.toString());
  if (taken) return { config };
  const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(doc.uri, new vscode.Position(line - 1, 0)));
  vscode.debug.addBreakpoints([breakpoint]);
  return { config, breakpoint };
}

/** Com um erro sublinhado, a extensão do Dart não abre o programa: pergunta, ou recusa. */
export function dartError(doc: vscode.TextDocument): SyntaxProblem | undefined {
  const error = vscode.languages
    .getDiagnostics(doc.uri)
    .filter((d) => d.severity === vscode.DiagnosticSeverity.Error)
    .sort((a, b) => a.range.start.line - b.range.start.line)[0];
  return error && dartProblem(doc.fileName, error.range.start.line + 1, error.message.split('\n')[0]);
}

/** A extensão do Dart recusou o programa, e o motivo não está no código. */
export const dartMissing = (): boolean => !DART_SETTINGS.some(setting) && !findTool('dart') && !findTool('flutter');

/**
 * Onde está o Ruby de verdade e o rdbg da gem debug. O gem install costuma deixar o rdbg fora do PATH no Linux e no
 * macOS. A 1.7.2 é a primeira que escreve num arquivo a porta que escolheu.
 */
const RUBY_FINDS_RDBG = "puts RbConfig.ruby, Gem::Specification.find_by_name('debug', '>= 1.7.2').bin_file('rdbg')";

/**
 * O programa abre num terminal nosso, parado, e a extensão do Ruby conecta nele. Aberto por ela, ele não para na
 * primeira linha, e o painel não fica sabendo o que ele escreve.
 */
async function openRuby(doc: vscode.TextDocument): Promise<Opening | NotOpened> {
  const ruby = findTool('ruby');
  if (!ruby) return { missing: 'ruby' };
  const file = doc.fileName;
  // Na pasta do programa: o rbenv e o asdf escolhem a versão do Ruby por ela.
  const cwd = path.dirname(file);
  const [check, gem] = await Promise.all([runTool(ruby, rubyUtf8(['-c', file], file, process.platform), { cwd }), runTool(ruby, ['-e', RUBY_FINDS_RDBG], { cwd })]);
  const problem = rubyProblem(check.errors, file);
  if (problem) return { problem };
  const [binary, rdbg] = gem.out.trim().split(/\r?\n/).slice(-2);
  if (!gem.ok || !rdbg) return { missing: 'rdbg' };

  const folder = await newFolder();
  const [script, port, screen] = ['start.rb', 'port', 'screen'].map((name) => path.join(folder, name));
  await fs.writeFile(script, RUBY_SCREEN);
  const terminal = vscode.window.createTerminal({
    name: 'Code Scope',
    cwd,
    // Um ruby.bat só abre pelo shell: vai o Ruby que está por trás dele.
    shellPath: /\.(?:bat|cmd)$/i.test(ruby) ? binary : ruby,
    shellArgs: rubyArgs(rdbg, file, port, process.platform),
    env: {
      [RUBY_SCREEN_ENV]: screen,
      RUBY_DEBUG_INIT_SCRIPT: script,
      // O erro que ninguém tratou para o programa, em vez de só encerrar.
      RUBY_DEBUG_POSTMORTEM: String(readSettings().pauseOnErrors),
    },
  });
  const opening = { config: rubyConfig(file, 0), screen: new ScreenFile(screen), terminal, folder };
  const number = await rubyPort(port, terminal);
  if (number === undefined) {
    await closeOpening(opening);
    return { failed: '' };
  }
  // Quem vai digitar vê o terminal, como nas outras linguagens.
  if (doc.getText().split(/\r?\n/).some((line) => readsInput(line, file))) terminal.show(true);
  return { ...opening, config: rubyConfig(file, number) };
}

/** O Ruby escolhe uma porta livre e escreve o número dela neste arquivo. */
async function rubyPort(file: string, terminal: vscode.Terminal): Promise<number | undefined> {
  for (const start = Date.now(); Date.now() - start < RUBY_OPENS_MS && !terminal.exitStatus; ) {
    const port = Number(await fs.readFile(file, 'utf8').catch(() => ''));
    if (port > 0) return port;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return undefined;
}

async function openRust(doc: vscode.TextDocument): Promise<Opening | NotOpened> {
  const file = doc.fileName;
  const folder = await newFolder();
  const root = await cargoRoot(file);
  const made = root ? await buildCargo(root, file) : await buildRust(file, folder);
  if (!('program' in made)) {
    await removeFolder(folder);
    return made;
  }
  const [screen, errors] = ['screen', 'errors'].map((name) => path.join(folder, `${name}.txt`));
  await Promise.all([fs.writeFile(screen, ''), fs.writeFile(errors, '')]);
  return { config: rustConfig(file, { ...made, cwd: root ?? path.dirname(file) }, screen, errors), screen: new ScreenFile(screen), errors: new ScreenFile(errors), folder };
}

/** A pasta do projeto em Rust, se o arquivo é parte de um: o Cargo só compila o que está em src, examples ou tests. */
async function cargoRoot(file: string): Promise<string | undefined> {
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const found = await fs.stat(path.join(dir, 'Cargo.toml')).catch(() => undefined);
    if (found?.isFile()) return /^src[\\/]/.test(path.relative(dir, file)) ? dir : undefined;
  }
  return undefined;
}

/** A função main que falta, dita como o rustc diz. */
const withoutMain = (file: string): NotOpened => ({ problem: { file, line: 1, type: 'error', message: '`main` function not found', language: 'rust' } });

async function buildCargo(root: string, file: string): Promise<Compiled | NotOpened> {
  const cargo = findTool('cargo');
  if (!cargo) return { missing: 'cargo' };
  const built = await runTool(cargo, ['build', '--message-format=json', '--manifest-path', path.join(root, 'Cargo.toml')], { cwd: root, timeout: CARGO_MS });
  if (built.ok) return cargoProgram(built.out, file) ?? withoutMain(file);
  const problem = rustProblem(built.out, root);
  return problem ? { problem } : rustFailure(built.out.includes('"level":"error"') ? built.out : built.errors);
}

async function buildRust(file: string, folder: string): Promise<Compiled | NotOpened> {
  const rustc = findTool('rustc');
  if (!rustc) return { missing: 'rustc' };
  const crate = 'code_scope';
  const program = path.join(folder, process.platform === 'win32' ? `${crate}.exe` : crate);
  const built = await runTool(rustc, ['-g', '--edition', '2021', '--crate-name', crate, '--error-format=json', '-o', program, file], { cwd: folder, timeout: RUSTC_MS });
  if (built.ok) return { program, crate };
  const problem = rustProblem(built.errors, folder);
  return problem ? { problem } : rustFailure(built.errors);
}
