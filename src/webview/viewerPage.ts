import { createHash } from 'node:crypto';
import type { Language } from '../model/messages';
import { panelHtml } from './html';
import { VIEWER_STRINGS } from './strings';
import { escapeHtml, fillViewer, SESSION_MARK, swap } from './viewerSession';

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

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/** A página sem a execução, com o lugar dela marcado. */
export function viewerShell({ language, css, js }: Omit<ViewerPage, 'session'>): string {
  const t = VIEWER_STRINGS[language];
  const script = js.replace(/<\/script/gi, '<\\/script');
  const csp = `default-src 'none'; style-src ${sha(css)}; script-src ${sha(script)}; img-src data: blob:; base-uri 'none'; form-action 'none'`;
  let html = panelHtml({ cspSource: '', cssUri: '', jsUri: '', nonce: '', present: false, language, idle: t.idle });
  html = swap(html, /<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="${csp}">\n  <meta name="description" content="${escapeHtml(t.description)}">`);
  html = swap(html, '<link rel="stylesheet" href="">', `<style id="cs-css">${css}</style>`);
  html = swap(html, '<title>Code Scope</title>', `<title>${escapeHtml(t.pageTitle)}</title>`);
  html = swap(html, /<html lang="([^"]+)"/, `<html lang="${language === 'pt' ? 'pt-BR' : 'en'}" class="is-viewer"`);
  html = swap(
    html,
    '<main id="app">',
    `<header class="viewer-top">
    <h1 id="viewer-title" class="viewer-title">${escapeHtml(t.pageTitle)}</h1>
    <a class="viewer-link" href="${t.projectUrl}">${t.madeWith}</a>
  </header>
  <section id="source" class="source" aria-labelledby="source-title" hidden>
    <h2 id="source-title" class="source-title"></h2>
    <ol id="source-lines" class="source-lines" tabindex="0" aria-labelledby="source-title"></ol>
  </section>
  <main id="app">`,
  );
  // A página sai num idioma só: as frases do outro não estão nela.
  html = swap(html, /\n *<div id="language"[\s\S]*?<\/div>/, '');
  html = swap(html, /(?<=<button id="open-session"[^>]*>[^<]*<\/button>)/, `\n      <p class="viewer-note">${t.note}</p>`);
  return swap(html, /<script nonce="" src=""><\/script>/, `${SESSION_MARK}<script>${script}</script>`);
}

export function viewerHtml({ session, ...page }: ViewerPage): string {
  return fillViewer(viewerShell(page), page.language, session);
}
