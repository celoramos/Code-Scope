import * as assert from 'node:assert/strict';
import type { Snapshot } from '../src/model/snapshot';
import { GLOSSARY } from '../src/webview/glossary';
import { openPanel, texts, visible } from './panel';

/* As palavras da programação que aparecem nas frases: um clique e a definição aparece ali mesmo. */

const snap = (line: number, over: Partial<Snapshot> = {}): Snapshot => ({ line, file: '/p/a.py', arrays: [], pointers: [], ...over });
const term = (doc: Document, word: string) => [...doc.querySelectorAll<HTMLButtonElement>('button.term')].find((b) => b.textContent === word);

describe('glossário', () => {
  it('as mesmas palavras nos dois idiomas, cada uma em até duas frases curtas', () => {
    assert.deepEqual(GLOSSARY.pt.map((g) => g.id), GLOSSARY.en.map((g) => g.id));
    for (const g of [...GLOSSARY.pt, ...GLOSSARY.en]) {
      assert.ok(g.words.length > 0 && g.text.endsWith('.'), g.id);
      assert.ok(g.text.length <= 130, `${g.id}: ${g.text.length} letras`);
    }
  });

  it('a mesma palavra não tem duas definições', () => {
    for (const list of [GLOSSARY.pt, GLOSSARY.en]) {
      const words = list.flatMap((g) => g.words);
      assert.equal(new Set(words).size, words.length);
    }
  });
});

describe('painel: palavras clicáveis', () => {
  const condition = { keyword: 'if' as const, line: 2, text: 'x > 3', parts: [{ text: 'x > 3', value: false }], ops: [], result: false };
  const iff = snap(2, { code: 'if x > 3:', condition, scalars: [{ name: 'x', value: '1' }], block: { from: 3, to: 3 } });

  it('o clique abre a definição logo abaixo, e outro clique fecha', () => {
    const { doc, stop, errors } = openPanel();
    stop(snap(1, { code: 'x = 1' }));
    stop(iff);
    const button = term(doc, 'condição');
    assert.ok(button, 'a palavra da frase não virou botão');
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(visible(doc, 'term'), false);
    button.click();
    assert.equal(visible(doc, 'term'), true);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.match(doc.getElementById('term')?.textContent ?? '', /^condição: .*verdadeiro ou falso/);
    assert.equal(doc.getElementById('term')?.previousElementSibling?.id, 'explanation');
    button.click();
    assert.equal(visible(doc, 'term'), false);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(errors, []);
  });

  it('Esc fecha e devolve o foco; o próximo passo também fecha', () => {
    const { doc, stop } = openPanel();
    stop(snap(1, { code: 'x = 1' }));
    stop(iff);
    term(doc, 'condição')?.click();
    doc.dispatchEvent(new doc.defaultView!.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(visible(doc, 'term'), false);
    assert.equal(doc.activeElement?.textContent, 'condição');
    term(doc, 'condição')?.click();
    stop(snap(4, { scalars: [{ name: 'x', value: '1' }] }));
    assert.equal(visible(doc, 'term'), false);
  });

  it('o tipo embaixo da caixa também explica, sem encher o Tab de repetidos', () => {
    const { doc, stop } = openPanel();
    stop(snap(3, { scalars: [{ name: 'a', value: '1' }, { name: 'b', value: '2' }, { name: 'nome', value: "'Ana'" }] }));
    const kinds = [...doc.querySelectorAll<HTMLButtonElement>('#vars button.term')];
    assert.deepEqual(kinds.map((b) => b.textContent), ['inteiro', 'inteiro', 'texto']);
    assert.deepEqual(kinds.map((b) => b.tabIndex), [0, -1, 0]);
    kinds[2].click();
    assert.match(doc.getElementById('term')?.textContent ?? '', /^texto: /);
    assert.equal(doc.getElementById('term')?.previousElementSibling?.id, 'vars');
  });

  it('cada palavra vira botão uma vez por passo, e o nome de uma variável continua sendo código', () => {
    const { doc, stop } = openPanel();
    const lista = { name: 'lista', values: ['1'], length: 1, truncated: false };
    stop(snap(1, { code: 'lista = [1]' }));
    stop(snap(2, { arrays: [lista], scalars: [{ name: 'texto', value: '1' }] }));
    assert.ok(texts(doc, '#explanation .code').includes('texto'));
    const words = texts(doc, '#explanation button.term');
    assert.equal(new Set(words.map((w) => w.toLowerCase())).size, words.length);
  });
});
