import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as esbuild from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Language } from '../src/model/messages';
import { VALUE_NAMES } from '../src/model/pointers';
import type { Snapshot } from '../src/model/snapshot';
import { panelHtml } from '../src/webview/html';
import type { FromWebview, ToWebview } from '../src/webview/scopeViewProvider';

const root = path.join(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { webview } = require('../esbuild.js') as { webview: esbuild.BuildOptions };
// O script do painel empacotado na hora, com as opções do build: o teste nunca roda um dist velho.
const mainJs = esbuild.buildSync({ ...webview, absWorkingDir: root, write: false }).outputFiles[0].text;
export const axeJs = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/** Snapshots coletados dos exemplos em Java com o debugger real (só os snapshots, sem o caminho local). */
export function fixture(name: string): Snapshot[] {
  return JSON.parse(fs.readFileSync(path.join(root, 'test', 'fixtures', 'panel', `${name}.json`), 'utf8'));
}

/** O painel de verdade (HTML e main.js) num DOM, com um VS Code falso do outro lado. */
export function openPanel(language: Language = 'pt') {
  const errors: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e.message));
  const html = panelHtml({ cspSource: '', cssUri: 'main.css', jsUri: 'main.js', nonce: 'n', present: false, language });
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const win = dom.window as unknown as Window & { eval(code: string): unknown; CSS: unknown; acquireVsCodeApi: unknown };
  const sent: FromWebview[] = [];
  win.acquireVsCodeApi = () => ({ postMessage: (m: FromWebview) => sent.push(m), getState: () => undefined, setState: () => {} });
  // O jsdom não tem CSS.escape (os nomes dos exemplos são simples) nem rolagem.
  win.CSS = { escape: (s: string) => s };
  dom.window.Element.prototype.scrollIntoView = () => {};
  win.eval(mainJs);

  const post = (msg: ToWebview) => win.dispatchEvent(new dom.window.MessageEvent('message', { data: msg }));
  const history = new History();
  const options = { valueNames: VALUE_NAMES, beginnerMode: true, language };
  const show = () => {
    const step = history.current();
    if (step) post({ type: 'render', frame: makeFrame(step, options) });
  };
  post({ type: 'session', state: 'running' });
  return {
    doc: dom.window.document,
    errors,
    sent,
    /** Uma parada do debugger: entra no histórico e é desenhada, como no F10. */
    stop(snapshot: Snapshot) {
      history.push(snapshot);
      show();
    },
    goto(step: number) {
      history.goto(step);
      show();
    },
    post,
  };
}

/** Roda o exemplo inteiro, passo a passo, e devolve o painel no último passo. */
export function replay(name: string, language: Language = 'pt', each?: (panel: ReturnType<typeof openPanel>, i: number) => void) {
  const panel = openPanel(language);
  fixture(name).forEach((s, i) => {
    panel.stop(s);
    each?.(panel, i);
  });
  assert.deepEqual(panel.errors, [], `erros no painel em ${name}`);
  return panel;
}

export const visible = (doc: Document, id: string) => !(doc.getElementById(id) as HTMLElement).hidden;
export const texts = (doc: Document, selector: string) => [...doc.querySelectorAll(selector)].map((e) => e.textContent ?? '');
