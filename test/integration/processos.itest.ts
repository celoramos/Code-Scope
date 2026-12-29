import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import type { Snapshot } from '../../src/model/snapshot';
import { api, debugFile, samplesRoot, waitFor } from './helpers';

/*
 * O programa que abre outro processo: o debugger abre uma sessão para ele no meio do debug. Os passos do programa têm
 * de continuar no painel, e o fim do outro processo não pode parecer o fim do programa.
 */

const python = process.env.CODE_SCOPE_PYTHON ?? path.resolve(__dirname, '..', '.vscode-test', 'python', 'python.exe');
const fixture = (name: string) => path.resolve(samplesRoot, '..', 'test', 'fixtures', 'processos', name);

/** Anda do breakpoint até o programa acabar. Devolve os passos e quantos havia cada vez que o painel disse que acabou. */
async function walk(file: string, breakpointLine: number, steps: number, config: vscode.DebugConfiguration) {
  const cs = await api();
  const ends: number[] = [];
  let snaps: Snapshot[];
  const listening = cs.onPost((msg) => {
    if (msg.type === 'session' && msg.state === 'ended') ends.push(cs.snapshots().length);
  });
  try {
    snaps = await debugFile({ file, breakpointLine, steps, config, dump: `processos-${path.extname(file).slice(1)}` });
    await waitFor('o fim do programa', () => ends.length > 0 || undefined, 10_000);
  } finally {
    listening.dispose();
  }
  return { lines: snaps.map((s) => s.line), ends, finished: snaps.at(-1)?.finished, printed: snaps.map((s) => s.printed ?? '').join('') };
}

describe('Programa que abre outro processo', () => {
  it('Python, multiprocessing: os passos ficam, e o painel só acaba com o programa', async function () {
    if (!fs.existsSync(python)) this.skip();
    const file = fixture('filho.py');
    const { lines, ends, finished, printed } = await walk(file, 9, 6, {
      type: 'debugpy',
      request: 'launch',
      name: 'Python processos',
      program: file,
      python,
      debugAdapterPython: python,
      debugLauncherPython: python,
      console: 'internalConsole',
    });
    assert.deepEqual(lines, [9, 10, 11, 12, 13, 14]);
    assert.equal(printed, '6\n');
    assert.ok(ends.every((n) => n === lines.length), `o painel disse que acabou com ${ends.join(', ')} passos`);
    assert.ok(finished, 'o último passo não diz que o programa chegou ao fim');
  });

  it('JavaScript, node:child_process: a mesma coisa, com a raiz que nunca para', async () => {
    const file = fixture('filho.js');
    const { lines, ends, finished } = await walk(file, 4, 5, { type: 'node', request: 'launch', name: 'JS processos', program: file, skipFiles: ['<node_internals>/**'] });
    // O js-debug para mais uma vez no fim do arquivo.
    assert.deepEqual(lines, [4, 5, 6, 7, 7]);
    assert.ok(ends.every((n) => n === lines.length), `o painel disse que acabou com ${ends.join(', ')} passos`);
    assert.ok(finished, 'o último passo não diz que o programa chegou ao fim');
  });
});
