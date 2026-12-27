import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { paint, paintLines, valueInk } from '../src/model/paint';
import type { Snapshot } from '../src/model/snapshot';
import { openPanel, texts, visible } from './panel';

/* O que a aparência do painel diz: o código primeiro, e cada tipo de valor com a sua cor. */

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });
const inks = (line: string, file: string) => paint(line, file).filter((p) => p.ink).map((p) => `${p.ink}:${p.text}`);

describe('cores do código', () => {
  it('texto, número, verdadeiro/falso, palavra da linguagem e comentário', () => {
    assert.deepEqual(inks("if nome == 'Ana' and x > 1.5:  # confere", 'a.py'), ['word:if', "text:'Ana'", 'word:and', 'number:1.5', 'note:# confere']);
    assert.deepEqual(inks('ok = True', 'a.py'), ['boolean:True']);
    assert.deepEqual(inks('const n = 3; // três', 'a.js'), ['word:const', 'number:3', 'note:// três']);
    assert.deepEqual(inks('for (int i = 0; i < v.length; i++) {', 'A.java'), ['word:for', 'word:int', 'number:0']);
    assert.deepEqual(inks("char c = 'a';", 'a.c'), ['word:char', "text:'a'"]);
  });

  it('número dentro de um nome e # dentro de um texto não enganam', () => {
    assert.deepEqual(inks('nota1 = "nota #1"', 'a.py'), ['text:"nota #1"']);
    assert.deepEqual(inks('posição2 = x', 'a.py'), []);
    assert.deepEqual(inks('int x = a / b; int y = 2;', 'a.c'), ['word:int', 'word:int', 'number:2']);
  });

  it('nunca muda o código: as partes juntas são a linha', () => {
    for (const [line, file] of [['  print(f"{x!r}", \'it\\\'s\')', 'a.py'], ['s = "aberta', 'a.py'], ['a = `x ${y}` + /re"/', 'a.js'], ['', 'a.c'], ['@Override é 1e-3 0xFF', 'A.java']]) {
      assert.equal(paint(line, file).map((p) => p.text).join(''), line);
    }
  });

  it('comentário e texto de várias linhas seguem até fechar', () => {
    const java = paintLines(['/* soma', ' * if (x)', ' */ int x = 1;'], 'A.java');
    assert.deepEqual(java[1], [{ text: ' * if (x)', ink: 'note' }]);
    assert.deepEqual(java[2].filter((p) => p.ink).map((p) => p.ink), ['note', 'word', 'number']);
    const py = paintLines(['"""Diz se', 'if é 1', '"""', 'x = 1'], 'a.py');
    assert.deepEqual(py[1], [{ text: 'if é 1', ink: 'text' }]);
    assert.deepEqual(py[3].filter((p) => p.ink).map((p) => p.text), ['1']);
  });
});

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

  it('o código sai colorido e igual ao do arquivo', () => {
    const { doc, stop, errors } = openPanel();
    stop(snap({ code: "nome = '<b>Ana</b>'" }));
    assert.deepEqual(texts(doc, '.code-text'), ["nome = '<b>Ana</b>'"]);
    assert.deepEqual(texts(doc, '.code-text .ink-text'), ["'<b>Ana</b>'"]);
    assert.deepEqual(errors, []);
  });

  it("'18' e 18 têm cores diferentes na caixa", () => {
    const { doc, stop } = openPanel();
    stop(snap({ pointers: [{ name: 'idade', value: 18 }], scalars: [{ name: 'lida', value: "'18'" }, { name: 'ok', value: 'True' }, { name: 'cor', value: 'Cor.AZUL' }] }));
    assert.deepEqual([...doc.querySelectorAll('.var-text')].map((v) => v.className), ['var-text ink-number', 'var-text ink-text', 'var-text ink-boolean', 'var-text']);
  });

  it('os valores dentro de uma lista têm a mesma cor das variáveis', () => {
    assert.deepEqual(['7', '-1.5', "'7'", 'True', 'null', 'Conta', ''].map(valueInk), ['number', 'number', 'text', 'boolean', undefined, undefined, undefined]);
    const { doc, stop } = openPanel();
    stop(snap({ arrays: [{ name: 'v', values: ['7', "'7'"], length: 2 }] }));
    assert.deepEqual([...doc.querySelectorAll('.cell-value')].map((v) => v.className), ['cell-value ink-number', 'cell-value ink-text']);
  });

  it('uma linha comprida quebra depois do parêntese, e nunca entre ele e o que fecha', () => {
    const { doc, stop } = openPanel();
    const pieces = (code: string) => {
      stop(snap({ file: '/p/A.java', code }));
      const line = [...doc.querySelectorAll('#code code')].at(-1);
      return (line?.innerHTML ?? '').replace(/<\/?span[^>]*>/g, '').split('<wbr>');
    };
    assert.deepEqual(pieces('lista = nova();'), ['lista = nova();']);
    assert.deepEqual(pieces('v[0] = a.soma(b);'), ['v[0] = a', '.soma(', 'b);']);
    // O navegador quebraria antes do "()" de um tipo genérico.
    assert.deepEqual(pieces('v = new ArrayList<>();'), ['v = new ArrayList<>();'.replace('<>', '&lt;&gt;')]);
    assert.deepEqual(texts(doc, '#code .keep').slice(-1), ['>()']);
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

describe('painel: o teste de mesa conta os passos', () => {
  it('no singular e no plural, nos dois idiomas', () => {
    for (const [language, one, two] of [['pt', '1 passo', '2 passos'], ['en', '1 step', '2 steps']] as const) {
      const { doc, stop } = openPanel(language);
      const x = (line: number) => snap({ line, pointers: [{ name: 'x', value: line }] });
      stop(x(1));
      assert.equal(doc.getElementById('trace-count')?.textContent, one);
      stop(x(2));
      assert.equal(doc.getElementById('trace-count')?.textContent, two);
    }
  });
});

describe('painel: a imagem e o GIF saem sem os botões', () => {
  it('a classe da exportação esconde o que só serve para clicar, e deixa o passo e o código', () => {
    const { doc, stop } = openPanel();
    stop(snap());
    const style = doc.createElement('style');
    style.textContent = fs.readFileSync(path.join(__dirname, '../media/css/export.css'), 'utf8');
    doc.head.append(style);
    const shown = (id: string) => doc.defaultView?.getComputedStyle(doc.getElementById(id) as Element).display !== 'none';
    const buttons = ['live', 'predict-toggle', 'details-toggle', 'feedback', 'language'];
    assert.deepEqual(buttons.map(shown).slice(1), [true, true, true, true]);
    doc.documentElement.classList.add('is-exporting');
    assert.deepEqual(buttons.map(shown), [false, false, false, false, false]);
    assert.ok(shown('timeline') && shown('code'));
  });
});

describe('painel: a trilha em caixas', () => {
  const lesson = { n: 2, title: 'Guardar', text: 'Uma variável é uma caixa.', done: false };

  it('uma caixa por lição: cheia quando o desafio foi feito, marcada na lição aberta', () => {
    const { doc, post } = openPanel();
    post({ type: 'trail', trail: { total: 4, done: 2, marks: [true, false, true, false], lesson } });
    const boxes = [...doc.querySelectorAll('#lesson-marks > *')].map((b) => b.className);
    assert.deepEqual(boxes, ['mark is-done', 'mark is-here', 'mark is-done', 'mark']);
    // O título já diz "Lição 2 de 4" e o leitor de tela lê o título.
    assert.equal(doc.getElementById('lesson-marks')?.getAttribute('aria-hidden'), 'true');
  });
});
