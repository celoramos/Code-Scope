// @ts-check
// Variáveis soltas e ponteiros.
import { byId, el, t, varsEl } from './dom.js';
import { colorOf } from './state.js';
import { kindTerm } from './terms.js';
/** @typedef {import('./types.js').Pointer} Pointer */
/** @typedef {import('./types.js').Scalar} Scalar */
/** @typedef {import('./types.js').Change} Change */

/** @type {Record<string, string>} */
const KIND = {
  integer: t('kindInteger'),
  decimal: t('kindDecimal'),
  number: t('kindNumber'),
  text: t('kindText'),
  letter: t('kindLetter'),
  boolean: t('kindBoolean'),
  none: t('kindNone'),
  function: t('kindFunction'),
  address: t('kindAddress'),
};

/** Cada tipo tem a cor que o tema dá a ele no debugger. @type {Record<string, string>} */
const INK = { integer: 'number', decimal: 'number', number: 'number', text: 'text', letter: 'text', boolean: 'boolean' };

/**
 * Uma caixa por variável, com o nome em cima e o tipo embaixo.
 * Variáveis simples: inteiros primeiro, depois boolean, char, String...
 * Quem é desenhado como seta (o i do laço, o ponteiro do C) leva a cor dela.
 * @param {Pointer[]} pointers
 * @param {Scalar[]} scalars
 * @param {Change[]} changes
 * @param {Set<string>} arrowNames
 * @param {Record<string, string>} [shadows] nomes que escondem outra variável, com o valor da escondida
 * @param {Record<string, string>} [kinds] número, texto...: o tipo de cada uma
 */
export function renderVars(pointers, scalars, changes, arrowNames, shadows = {}, kinds = {}) {
  const vars = changes.filter((c) => c.kind === 'pointer' || c.kind === 'scalar');
  const changed = new Set(vars.map((c) => c.name));
  // Quem acabou de nascer entra com destaque; quem saiu de escopo fica um passo, apagado.
  const born = new Set(vars.filter((c) => c.from === undefined).map((c) => c.name));
  /** Tipos que já apareceram neste passo. @type {Set<string>} */
  const explained = new Set();
  /** @param {string} n @param {string} v */
  const chip = (n, v) => {
    const li = el('li', changed.has(n) ? 'var is-changed' : 'var');
    if (born.has(n)) li.classList.add('is-born');
    const name = el('span', 'var-name');
    name.textContent = n;
    const value = el('span', 'var-value');
    const ink = INK[kinds[n]];
    const inside = el('span', ink ? `var-text ink-${ink}` : 'var-text');
    inside.textContent = v;
    value.append(inside);
    const box = el('span', 'var-box');
    box.append(name, value);
    li.append(box);
    const kind = KIND[kinds[n]];
    if (kind) {
      li.append(kindTerm(kind, explained.has(kind)));
      explained.add(kind);
    }
    if (shadows[n] !== undefined) {
      const hides = el('span', 'var-note');
      hides.textContent = t('hides', n, shadows[n]);
      li.append(hides);
    }
    return li;
  };
  const gone = vars
    .filter((c) => c.to === undefined && c.from !== undefined)
    .map((c) => {
      const li = chip(c.name ?? '', String(c.from));
      li.className = 'var is-gone';
      const note = el('span', 'var-note');
      note.textContent = t('outOfScope');
      li.append(note);
      return li;
    });
  varsEl.replaceChildren(
    ...[...pointers, ...scalars].map((v) => {
      const li = chip(v.name, String(v.value));
      if (arrowNames.has(v.name)) {
        li.classList.add('is-pointer');
        li.style.setProperty('--ptr', `var(--cs-ptr-${colorOf(v.name)})`);
      }
      return li;
    }),
    ...gone,
  );
  byId('vars-box').hidden = varsEl.children.length === 0;
}
