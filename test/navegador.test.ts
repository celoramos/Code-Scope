import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import * as esbuild from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { linkFor, openLink } from '../src/core/shareLink';
import { parseRun, parseSession, serializeSession } from '../src/model/session';
import type { Snapshot } from '../src/model/snapshot';
import { viewerHtml } from '../src/webview/viewerPage';
import { axeJs, texts, visible } from './panel';

/*
 * A execução no navegador, sem VS Code: um arquivo HTML só (ou um link), com o código de um lado e o
 * painel do outro.
 */

const root = path.join(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { viewer } = require('../esbuild.js') as { viewer: esbuild.BuildOptions };
const js = esbuild.buildSync({ ...viewer, absWorkingDir: root, write: false }).outputFiles[0].text;

const source = 'x = 1\nif x > 0:\n    print("</script><b>oi")\nx = 2\n';
const snap = (line: number, over: Partial<Snapshot> = {}): Snapshot => ({ line, file: 'C:\\Users\\alguem\\ola.py', code: source.split('\n')[line - 1].trim(), arrays: [], pointers: [], ...over });
const steps = [snap(1), snap(2, { scalars: [{ name: 'x', value: '1' }] }), snap(4, { scalars: [{ name: 'x', value: '1' }] })];
const session = serializeSession(steps, { 'C:\\Users\\alguem\\ola.py': source });

async function openViewer(html: string, url = 'https://exemplo.test/') {
  const errors: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e.message));
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole, url });
  const win = dom.window as unknown as Window & { eval(code: string): unknown } & Record<string, unknown>;
  win.CSS = { escape: (s: string) => s };
  Object.assign(win, { DecompressionStream, Response, TextEncoder, TextDecoder, Uint8Array });
  dom.window.Element.prototype.scrollIntoView = () => {};
  win.eval(js);
  await new Promise((r) => setTimeout(r, 50));
  return { doc: dom.window.document, win, errors, click: (id: string) => dom.window.document.getElementById(id)?.click() };
}
const page = (over: Partial<Parameters<typeof viewerHtml>[0]> = {}) => viewerHtml({ language: 'pt', css: 'body{color:red}', js: 'void 0', session, ...over });

describe('sessão com o código', () => {
  it('leva o texto dos arquivos, sem as pastas do computador', () => {
    assert.doesNotMatch(session, /alguem/);
    const run = parseRun(session);
    assert.deepEqual(run?.sources, { 'ola.py': source });
    assert.equal(run?.snapshots.length, 3);
  });

  it('dois arquivos com o mesmo nome: nenhum código, em vez do código do outro', () => {
    const both = serializeSession(steps, { 'C:\\a\\ola.py': 'x = 1', 'C:\\b\\ola.py': 'y = 2', 'C:\\b\\util.py': 'z = 3' });
    assert.deepEqual(parseRun(both)?.sources, { 'util.py': 'z = 3' });
  });

  it('sessão antiga, sem o código, continua abrindo; código estranho é ignorado', () => {
    assert.equal(parseSession(serializeSession(steps))?.length, 3);
    assert.deepEqual(parseRun(serializeSession(steps))?.sources, {});
    assert.deepEqual(parseRun(JSON.stringify({ ...JSON.parse(session), sources: { 'a.py': 3, 'b.py': 'ok' } }))?.sources, { 'b.py': 'ok' });
  });
});

describe('execução num link', function () {
  this.timeout(20_000);
  it('vai e volta inteira, só com letras que cabem num endereço', async () => {
    const link = linkFor('https://exemplo.test/ver/', session);
    assert.match(link, /^https:\/\/exemplo\.test\/ver\/#s=[\w-]+$/);
    assert.ok(link.length < session.length);
    assert.equal(await openLink(new URL(link).hash), session);
  });

  it('endereço sem execução, cortado ou inflado de propósito não quebra a página', async () => {
    assert.equal(await openLink(''), undefined);
    assert.equal(await openLink('#outra-coisa'), undefined);
    const link = new URL(linkFor('https://exemplo.test/', session)).hash;
    assert.equal(await openLink(link.slice(0, 40)), undefined);
    assert.equal(await openLink('#s=%%%'), undefined);
    const bomb = new URL(linkFor('https://exemplo.test/', 'a'.repeat(30_000_000))).hash;
    assert.equal(await openLink(bomb), undefined);
  });
});

describe('página da execução', function () {
  this.timeout(20_000);
  it('é um arquivo só: nada é buscado fora, e só o script da página roda', () => {
    const html = page();
    assert.doesNotMatch(html, /<(?:script|img|link|iframe)[^>]+(?:src|href)=/);
    assert.match(html, /default-src 'none'/);
    assert.match(html, /script-src 'sha256-[\w+/=]+'/);
    assert.match(html, /style-src 'sha256-[\w+/=]+'/);
    assert.doesNotMatch(html, /unsafe-inline|nonce-/);
    // O texto do programa não fecha a tag em que ele viaja.
    assert.equal(html.match(/<\/script><b>oi/), null);
    assert.match(html, /<title>ola\.py, passo a passo<\/title>/);
    assert.match(html, /<html lang="pt-BR"/);
  });

  it('começa no primeiro passo, com o código ao lado e a linha marcada', async () => {
    const { doc, errors, click } = await openViewer(page());
    assert.deepEqual(errors, []);
    assert.equal(doc.getElementById('counter')?.textContent, 'Passo 1 de 3');
    assert.deepEqual(texts(doc, '#source-lines .source-text'), source.trimEnd().split('\n'));
    const line = () => doc.querySelector('#source-lines [aria-current="step"] .source-num')?.textContent;
    assert.equal(line(), '1');
    click('next');
    assert.equal(line(), '2');
    assert.match(doc.getElementById('explanation')?.textContent ?? '', /x foi criada valendo 1/);
    click('next');
    assert.equal(line(), '4');
    assert.equal(doc.getElementById('next-label')?.textContent, 'Rodar de novo');
    click('next');
    assert.equal(line(), '1');
  });

  it('um passo estragado no arquivo avisa quando chega nele, e os de antes continuam abrindo', async () => {
    const broken = serializeSession([steps[0], { ...steps[1], calls: 7 as unknown as Snapshot['calls'] }, steps[2]]);
    const { doc, errors, click } = await openViewer(page({ session: broken }));
    const status = () => doc.getElementById('status')?.textContent ?? '';
    assert.equal(status(), '');
    click('next');
    assert.equal(doc.getElementById('counter')?.textContent, 'Passo 2 de 3');
    assert.match(status(), /^Não consegui ler as variáveis deste passo/);
    // Não ler é diferente de não existir: o painel não diz que o programa não tem variáveis.
    assert.equal(doc.getElementById('explanation')?.textContent, 'O programa parou antes da linha 2, que ainda não rodou.');
    click('back');
    assert.equal(doc.getElementById('counter')?.textContent, 'Passo 1 de 3');
    assert.equal(status(), '');
    assert.deepEqual(errors, []);
  });

  it('o que só faz sentido no editor fica de fora', async () => {
    const { doc } = await openViewer(page());
    for (const id of ['save-page', 'empty', 'into']) assert.equal(visible(doc, id), false, id);
  });

  it('abre a execução que vem no endereço', async () => {
    const link = linkFor('https://exemplo.test/', session);
    const { doc } = await openViewer(page({ session: undefined }), link);
    assert.equal(doc.getElementById('counter')?.textContent, 'Passo 1 de 3');
    assert.equal(doc.title, 'ola.py, passo a passo');
  });

  it('sem execução, convida a abrir um arquivo; endereço quebrado diz o que houve', async () => {
    const empty = await openViewer(page({ session: undefined }));
    assert.equal(empty.doc.getElementById('empty-title')?.textContent, 'Abra uma execução salva');
    assert.equal(visible(empty.doc, 'open-session'), true);
    assert.equal(visible(empty.doc, 'source'), false);
    const broken = await openViewer(page({ session: undefined }), 'https://exemplo.test/#s=abc');
    assert.match(broken.doc.getElementById('status')?.textContent ?? '', /link.*incompleto/i);
  });

  it('sem violações de acessibilidade', async () => {
    const { win } = await openViewer(page());
    win.eval(axeJs);
    const axe = win.axe as { run(options: unknown): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> };
    const { violations } = await axe.run({ rules: { 'color-contrast': { enabled: false } } });
    assert.deepEqual(Array.from(violations, (v) => `${v.id}: ${v.nodes[0].html}`), []);
  });
});
