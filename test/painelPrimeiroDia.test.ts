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
  it('sem variável nenhuma, não repete o que a explicação já disse', () => {
    const { doc, stop } = openPanel();
    stop(snap({}));
    assert.equal(text(doc, 'status'), '');
  });
});
