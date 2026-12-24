// @ts-check
// As palavras da programação dentro das frases: um clique abre a definição logo abaixo, no próprio painel.
import { byId, el } from './dom.js';
/** @typedef {{ id: string, words: string[], text: string, kindOnly?: boolean }} Term */

/** @type {Term[]} */
const TERMS = JSON.parse(byId('glossary').textContent || '[]');
const cardEl = byId('term');

/** @type {Map<string, Term>} */
const byWord = new Map(TERMS.filter((g) => !g.kindOnly).flatMap((g) => g.words.map((w) => /** @type {[string, Term]} */ ([w.toLowerCase(), g]))));
// As mais compridas primeiro: "caso base" antes de "caso". Entre aspas é valor do programa, não palavra da frase.
const WORDS = new RegExp(`(?<![\\p{L}\\p{N}_$.'"\`])(?:${[...byWord.keys()].sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{N}_$(\\['"\`]|\\.\\p{L})`, 'giu');

/** Palavras que já viraram botão neste passo: na segunda vez, a pessoa já viu. @type {Set<string>} */
const seen = new Set();
/** @type {HTMLButtonElement | undefined} */
let opened;

/** Um passo novo: as definições abertas eram das frases de antes. */
export function startTerms() {
  seen.clear();
  close();
}

function close() {
  opened?.setAttribute('aria-expanded', 'false');
  opened = undefined;
  cardEl.hidden = true;
}

/**
 * @param {HTMLButtonElement} button
 * @param {Term} term
 */
function toggle(button, term) {
  const same = opened === button;
  close();
  if (same) return;
  opened = button;
  button.setAttribute('aria-expanded', 'true');
  // Perto de onde a pessoa clicou, sem cobrir nada.
  button.closest('ul, section')?.after(cardEl);
  const word = el('strong', 'term-word');
  word.textContent = (button.textContent ?? '').toLowerCase();
  cardEl.replaceChildren(word, `: ${term.text}`);
  cardEl.hidden = false;
}

/**
 * @param {string} word
 * @param {Term} term
 */
function termButton(word, term) {
  const button = /** @type {HTMLButtonElement} */ (el('button', 'term'));
  button.type = 'button';
  button.textContent = word;
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'term');
  button.addEventListener('click', () => toggle(button, term));
  return button;
}

/**
 * O texto com as palavras do glossário clicáveis, cada uma só na primeira vez.
 * @param {string} text
 * @returns {(string | HTMLElement)[]}
 */
export function withTerms(text) {
  /** @type {(string | HTMLElement)[]} */
  const out = [];
  let last = 0;
  for (const m of text.matchAll(WORDS)) {
    const term = byWord.get(m[0].toLowerCase());
    if (!term || seen.has(term.id)) continue;
    seen.add(term.id);
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(termButton(m[0], term));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * O tipo embaixo da caixa. Num painel com dez inteiros, o Tab passa por um só.
 * @param {string} label
 * @param {boolean} repeated
 */
export function kindTerm(label, repeated) {
  const term = TERMS.find((g) => g.words.includes(label));
  if (!term) {
    const plain = el('span', 'var-kind');
    plain.textContent = label;
    return plain;
  }
  const button = termButton(label, term);
  button.classList.add('var-kind');
  if (repeated) button.tabIndex = -1;
  return button;
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !opened) return;
  const button = opened;
  close();
  button.focus();
});
