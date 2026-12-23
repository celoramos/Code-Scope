// @ts-check
// Ir para a próxima linha, entrar na função e tocar devagar. Quem manda no programa é a extensão:
// sem a mensagem "controls" (nas IDEs JetBrains), nada disto aparece.
import { byId, t, vscode } from './dom.js';
import { current } from './state.js';
/** @typedef {{ live: boolean, playing: boolean }} Controls */

/** @type {Controls | undefined} */
let controls;
const rowEl = byId('controls');
const nextBtn = byId('next');
const nextLabel = byId('next-label');
const intoBtn = byId('into');
const playBtn = byId('play');
const playLabel = byId('play-label');

nextBtn.addEventListener('click', () => vscode.postMessage({ type: 'next' }));
intoBtn.addEventListener('click', () => vscode.postMessage({ type: 'step-into' }));
playBtn.addEventListener('click', () => vscode.postMessage({ type: 'play' }));

/** @param {Controls} c */
export function setControls(c) {
  controls = c;
}

const isReviewing = () => !!current && current.step < current.total;

export function renderControls() {
  const reviewing = isReviewing();
  const moves = !!controls && (controls.live || reviewing);
  rowEl.hidden = !current || !moves;
  nextLabel.textContent = t('nextStep');
  const enters = controls?.live && !reviewing ? current?.enters : undefined;
  intoBtn.hidden = !enters;
  intoBtn.textContent = enters ? t('stepInto', enters) : '';
  playBtn.hidden = !moves;
  playBtn.classList.toggle('is-on', !!controls?.playing);
  playLabel.textContent = controls?.playing ? t('pause') : t('play');
}
