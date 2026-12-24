import type { Language } from '../model/messages';
import { panelHtml } from './html';
import { swap } from './viewerSession';

/** O painel num HTML só, para o navegador embutido das IDEs JetBrains (jetbrains/bundle-panel.ts). */
export function jetbrainsPage({ language, css, js }: { language: Language; css: string; js: string }): string {
  let html = panelHtml({ cspSource: '', cssUri: 'main.css', jsUri: 'main.js', nonce: 'n', present: false, language });
  // O JCEF carrega o HTML de uma string: sem arquivos ao lado, o CSS e o script vão dentro.
  html = swap(html, /<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;">`);
  html = swap(html, '<link rel="stylesheet" href="main.css">', `<style id="cs-css">${css}</style>`);
  // O plugin troca este marcador pelas cores do tema da IDE antes de carregar.
  html = swap(html, '<html', '<html style="/*theme*/"');
  // Nestas IDEs, debugar é Shift+F9 e a próxima linha é F8.
  html = swap(html, '<kbd>F5</kbd>', '<kbd>Shift</kbd>+<kbd>F9</kbd>');
  html = swap(html, '<kbd>F10</kbd>', '<kbd>F8</kbd>');
  return swap(html, '<script nonce="n" src="main.js"></script>', `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`);
}
