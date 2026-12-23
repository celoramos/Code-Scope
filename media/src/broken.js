// @ts-check
// O programa que nem começou: a linha, o que falta e a mensagem original da linguagem.
import { byId, el } from './dom.js';
/** @typedef {import('./types.js').BrokenView} BrokenView */

const brokenEl = byId('broken');

/** @param {BrokenView | undefined} problem */
export function renderBroken(problem) {
  brokenEl.hidden = !problem;
  byId('empty').classList.toggle('is-broken', !!problem);
  if (!problem) return;
  byId('broken-title').textContent = problem.title;
  const num = el('span', 'code-num');
  num.textContent = String(problem.line);
  const code = el('code', 'code-text');
  code.textContent = problem.code ?? '';
  byId('broken-code').hidden = !problem.code;
  byId('broken-code').replaceChildren(num, code);
  byId('broken-text').replaceChildren(
    ...problem.sentences.map((text) => {
      const li = el('li', 'error-item');
      li.textContent = text;
      return li;
    }),
  );
  byId('broken-raw').textContent = problem.raw;
}
