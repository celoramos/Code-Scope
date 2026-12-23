import * as assert from 'node:assert/strict';
import type { Snapshot } from '../src/model/snapshot';
import { openPanel, visible } from './panel';

/* O que a aparência do painel diz: o código primeiro, e a variável como uma caixa com nome. */

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });

describe('painel: o código primeiro', () => {
  it('entre os botões de andar e o código só fica a linha do tempo', () => {
    const { doc, stop } = openPanel();
    stop(snap({ code: 'x = 1' }));
    const code = doc.getElementById('code') as HTMLElement;
    const after = (id: string) => Boolean(code.compareDocumentPosition(doc.getElementById(id) as HTMLElement) & 4);
    for (const id of ['details-toggle', 'more']) assert.equal(after(id), true, id);
    assert.equal(after('timeline'), false);
    assert.equal(visible(doc, 'tools'), true);
  });

  it('sem passo nenhum, as ferramentas do passo não aparecem', () => {
    const { doc } = openPanel();
    assert.equal(visible(doc, 'tools'), false);
  });

  it('as variáveis têm título, e ele some quando não há nenhuma', () => {
    const { doc, stop } = openPanel();
    stop(snap());
    assert.equal(visible(doc, 'vars-box'), false);
    stop(snap({ line: 2, pointers: [{ name: 'x', value: 1 }] }));
    assert.equal(visible(doc, 'vars-box'), true);
    assert.equal(doc.getElementById('vars-title')?.textContent, 'Variáveis');
  });
});

describe('painel: a tela inicial mostra uma linha criando uma variável', () => {
  it('nos dois idiomas, e escondida do leitor de tela', () => {
    for (const [language, name] of [['pt', 'idade'], ['en', 'age']] as const) {
      const { doc } = openPanel(language);
      const art = doc.querySelector('.empty-art');
      assert.equal(art?.getAttribute('aria-hidden'), 'true');
      assert.equal(art?.querySelector('.art-code')?.textContent, `${name} = 18`);
      assert.equal(art?.querySelector('.art-name')?.textContent, name);
    }
  });
});
