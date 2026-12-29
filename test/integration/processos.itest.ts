import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { MESSAGES } from '../../src/model/messages';
import type { Snapshot } from '../../src/model/snapshot';
import { api, debugFile, samplesRoot, waitFor } from './helpers';

/*
 * O programa que abre outro processo: o debugger abre uma sessão para ele no meio do debug. Os passos do programa têm
 * de continuar no painel, e o fim do outro processo não pode parecer o fim do programa. Parando dos dois lados, numa
 * thread ou num processo, cada um tem a própria história.
 */

const python = process.env.CODE_SCOPE_PYTHON ?? path.resolve(__dirname, '..', '.vscode-test', 'python', 'python.exe');
const fixture = (name: string) => path.resolve(samplesRoot, '..', 'test', 'fixtures', 'processos', name);

/** Anda do breakpoint até o programa acabar. Devolve os passos, o que o painel disse em cada um e quantos havia cada vez que ele disse que acabou. */
async function walk(file: string, breakpointLine: number, steps: number, config: vscode.DebugConfiguration, moreBreakpoints?: number[]) {
  const cs = await api();
  const ends: number[] = [];
  const said: string[] = [];
  let snaps: Snapshot[];
  const listening = cs.onPost((msg) => {
    if (msg.type === 'session' && msg.state === 'ended') ends.push(cs.snapshots().length);
    if (msg.type === 'render') said[msg.frame.step - 1] = msg.frame.explanation.join(' ');
  });
  try {
    snaps = await debugFile({ file, breakpointLine, moreBreakpoints, steps, config, dump: `processos-${path.basename(file).replace('.', '-')}` });
    await waitFor('o fim do programa', () => ends.length > 0 || undefined, 10_000);
  } finally {
    listening.dispose();
  }
  return { lines: snaps.map((s) => s.line), threads: snaps.map((s) => s.thread), said, ends, finished: snaps.at(-1)?.finished, printed: snaps.map((s) => s.printed ?? '').join('') };
}

const pythonConfig = (program: string, args: string[] = []): vscode.DebugConfiguration => ({
  type: 'debugpy',
  request: 'launch',
  name: 'Python processos',
  program,
  args,
  python,
  debugAdapterPython: python,
  debugLauncherPython: python,
  console: 'internalConsole',
});

describe('Programa que abre outro processo', () => {
  it('Python, multiprocessing: os passos ficam, e o painel só acaba com o programa', async function () {
    if (!fs.existsSync(python)) this.skip();
    const file = fixture('filho.py');
    const { lines, ends, finished, printed } = await walk(file, 9, 6, pythonConfig(file));
    assert.deepEqual(lines, [9, 10, 11, 12, 13, 14]);
    assert.equal(printed, '6\n');
    assert.ok(ends.every((n) => n === lines.length), `o painel disse que acabou com ${ends.join(', ')} passos`);
    assert.ok(finished, 'o último passo não diz que o programa chegou ao fim');
  });

  for (const other of ['thread', 'processo']) {
    it(`Python, breakpoint também dentro de outr${other === 'thread' ? 'a thread' : 'o processo'}: cada lado se compara só com ele mesmo`, async function () {
      if (!fs.existsSync(python)) this.skip();
      const file = fixture('dois_lados.py');
      // O programa espera o outro lado na linha 19: um F10 leva de um para o outro.
      const { lines, threads, said } = await walk(file, 17, 6, pythonConfig(file, [other]), [7, 20]);
      assert.deepEqual(lines, [17, 18, 19, 7, 8, 20, 21]);
      assert.deepEqual(threads, [undefined, undefined, undefined, 1, 1, undefined, undefined]);
      assert.deepEqual(said.map((text) => text.startsWith(MESSAGES.en.elsewhere)), [false, false, false, true, false, true, false]);
      assert.equal(said[4], 'resultado was created with the value 6.');
      assert.equal(said[6], 'total moved forward from 1 to 2.');
      assert.doesNotMatch(said.join(' '), /finished running|waits for it/);
    });
  }

  it('JavaScript, node:child_process: a mesma coisa, com a raiz que nunca para', async () => {
    const file = fixture('filho.js');
    const { lines, ends, finished } = await walk(file, 4, 5, { type: 'node', request: 'launch', name: 'JS processos', program: file, skipFiles: ['<node_internals>/**'] });
    // O js-debug para mais uma vez no fim do arquivo.
    assert.deepEqual(lines, [4, 5, 6, 7, 7]);
    assert.ok(ends.every((n) => n === lines.length), `o painel disse que acabou com ${ends.join(', ')} passos`);
    assert.ok(finished, 'o último passo não diz que o programa chegou ao fim');
  });
});
