// @ts-check
// Modo de adivinhar.
import { byId, t, vscode } from './dom.js';
import { current } from './state.js';
/** @typedef {import('./types.js').Frame} Frame */

// ---------- Modo de adivinhar ----------
// O palpite fica guardado até o passo seguinte chegar; o placar fica no estado do painel.
/** @type {{ step: number, target: string, guess: string } | undefined} */
let pending;
/** Palpites de voltas à espera de o laço acabar, pela linha dele. @type {Map<number, string>} */
const rounds = new Map();
/** Passo cuja pergunta de sim ou não já foi respondida. @type {number | undefined} */
let answered;
/** Mostra o que a condição dava, depois do palpite. */
let reveal = () => {};
/** @type {{ on?: boolean, right?: number, total?: number }} */
const predictState = { ...((vscode.getState() ?? {}).predict ?? {}) };
const predictToggle = byId('predict-toggle');
const predictEl = byId('predict');
const predictForm = /** @type {HTMLFormElement} */ (byId('predict-form'));
const predictQuestion = byId('predict-question');
const predictInput = /** @type {HTMLInputElement} */ (byId('predict-input'));
const predictStatus = byId('predict-status');
const choiceEl = byId('predict-choice');
const nextBtn = byId('next');

/** @param {() => void} fn */
export function onReveal(fn) {
  reveal = fn;
}

export function resetPredict() {
  pending = undefined;
  answered = undefined;
  rounds.clear();
}

/** Depois do palpite, o Enter seguinte (ou o F10) anda. */
function focusStep() {
  if (byId('controls').hidden) vscode.postMessage({ type: 'focus-editor' });
  else nextBtn.focus();
}

/** "1 volta", "3 voltas". @param {string | number} n */
const countRounds = (n) => (Number(n) === 1 ? t('round') : t('rounds', n));

/** @param {boolean} right */
function count(right) {
  predictState.total = (predictState.total ?? 0) + 1;
  predictState.right = (predictState.right ?? 0) + (right ? 1 : 0);
  savePredict();
}

const score = () => (predictState.total ? t('predictScore', predictState.right ?? 0, predictState.total) : '');

function savePredict() {
  vscode.setState({ ...(vscode.getState() ?? {}), predict: predictState });
}

predictToggle.addEventListener('click', () => {
  predictState.on = !predictState.on;
  resetPredict();
  savePredict();
  if (current) renderPredict(current, undefined);
  reveal();
});

predictForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const guess = predictInput.value.trim();
  const asked = current?.prediction;
  if (!current || !asked || guess === '') return;
  if (asked.kind === 'rounds') {
    rounds.set(asked.line, guess);
    predictStatus.textContent = t('predictRoundsSaved', countRounds(guess));
  } else if (asked.kind === 'value') {
    pending = { step: current.step, target: asked.target, guess };
    predictStatus.textContent = t('predictSaved', pending.target, guess);
  }
  predictForm.hidden = true;
  focusStep();
});

for (const [id, guess] of /** @type {const} */ ([['predict-yes', true], ['predict-no', false]])) {
  byId(id).addEventListener('click', () => {
    const asked = current?.prediction;
    if (!current || (asked?.kind !== 'enter' && asked?.kind !== 'again')) return;
    answered = current.step;
    count(guess === asked.answer);
    const was = t(asked.answer ? 'predictWasTrue' : 'predictWasFalse');
    predictStatus.textContent = `${t(guess === asked.answer ? 'predictRightChoice' : 'predictWrongChoice', was)} ${score()}`;
    choiceEl.hidden = true;
    reveal();
    focusStep();
  });
}

/**
 * A pergunta deste passo ainda sem palpite; undefined quando não há o que perguntar.
 * @param {Frame} frame
 */
function asking(frame) {
  const p = frame.prediction;
  if (!predictState.on || !p || frame.step !== frame.total) return undefined;
  if (p.kind === 'rounds') return rounds.has(p.line) ? undefined : p;
  // Com um palpite das voltas guardado, perguntar a cada volta entregaria a conta.
  if (p.kind === 'again') return rounds.has(p.line) || answered === frame.step ? undefined : p;
  if (p.kind === 'enter') return answered === frame.step ? undefined : p;
  return pending?.step === frame.step ? undefined : p;
}

/**
 * O que a condição vai dar é a resposta: fica guardado até o palpite.
 * @param {Frame} frame
 */
export function hidesCondition(frame) {
  const kind = asking(frame)?.kind;
  return kind === 'enter' || kind === 'again';
}

/**
 * Confere o palpite do passo anterior e, se o modo estiver ligado, pergunta
 * pela próxima linha. Só pergunta no passo mais recente: no histórico o
 * aluno já sabe a resposta.
 * @param {Frame} frame
 * @param {string | undefined} verdict
 */
export function renderPredict(frame, verdict) {
  predictToggle.setAttribute('aria-pressed', String(!!predictState.on));
  predictToggle.classList.toggle('is-on', !!predictState.on);
  if (!predictState.on) {
    predictEl.hidden = true;
    return;
  }
  const asked = asking(frame);
  const choice = asked?.kind === 'enter' || asked?.kind === 'again';
  predictForm.hidden = !asked || choice;
  choiceEl.hidden = !choice;
  if (asked?.kind === 'enter') byId('predict-choice-question').textContent = t('predictEnter', asked.keyword, asked.text);
  else if (asked?.kind === 'again') byId('predict-choice-question').textContent = t('predictAgain', asked.text);
  else if (asked) {
    predictQuestion.textContent = asked.kind === 'rounds' ? t('predictRounds') : t('predictQuestion', asked.target);
    predictInput.value = '';
  }
  if (verdict) predictStatus.textContent = [verdict, score()].filter(Boolean).join(' ');
  else if (!pending) predictStatus.textContent = score();
  predictEl.hidden = !asked && !pending && predictStatus.textContent === '';
}

/**
 * O passo novo chegou: confere o palpite guardado com o valor de verdade.
 * @param {Frame} frame
 * @returns {string | undefined} a frase do resultado
 */
export function checkGuess(frame) {
  const loops = frame.loopsEnded.flatMap(({ line, rounds: n }) => {
    const guess = frame.step === frame.total ? rounds.get(line) : undefined;
    if (guess === undefined) return [];
    rounds.delete(line);
    const right = sameAnswer(guess, String(n));
    count(right);
    return [right ? t('predictRoundsRight', line, countRounds(n)) : t('predictRoundsWrong', line, countRounds(n), countRounds(guess))];
  });
  return [checkValue(frame), ...loops].filter(Boolean).join(' ') || undefined;
}

/**
 * @param {Frame} frame
 * @returns {string | undefined}
 */
function checkValue(frame) {
  if (!pending) return undefined;
  if (frame.step !== pending.step + 1) {
    // Voltou no histórico ou pulou passos: o palpite não vale para este passo.
    if (frame.step <= pending.step) pending = undefined;
    return undefined;
  }
  const actual = frame.answers?.[pending.target];
  const guess = pending;
  pending = undefined;
  if (actual === undefined) return undefined;
  const right = sameAnswer(guess.guess, actual);
  count(right);
  return right ? t('predictRight', guess.target, actual) : t('predictWrong', guess.target, actual, guess.guess);
}

/**
 * Mesma regra do modelo (src/model/predict.ts): sem aspas, sem espaços, 7 igual a 7.0.
 * @param {string} guess
 * @param {string} actual
 */
function sameAnswer(guess, actual) {
  /** @param {string} s */
  const clean = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  const a = clean(guess);
  const b = clean(actual);
  if (a === b) return true;
  const na = Number(a.replace(',', '.'));
  const nb = Number(b.replace(',', '.'));
  if (a !== '' && !Number.isNaN(na) && !Number.isNaN(nb)) return na === nb;
  return a.toLowerCase() === b.toLowerCase() && /^(true|false)$/i.test(a);
}
