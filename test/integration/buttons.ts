import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../../src/model/frame';
import { History } from '../../src/model/history';
import type { ToWebview } from '../../src/webview/scopeViewProvider';
import { api, waitFor as waitForLong } from './helpers';

/* Os botões do painel, clicados como a pessoa clica. */

/** Espera curta: um passo parado aqui é defeito, e o teste diz qual. */
export const waitFor = <T>(what: string, check: () => T | undefined, ms = 12_000) => waitForLong(what, check, ms);

type Waiting = Extract<ToWebview, { type: 'waiting' }>;
type Controls = Extract<ToWebview, { type: 'controls' }>;

/** Escreve o arquivo, abre no editor e clica em "Ver rodando". */
export async function openProgram(file: string, source: string, preserveFocus = false) {
  fs.writeFileSync(file, source);
  await vscode.window.showTextDocument(vscode.Uri.file(file), { preserveFocus });
  const cs = await api();
  let waiting: Waiting | undefined;
  let controls: Controls | undefined;
  const listener = cs.onPost((m) => {
    if (m.type === 'waiting') waiting = m;
    if (m.type === 'render') waiting = undefined;
    if (m.type === 'controls') controls = m;
  });
  vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
  const before = cs.snapshots();
  cs.click({ type: 'run' });
  await waitFor('a primeira linha', () => (cs.snapshots().length === 1 && cs.snapshots()[0] !== before[0]) || undefined, 240_000);
  return { cs, listener, controls: () => controls, waiting: () => waiting };
}

export type Run = Awaited<ReturnType<typeof openProgram>>;

/** "Próxima linha" até o programa acabar; responde quando ele pergunta. */
export async function walk(run: Run, answers: string[], button: 'next' | 'step-into' = 'next') {
  const questions: (string | undefined)[] = [];
  for (let k = 0; k < 40 && vscode.debug.activeDebugSession; k++) {
    const n = run.cs.snapshots().length;
    run.cs.click({ type: button });
    for (;;) {
      const what = await waitFor(`o passo ${k + 2}`, () => (run.cs.snapshots().length > n ? 'step' : !vscode.debug.activeDebugSession ? 'end' : run.waiting()?.on ? 'ask' : undefined), 60_000);
      if (what !== 'ask') break;
      // Numa máquina lenta, o texto da pergunta chega depois do campo. E o campo volta vazio quando a linha demora
      // a acabar depois da resposta: some sozinho no passo seguinte.
      const question = await waitFor('o texto da pergunta', () => run.waiting()?.question ?? (run.waiting()?.on ? undefined : 'nenhuma'));
      if (!run.waiting()?.on) continue;
      questions.push(question);
      assert.equal(run.waiting()?.canType, true, 'o terminal do programa não foi reconhecido');
      run.cs.click({ type: 'type', text: answers.shift() ?? '' });
      await waitFor('a pergunta sumir', () => !run.waiting()?.on || undefined);
    }
  }
  await waitFor('o fim do programa', () => run.cs.snapshots().at(-1)?.finished, 30_000);
  await new Promise((r) => setTimeout(r, 500));
  run.listener.dispose();
  const history = new History();
  const said = run.cs.snapshots().map((s) => {
    history.push(s);
    const step = history.current();
    return step ? `${s.line}: ${makeFrame(step, DEFAULT_FRAME_OPTIONS).explanation.join(' ')}` : '';
  });
  const step = history.current();
  const output = step && makeFrame(step, DEFAULT_FRAME_OPTIONS).output;
  fs.writeFileSync(path.join(__dirname, `dia1-${path.basename(run.cs.snapshots()[0].file)}.json`), JSON.stringify({ said, questions, output, snapshots: run.cs.snapshots() }, null, 2));
  return { said, questions, screen: `${output?.before}${output?.fresh}`, fresh: output?.fresh };
}
