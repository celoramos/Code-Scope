// @ts-check
// A tela do programa: o que ele escreveu, e o campo para responder quando ele espera alguém digitar.
import { byId, el, t, vscode } from './dom.js';
/** @typedef {import('./types.js').Output} Output */

const screenEl = byId('screen');
const screenText = byId('screen-text');
const hiddenEl = byId('screen-hidden');
const askEl = byId('ask');
const askForm = /** @type {HTMLFormElement} */ (byId('ask-form'));
const askInput = /** @type {HTMLInputElement} */ (byId('ask-input'));
const askTerminal = byId('ask-terminal');

/** @param {Output | undefined} output */
export function renderScreen(output) {
  screenEl.hidden = !output;
  if (!output) {
    screenText.replaceChildren();
    return;
  }
  const fresh = el('mark', 'is-fresh');
  fresh.textContent = output.fresh;
  screenText.replaceChildren(document.createTextNode(output.before), ...(output.fresh ? [fresh] : []));
  hiddenEl.hidden = output.hidden === 0;
  hiddenEl.textContent = t(output.hidden === 1 ? 'screenHidden1' : 'screenHidden', output.hidden);
  screenText.scrollTop = screenText.scrollHeight;
}

/** @param {{ on: boolean, question?: string, canType?: boolean }} waiting */
export function renderAsk({ on, question, canType }) {
  const opening = on && askEl.hidden;
  askEl.hidden = !on;
  askForm.hidden = !canType;
  askTerminal.hidden = !!canType;
  byId('ask-question').textContent = question || t('askAnswer');
  // Quem já estava no painel responde sem procurar o campo; quem está no editor continua lá.
  if (opening && canType && document.hasFocus()) askInput.focus();
}

askForm.addEventListener('submit', (e) => {
  e.preventDefault();
  vscode.postMessage({ type: 'type', text: askInput.value });
  askInput.value = '';
  askEl.hidden = true;
});
