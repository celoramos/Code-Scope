import * as assert from 'node:assert/strict';
import type { Snapshot } from '../src/model/snapshot';
import { openPanel, texts } from './panel';

/* O painel do primeiro dia: variáveis em caixas, a tela do programa e só o essencial à vista. */

const snap = (over: Partial<Snapshot>): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });
const text = (doc: Document, id: string) => doc.getElementById(id)?.textContent?.trim();

describe('painel: variáveis em caixas', () => {
  it('nome em cima, valor na caixa e o tipo embaixo', () => {
    const { doc, stop } = openPanel();
    stop(snap({ pointers: [{ name: 'idade', value: 18 }], scalars: [{ name: 'nome', value: "'Ana'" }, { name: 'cor', value: 'Cor.AZUL' }] }));
    const rows = [...doc.querySelectorAll('.var')].map((v) => [...v.children].map((c) => c.textContent));
    assert.deepEqual(rows, [['idade', '18', 'inteiro'], ['nome', "'Ana'", 'texto'], ['cor', 'Cor.AZUL']]);
    assert.equal(doc.getElementById('vars')?.getAttribute('aria-label'), 'Variáveis');
  });

  it('a que nasceu e a que mudou ficam marcadas', () => {
    const { doc, stop } = openPanel('en');
    stop(snap({}));
    stop(snap({ line: 2, pointers: [{ name: 'idade', value: 18 }] }));
    assert.equal(doc.querySelector('.var')?.className, 'var is-changed is-born');
    stop(snap({ line: 3, pointers: [{ name: 'idade', value: 19 }] }));
    assert.equal(doc.querySelector('.var')?.className, 'var is-changed');
    assert.deepEqual(texts(doc, '.var-kind'), ['whole number']);
  });
});

describe('painel: o que fica à vista', () => {
  it('o teste de mesa rola só a própria tabela: o código e a explicação não saem da tela', () => {
    const { doc, stop } = openPanel();
    const win = doc.defaultView as unknown as { Element: typeof Element };
    const scrolled: string[] = [];
    win.Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.tagName);
    };
    const box = doc.querySelector('.trace-scroll') as HTMLElement;
    const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top }) as DOMRect;
    win.Element.prototype.getBoundingClientRect = function (this: Element) {
      return this === box ? rect(100, 300) : this.tagName === 'TR' ? rect(380, 400) : rect(100, 120);
    };
    stop(snap({ pointers: [{ name: 'i', value: 0 }] }));
    assert.deepEqual(scrolled, []);
    assert.equal(box.scrollTop, 100);
  });

  it('sem variável nenhuma, não repete o que a explicação já disse', () => {
    const { doc, stop } = openPanel();
    stop(snap({}));
    assert.equal(text(doc, 'status'), '');
  });

  it('salvar, comparar e buscar ficam em "Mais opções", fechado', () => {
    const { doc, stop } = openPanel();
    stop(snap({}));
    const more = doc.getElementById('more') as HTMLDetailsElement;
    assert.equal(more.open, false);
    for (const id of ['save-image', 'save-gif', 'save-session', 'compare-session', 'find']) assert.ok(more.querySelector(`#${id}`), id);
    for (const id of ['predict-toggle', 'details-toggle']) assert.equal(more.querySelector(`#${id}`), null, id);
  });
});
