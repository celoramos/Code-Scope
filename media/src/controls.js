// @ts-check
// Rodar, ir para a próxima linha, entrar na função e tocar devagar. Quem manda no programa é a extensão:
// sem a mensagem "controls" (na página salva), nada disto aparece.
import { byId, t, vscode } from './dom.js';
import { current } from './state.js';
/** @typedef {{ run?: string, live: boolean, playing: boolean, starting?: boolean, page?: boolean }} Controls */

/** @type {Controls | undefined} */
let controls;
const rowEl = byId('controls');
const nextBtn = byId('next');
const nextLabel = byId('next-label');
const intoBtn = byId('into');
const playBtn = byId('play');
const playLabel = byId('play-label');
const runFirstEl = byId('run-first');

nextBtn.addEventListener('click', () => vscode.postMessage({ type: runsAgain() ? 'run' : 'next' }));
intoBtn.addEventListener('click', () => vscode.postMessage({ type: 'step-into' }));
playBtn.addEventListener('click', () => vscode.postMessage({ type: 'play' }));
byId('run').addEventListener('click', () => vscode.postMessage({ type: 'run' }));

/** @param {Controls} c */
export function setControls(c) {
  controls = c;
}

/** O programa foi pedido e ainda não parou na primeira linha. */
export const isStarting = () => !!controls?.starting;

/** O debugger ainda não respondeu à última parada. */
export const isSlow = () => !!controls?.slow;

const isReviewing = () => !!current && current.step < current.total;
/** Acabou e não há mais passo à frente: o botão principal passa a rodar de novo. */
const runsAgain = () => !!controls && !controls.live && !isReviewing();

export function renderControls() {
  const reviewing = isReviewing();
  const moves = !!controls && (controls.live || reviewing);
  rowEl.hidden = !current || !controls || (!moves && !controls.run);
  // O mesmo botão nos dois papéis: quem anda pelo teclado não perde o foco no fim do programa.
  nextBtn.classList.toggle('is-again', runsAgain());
  nextLabel.textContent = runsAgain() ? t('runAgain') : t('nextStep');
  const enters = controls?.live && !reviewing ? current?.enters : undefined;
  intoBtn.hidden = !enters;
  intoBtn.textContent = enters ? t('stepInto', enters) : '';
  playBtn.hidden = !moves;
  playBtn.classList.toggle('is-on', !!controls?.playing);
  playLabel.textContent = controls?.playing ? t('pause') : t('play');

  byId('save-page').hidden = !controls?.page;
  runFirstEl.hidden = !controls?.run || !!controls.starting;
  byId('run-or').hidden = runFirstEl.hidden;
  byId('run-file').textContent = controls?.run ? t('runFile', controls.run) : '';
}
