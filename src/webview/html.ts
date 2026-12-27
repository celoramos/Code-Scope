import type { Language } from '../model/messages';
import { GLOSSARY } from './glossary';
import { PANEL_STRINGS } from './strings';

export interface PanelHtmlOptions {
  cspSource: string;
  cssUri: string;
  jsUri: string;
  nonce: string;
  /** Modo apresentação: o mesmo painel, com letra maior. */
  present: boolean;
  language: Language;
  /** Título da tela sem nada para mostrar, quando não é o do editor. */
  idle?: string;
}

const NEXT_ICON = '<svg class="icon-next" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 2.5h2v5.8h3L8 12.8 4 8.3h3z" /></svg>';
const PLAY_ICON = '<svg class="icon-play" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4L13 8z" /></svg>';

/** Cada idioma com o nome que ele mesmo se dá: quem não lê o atual acha o seu. */
const LANGUAGES: { id: Language; lang: string; name: string }[] = [
  { id: 'pt', lang: 'pt-BR', name: 'Português' },
  { id: 'en', lang: 'en', name: 'English' },
];

/** HTML do painel. Fica fora do provider para os testes montarem o painel sem o VS Code. */
export function panelHtml({ cspSource, cssUri: css, jsUri: js, nonce, present, language, idle }: PanelHtmlOptions): string {
  const { html: t, script } = PANEL_STRINGS[language];
  // JSON dentro de <script>: "<" escapado para nenhum texto fechar a tag.
  const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="${t.lang}"${present ? ' class="is-present"' : ''}>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}'; img-src data:;">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${css}">
  <title>Code Scope</title>
</head>
<body>
  <main id="app">
    <section id="lesson" class="lesson" aria-labelledby="lesson-title" hidden>
      <h2 id="lesson-title" class="lesson-title"></h2>
      <p id="lesson-marks" class="marks" aria-hidden="true"></p>
      <p id="lesson-text" class="lesson-text"></p>
      <p id="lesson-end" class="lesson-end" hidden>${t.lessonEnd}</p>
      <div id="lesson-actions" class="lesson-actions">
        <button id="lesson-next" class="run-button is-main" type="button"></button>
        <button id="lesson-list" class="link-button" type="button">${t.lessonList}</button>
        <button id="lesson-restore" class="link-button" type="button">${t.lessonRestore}</button>
      </div>
    </section>

    <section id="broken" class="error-card" role="alert" hidden>
      <h2 id="broken-title" class="error-title"></h2>
      <p id="broken-code" class="code-line broken-code"></p>
      <ul id="broken-text" class="error-text"></ul>
      <p id="broken-fix" class="broken-fix">${t.brokenFix}</p>
      <p id="broken-raw" class="error-raw"></p>
    </section>

    <section id="empty" class="empty">
      <div class="empty-art" aria-hidden="true">
        <p class="art-line"><span class="art-num">1</span><code class="art-code">${t.artName} = <span class="ink-number">18</span></code></p>
        <span class="art-box"><span class="art-name">${t.artName}</span><span class="art-value"><span class="ink-number">18</span></span></span>
      </div>
      <h2 id="empty-title" class="empty-title">${t.emptyIdle}</h2>
      <div id="run-first" class="run-first" hidden>
        <button id="run" class="run-button is-main" type="button">${PLAY_ICON}${t.run}</button>
        <p id="run-file" class="run-file"></p>
      </div>
      <div id="trail-start" class="trail-start" hidden>
        <button id="trail-go" class="run-button" type="button"></button>
        <p id="trail-marks" class="marks" aria-hidden="true"></p>
        <p id="trail-progress" class="trail-progress"></p>
      </div>
      <p id="run-or" class="run-or" hidden>${t.runOr}</p>
      <ol class="empty-steps">
        ${t.emptySteps.map((s) => `<li><span>${s}</span></li>`).join('\n        ')}
      </ol>
      <p id="missing-debugger" class="missing-debugger" hidden>
        <span id="missing-debugger-text"></span>
        <button id="install-debugger" class="link-button" type="button">${t.installDebugger}</button>
      </p>
      <button id="open-session" class="toggle-button" type="button">${t.openSession}</button>
    </section>

    <div id="controls" class="controls" role="group" aria-label="${t.controls}" hidden>
      <button id="next" class="run-button is-main" type="button">${NEXT_ICON}${PLAY_ICON}<span id="next-label"></span></button>
      <button id="into" class="run-button" type="button" hidden></button>
      <button id="play" class="run-button" type="button">
        ${PLAY_ICON}
        <svg class="icon-pause" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z" /></svg>
        <span id="play-label"></span>
      </button>
    </div>

    <header id="toolbar" class="toolbar" hidden>
      <nav class="stepper" aria-label="${t.history}">
        <button id="back" class="icon-button" type="button" aria-label="${t.previous}" title="${t.previousTitle}">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>
        </button>
        <input id="timeline" class="timeline" type="range" min="1" max="1" value="1" aria-label="${t.gotoStep}">
        <button id="forward" class="icon-button" type="button" aria-label="${t.next}" title="${t.nextTitle}">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
        </button>
        <span id="counter" class="counter"></span>
      </nav>
      <button id="live" class="link-button" type="button" hidden>${t.live}</button>
      <div class="program">
        <p class="location">
          <span id="file" class="location-file"></span>
          <span id="ended" class="badge" hidden>${t.sessionEnded}</span>
          <button id="predict-toggle" class="toggle-button" type="button" aria-pressed="false">${t.predictMode}</button>
        </p>
        <dl id="code" class="code-lines"></dl>
        <div id="condition" class="condition" hidden></div>
        <section id="predict" class="predict" aria-live="polite" hidden>
          <form id="predict-form" class="predict-form" hidden>
            <label id="predict-question" class="predict-question" for="predict-input"></label>
            <div class="predict-row">
              <input id="predict-input" class="predict-input" type="text" autocomplete="off" spellcheck="false">
              <button id="predict-save" class="predict-save" type="submit">${t.predictSave}</button>
            </div>
          </form>
          <div id="predict-choice" class="predict-choice" role="group" aria-labelledby="predict-choice-question" hidden>
            <p id="predict-choice-question" class="predict-question"></p>
            <button id="predict-yes" class="run-button" type="button">${t.yes}</button>
            <button id="predict-no" class="run-button" type="button">${t.no}</button>
          </div>
          <p id="predict-status" class="predict-status"></p>
        </section>
      </div>
    </header>

    <section id="ask" class="ask" aria-labelledby="ask-title" aria-live="polite" hidden>
      <h2 id="ask-title" class="ask-title">${t.askTitle}</h2>
      <form id="ask-form" hidden>
        <label id="ask-question" class="ask-question" for="ask-input"></label>
        <div class="ask-row">
          <input id="ask-input" class="predict-input" type="text" autocomplete="off" spellcheck="false">
          <button class="run-button is-main" type="submit">${t.askSend}</button>
        </div>
      </form>
      <p id="ask-terminal" class="ask-terminal" hidden>${t.askTerminal}</p>
    </section>

    <p id="status" class="status" role="status" aria-live="polite"></p>
    <section id="exercise" class="exercise" aria-label="${t.exercise}" hidden>
      <h2 id="exercise-title" class="exercise-title"></h2>
      <p id="exercise-goal" class="exercise-goal"></p>
      <ul id="exercise-checks" class="exercise-checks"></ul>
      <p id="exercise-status" class="exercise-status"></p>
    </section>
    <section id="error" class="error-card" role="alert" hidden>
      <h2 id="error-title" class="error-title"></h2>
      <ul id="error-text" class="error-text"></ul>
      <p id="error-raw" class="error-raw"></p>
    </section>
    <ul id="explanation" class="explanation" aria-live="polite" aria-label="${t.explanation}"></ul>
    <p id="term" class="term-card" aria-live="polite" hidden></p>
    <section id="notes" class="notes" aria-label="${t.notes}" hidden>
      <h3 id="notes-title" class="notes-title"></h3>
      <ul id="notes-list" class="notes-list"></ul>
    </section>
    <ul id="details" class="details" aria-label="${t.details}" hidden></ul>
    <section id="compare" class="compare" aria-labelledby="compare-title" hidden>
      <header class="compare-header">
        <h3 id="compare-title" class="compare-title"></h3>
        <button id="compare-close" class="link-button" type="button">${t.closeCompare}</button>
      </header>
      <table class="cost-table"><thead><tr id="compare-head"></tr></thead><tbody id="compare-rows"></tbody></table>
      <p id="compare-note" class="cost-note"></p>
    </section>
    <section id="calls" class="calls" aria-labelledby="calls-title" hidden>
      <header class="calls-header">
        <h3 id="calls-title" class="calls-title"></h3>
        <span id="calls-count" class="calls-count"></span>
      </header>
      <ol id="call-stack" class="call-stack"></ol>
      <p id="calls-rule" class="array-rule"></p>
    </section>
    <section id="call-tree" class="arrays heap" aria-label="${t.callTree}" hidden></section>
    <section id="vars-box" class="vars-box" aria-labelledby="vars-title" hidden>
      <h3 id="vars-title" class="block-title">${t.variables}</h3>
      <ul id="vars" class="vars" aria-labelledby="vars-title"></ul>
    </section>
    <section id="screen" class="screen" aria-labelledby="screen-title" hidden>
      <h3 id="screen-title" class="block-title">${t.screen}</h3>
      <p id="screen-hidden" class="screen-hidden" hidden></p>
      <pre id="screen-text" class="screen-text" tabindex="0" role="group" aria-labelledby="screen-title"></pre>
    </section>
    <p id="stats" class="stats" hidden></p>
    <details id="cost" class="cost" hidden>
      <summary id="cost-title"></summary>
      <table class="cost-table"><thead><tr id="cost-head"></tr></thead><tbody id="cost-rows"></tbody></table>
      <p id="cost-program" class="cost-note"></p>
    </details>
    <section id="arrays" class="arrays" aria-label="${t.arrays}"></section>
    <section id="maps" class="arrays heap" aria-label="${t.maps}" hidden></section>
    <section id="heap" class="arrays heap" aria-label="${t.objects}" hidden></section>
    <details id="trace" class="trace" open hidden>
      <summary class="trace-summary"><span id="trace-title" class="trace-title"></span><span id="trace-count" class="trace-count"></span></summary>
      <p id="trace-hidden" class="trace-note" hidden></p>
      <div class="trace-scroll"><table id="trace-table" class="trace-table"></table></div>
    </details>
    <footer id="tools" class="tools" hidden>
      <button id="details-toggle" class="toggle-button" type="button" aria-pressed="false">${t.detailsMode}</button>
      <details id="more" class="more">
        <summary class="more-title">${t.more}</summary>
        <div class="toolbar-actions">
          <button id="save-image" class="toggle-button" type="button">${t.saveImage}</button>
          <button id="save-gif" class="toggle-button" type="button">${t.saveGif}</button>
          <button id="save-page" class="toggle-button" type="button" title="${t.savePageTitle}" hidden>${t.savePage}</button>
          <button id="save-session" class="toggle-button" type="button">${t.saveSession}</button>
          <button id="compare-session" class="toggle-button" type="button">${t.compareSession}</button>
        </div>
        <form id="find" class="find" role="search">
          <input id="find-input" class="predict-input" type="search" placeholder="${t.find}" aria-label="${t.find}" autocomplete="off" spellcheck="false">
          <button id="find-prev" class="icon-button" type="button" aria-label="${t.findPrevious}" title="${t.findPrevious}">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" /></svg>
          </button>
          <button id="find-next" class="icon-button" type="submit" aria-label="${t.findNext}" title="${t.findNext}">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
          </button>
        </form>
      </details>
    </footer>
    <footer class="panel-foot">
      <p class="feedback"><button id="feedback" class="link-button" type="button">${t.feedback}</button></p>
      <div id="language" class="language" role="group" aria-label="${t.language}">
        ${LANGUAGES.map(({ id, lang, name }) => `<button class="language-option" type="button" lang="${lang}" data-language="${id}" aria-pressed="${id === language}">${name}</button>`).join('\n        ')}
      </div>
    </footer>
  </main>
  <script id="strings" type="application/json">${json({ ...script, ...(idle ? { idle } : {}) })}</script>
  <script id="glossary" type="application/json">${json(GLOSSARY[language])}</script>
  <script nonce="${nonce}" src="${js}"></script>
</body>
</html>`;
}
