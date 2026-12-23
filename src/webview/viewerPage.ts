import { createHash } from 'node:crypto';
import type { Language } from '../model/messages';
import { parseRun } from '../model/session';
import { panelHtml } from './html';
import { VIEWER_STRINGS } from './strings';

/*
 * O painel numa página solta, para abrir em qualquer navegador. Um arquivo só: o estilo, o script e a
 * execução vão dentro, e a página não busca nada fora.
 */

export interface ViewerPage {
  language: Language;
  /** dist/viewer.css e dist/viewer.js. */
  css: string;
  js: string;
  /** Sem ela, a página espera um link ou um arquivo. */
  session?: string;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/** Troca um trecho que tem de estar lá: se o HTML do painel mudar, o teste avisa. */
function swap(html: string, from: string | RegExp, to: string): string {
  if (typeof from === 'string' ? !html.includes(from) : !from.test(html)) throw new Error(`o HTML do painel mudou: ${from}`);
  return html.replace(from, () => to);
}

export function viewerHtml({ language, css, js, session }: ViewerPage): string {
  const t = VIEWER_STRINGS[language];
  const file = session === undefined ? undefined : parseRun(session)?.snapshots.at(0)?.file;
  const script = js.replace(/<\/script/gi, '<\\/script');
  const csp = `default-src 'none'; style-src ${sha(css)}; script-src ${sha(script)}; img-src data: blob:; base-uri 'none'; form-action 'none'`;
  let html = panelHtml({ cspSource: '', cssUri: '', jsUri: '', nonce: '', present: false, language, idle: t.idle });
  html = swap(html, /<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="${csp}">\n  <meta name="description" content="${escapeHtml(t.description)}">`);
  html = swap(html, '<link rel="stylesheet" href="">', `<style id="cs-css">${css}</style>`);
  html = swap(html, '<title>Code Scope</title>', `<title>${escapeHtml(file ? t.title(file) : t.pageTitle)}</title>`);
  html = swap(html, /<html lang="([^"]+)"/, `<html lang="${language === 'pt' ? 'pt-BR' : 'en'}" class="is-viewer"`);
  html = swap(
    html,
    '<main id="app">',
    `<header class="viewer-top">
    <h1 id="viewer-title" class="viewer-title">${escapeHtml(file ? t.title(file) : t.pageTitle)}</h1>
    <a class="viewer-link" href="${t.projectUrl}">${t.madeWith}</a>
  </header>
  <section id="source" class="source" aria-labelledby="source-title" hidden>
    <h2 id="source-title" class="source-title"></h2>
    <ol id="source-lines" class="source-lines" tabindex="0" aria-labelledby="source-title"></ol>
  </section>
  <main id="app">`,
  );
  html = swap(html, /(?<=<button id="open-session"[^>]*>[^<]*<\/button>)/, `\n      <p class="viewer-note">${t.note}</p>`);
  const data = session === undefined ? '' : `<script id="session" type="application/json">${session.replace(/</g, '\\u003c')}</script>\n  `;
  return swap(html, /<script nonce="" src=""><\/script>/, `${data}<script>${script}</script>`);
}
