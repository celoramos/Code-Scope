/*
 * Gera as páginas que vão dentro do plugin JetBrains, uma por idioma: o painel (src/host/standalone.ts, que
 * traz o painel, o modelo e o coletor) e a página que o "Salvar página" preenche com a execução.
 * Roda com: npx tsx jetbrains/bundle-panel.ts
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as esbuild from 'esbuild';
import { jetbrainsPage } from '../src/webview/jetbrainsPage';
import { viewerShell } from '../src/webview/viewerPage';

const root = path.resolve(__dirname, '..');
const out = path.join(__dirname, 'src', 'main', 'resources', 'codescope');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { standalone, viewer } = require('../esbuild.js') as Record<string, esbuild.BuildOptions>;

const bundle = (options: esbuild.BuildOptions) => esbuild.buildSync({ ...options, write: false, absWorkingDir: root }).outputFiles?.[0].text ?? '';
const css = (name: string) => bundle({ entryPoints: [path.join('media', 'css', name)], bundle: true, minify: true });
const panel = { css: css('index.css'), js: bundle(standalone) };
const page = { css: css('viewer.css'), js: bundle(viewer) };

fs.mkdirSync(out, { recursive: true });
for (const language of ['en', 'pt'] as const) {
  for (const [name, html] of [[`panel-${language}.html`, jetbrainsPage({ language, ...panel })], [`viewer-${language}.html`, viewerShell({ language, ...page })]]) {
    fs.writeFileSync(path.join(out, name), html);
    console.log(`${name}: ${(html.length / 1024).toFixed(0)} KB`);
  }
}
