import * as assert from 'node:assert/strict';
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { callChanges, toldCalls } from '../../src/model/calls';
import type { Snapshot } from '../../src/model/snapshot';
import { cDebugger, debugFile } from './helpers';

/*
 * A função do aluno que quem chama é a biblioteca: a comparação do qsort, a lambda do forEach, o ouvinte do emit.
 * Cada debugger mostra os quadros dela do seu jeito, e o caminho muda com o sistema: só o de verdade confere.
 */

interface Callback {
  file: string;
  /** A linha da chamada, a primeira da função e a que vem depois de tudo. */
  lines: [call: number, inside: number, after: number];
  /** Quem deve estar na pilha enquanto a função roda, de baixo para cima. */
  stack: string[];
  extension?: string;
  config: (file: string) => vscode.DebugConfiguration | undefined;
  before?: () => Promise<void>;
}

const dir = path.resolve(__dirname, '..', 'test', 'fixtures', 'biblioteca');

const onPath = (tool: string) => (process.env.PATH ?? '').split(path.delimiter).some((d) => ['.exe', ''].some((ext) => fs.existsSync(path.join(d, tool + ext))));

function compiled(compiler: string, file: string): vscode.DebugConfiguration | undefined {
  const debug = cDebugger() as { type: string } | undefined;
  if (!debug || !onPath(compiler)) return undefined;
  const program = path.join(__dirname, `${compiler}-ordena.exe`);
  const r = cp.spawnSync(compiler, ['-g', '-O0', file, '-o', program], { encoding: 'utf-8' });
  assert.equal(r.status, 0, `${compiler}: ${r.stderr}`);
  return { ...debug, request: 'launch', name: file, program, cwd: dir };
}

/** O debugger do Java só acha a classe depois que o language server terminou de carregar. */
async function javaReady() {
  const java = (await vscode.extensions.getExtension('redhat.java')?.activate()) as { serverReady?: () => Promise<boolean> } | undefined;
  await java?.serverReady?.();
}

const CASES: Record<string, Callback> = {
  'JavaScript, emit': { file: 'sino.js', lines: [7, 4, 9], stack: ['sino.js', 'anonymous'], config: (program) => ({ type: 'pwa-node', request: 'launch', name: 'sino', program }) },
  'Java, forEach': {
    file: 'Percorre.java',
    lines: [6, 7, 10],
    stack: ['main', 'anonymous'],
    extension: 'vscjava.vscode-java-debug',
    config: (mainClass) => ({ type: 'java', request: 'launch', name: 'Percorre', mainClass, console: 'internalConsole' }),
    before: javaReady,
  },
  'C real, qsort': { file: 'ordena.c', lines: [12, 5, 13], stack: ['main', 'antes'], config: (file) => compiled('gcc', file) },
  'C++ real, std::sort': { file: 'ordena.cpp', lines: [11, 5, 12], stack: ['main', 'antes'], config: (file) => compiled('g++', file) },
  'Go, sort.Slice': {
    // Numa pasta só dela: o Delve compila a pasta, e o Go recusa os arquivos de C.
    file: 'go/ordena.go',
    lines: [10, 11, 14],
    stack: ['main', 'anonymous'],
    extension: 'golang.go',
    config: (program) => (onPath('dlv') ? { type: 'go', request: 'launch', name: 'ordena', mode: 'debug', program } : undefined),
  },
};

describe('A biblioteca chama a função do aluno', function () {
  // O cppdbg às vezes não conecta no gdb ("Pipe hasn't been connected yet").
  this.retries(1);

  for (const [name, c] of Object.entries(CASES))
    it(`${name}: quem chamou continua na pilha`, async function () {
      const file = path.join(dir, c.file);
      const config = c.extension && !vscode.extensions.getExtension(c.extension) ? undefined : c.config(file);
      if (!config) return this.skip();
      const [call, inside, after] = c.lines;
      const here = (s: Snapshot) => path.basename(s.file) === path.basename(c.file);
      const snaps = await debugFile({ file, breakpointLine: call, moreBreakpoints: [inside, after], steps: 25, config, before: c.before, until: (s) => s.line === after && here(s), dump: `biblioteca-${path.basename(c.file)}` });
      const stacks = snaps.filter((s) => here(s) && s.line === inside).map((s) => s.calls?.map((f) => (f.program ? path.basename(s.file) : (f.kind ?? f.name))));
      const context = snaps.map((s) => `${path.basename(s.file)}:${s.line} ${JSON.stringify(s.calls?.map((f) => f.name))}`).join('\n');
      assert.ok(stacks.length >= 2, `a função devia rodar mais de uma vez\n${context}`);
      for (const stack of stacks) assert.deepEqual(stack, c.stack, context);
      // Quem chamou só espera: até a última linha, ele não termina nem começa de novo.
      const told = snaps.flatMap((s, k) => toldCalls(callChanges(snaps[k - 1], s)));
      assert.deepEqual(told.filter((x) => x.what === 'module' || x.name === 'main'), [], context);
    });
});
