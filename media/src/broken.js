// @ts-check
// O programa que nem começou: a linha, o que falta e a mensagem original da linguagem.
import { byId, el, painted } from './dom.js';
import { startTerms, withTerms } from './terms.js';
/** @typedef {import('./types.js').BrokenView} BrokenView */

const brokenEl = byId('broken');
const fixEl = byId('broken-fix');
const usualFix = fixEl.textContent;

/** @param {BrokenView | undefined} problem */
export function renderBroken(problem) {
  brokenEl.hidden = !problem;
  byId('empty').classList.toggle('is-broken', !!problem);
  if (!problem) return;
  startTerms();
  byId('broken-title').textContent = problem.title;
  const num = el('span', 'code-num');
  num.textContent = String(problem.line);
  const code = el('code', 'code-text');
  code.append(...painted(problem.code ?? '', problem.file));
  byId('broken-code').hidden = !problem.code;
  byId('broken-code').replaceChildren(num, code);
  byId('broken-text').replaceChildren(
    ...problem.sentences.map((text) => {
      const li = el('li', 'error-item');
      li.append(...withTerms(text));
      return li;
    }),
  );
  fixEl.textContent = problem.fix ?? usualFix;
  byId('broken-raw').textContent = problem.raw;
  byId('broken-raw').hidden = !problem.raw;
}
