// @ts-check
// A trilha "Primeiros passos": o convite na tela inicial e a lição aberta no editor.
// Sem a mensagem "trail" (nas IDEs JetBrains), nada disto aparece.
import { byId, el, t, vscode } from './dom.js';
import { current } from './state.js';
/** @typedef {import('./types.js').TrailView} TrailView */

/** @type {TrailView | undefined} */
let trail;
const startEl = byId('trail-start');
const lessonEl = byId('lesson');
const nextBtn = byId('lesson-next');

/** @param {'next' | 'list' | 'restore'} go */
const ask = (go) => () => vscode.postMessage({ type: 'trail', go });
byId('trail-go').addEventListener('click', ask('next'));
nextBtn.addEventListener('click', ask('next'));
byId('lesson-list').addEventListener('click', ask('list'));
byId('lesson-restore').addEventListener('click', ask('restore'));

/** @param {TrailView} view */
export function setTrail(view) {
  trail = view;
}

/**
 * Uma caixinha por lição: cheia com o desafio feito, marcada na que está aberta.
 * @param {HTMLElement} box
 * @param {number} [here] número da lição aberta
 */
function renderMarks(box, here) {
  box.replaceChildren(...(trail?.marks ?? []).map((done, k) => el('span', `mark${done ? ' is-done' : ''}${k + 1 === here ? ' is-here' : ''}`)));
}

export function renderTrail() {
  const lesson = trail?.lesson;
  const next = trail?.next;
  startEl.hidden = !trail || !!lesson || !next;
  if (trail && next) {
    renderMarks(byId('trail-marks'));
    byId('trail-go').classList.toggle('is-main', byId('run-first').hidden);
    byId('trail-go').textContent = trail.done > 0 ? t('trailContinue', next.title) : t('trailStart');
    byId('trail-progress').textContent = trail.done > 0 ? t('trailProgress', trail.done, trail.total) : t('trailAbout', trail.total);
  }

  // Numa lição, o caminho é um só: sem o passo a passo do breakpoint por perto.
  byId('empty').classList.toggle('is-lesson', !!lesson);
  lessonEl.hidden = !lesson;
  if (!trail || !lesson) return;
  renderMarks(byId('lesson-marks'), lesson.n);
  lessonEl.classList.toggle('is-done', lesson.done);
  const title = t('lessonTitle', lesson.n, trail.total, lesson.title);
  byId('lesson-title').textContent = lesson.done ? t('lessonDone', title) : title;
  const textEl = byId('lesson-text');
  textEl.textContent = lesson.text;
  // Com o programa andando, o código precisa ficar perto dos botões.
  textEl.hidden = !!current;
  byId('lesson-actions').hidden = !!current && !lesson.done;
  // Antes do desafio feito, "Próxima lição" ao lado de "Próxima linha" confundiria.
  nextBtn.hidden = !next || !lesson.done;
  nextBtn.textContent = next ? t('lessonNext', next.title) : '';
  byId('lesson-end').hidden = !!next || !lesson.done;
}
