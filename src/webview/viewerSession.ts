import type { Language } from '../model/messages';
import { parseRun } from '../model/session';
import { VIEWER_STRINGS } from './strings';

/*
 * Põe uma execução dentro da página pronta (viewerPage.ts). Separado dela porque o plugin JetBrains faz isto
 * no navegador embutido da IDE, onde não há o node:crypto que assina o script e o estilo.
 */

/** Onde a execução entra na página. */
export const SESSION_MARK = '<!--session-->';

export const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** Troca um trecho que tem de estar lá: se o HTML do painel mudar, o teste avisa. */
export function swap(html: string, from: string | RegExp, to: string): string {
  if (typeof from === 'string' ? !html.includes(from) : !from.test(html)) throw new Error(`o HTML do painel mudou: ${from}`);
  return html.replace(from, () => to);
}

/** Sem execução, a página espera um link ou um arquivo. */
export function fillViewer(shell: string, language: Language, session?: string): string {
  if (session === undefined) return swap(shell, SESSION_MARK, '');
  const t = VIEWER_STRINGS[language];
  const file = parseRun(session)?.snapshots.at(0)?.file;
  let html = shell;
  if (file) {
    const title = escapeHtml(t.title(file));
    html = swap(html, `<title>${escapeHtml(t.pageTitle)}</title>`, `<title>${title}</title>`);
    html = swap(html, `class="viewer-title">${escapeHtml(t.pageTitle)}</h1>`, `class="viewer-title">${title}</h1>`);
  }
  return swap(html, SESSION_MARK, `<script id="session" type="application/json">${session.replace(/</g, '\\u003c')}</script>\n  `);
}
