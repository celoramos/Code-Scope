import * as assert from 'node:assert/strict';
import type { Fault, Snapshot } from '../src/model/snapshot';
import { openPanel, texts, visible } from './panel';

/*
 * Nas frases, o que é código sai destacado inteiro: "*a", "this.faltas["Ana"]" e "(*v)[2]" são um nome só. Com o destaque
 * cortado no meio, o asterisco de *a parecia uma nota de rodapé.
 */

const step = (line: number, s: Partial<Snapshot> = {}): Snapshot => ({ file: 'a.c', line, arrays: [], pointers: [], ...s });

/** O que sai destacado na explicação do segundo passo. */
function marked(before: Partial<Snapshot>, after: Partial<Snapshot>): { text: string; code: string[] } {
  const panel = openPanel();
  panel.stop(step(1, { code: 'x;', ...before }));
  panel.stop(step(2, after));
  assert.deepEqual(panel.errors, []);
  return { text: texts(panel.doc, '#explanation li').join(' '), code: texts(panel.doc, '#explanation .code') };
}

describe('O destaque do código nas frases', () => {
  const a = (value: string) => ({ scalars: [{ name: 'a', value: '&x' }, { name: '*a', value }] });

  it('*a, o que está no lugar para onde o ponteiro aponta', () => {
    const { text, code } = marked(a('3'), a('5'));
    assert.equal(text, '*a mudou de 3 para 5.');
    assert.deepEqual(code, ['*a']);
  });

  it('&x, o lugar de uma variável do painel', () => {
    const x = { name: 'x', value: 3 };
    const { text, code } = marked({ pointers: [x] }, { pointers: [x], scalars: [{ name: 'p', value: '&x' }] });
    assert.equal(text, 'p foi criada valendo &x.');
    assert.deepEqual(code, ['p', '&x']);
  });

  it('&x e a chamada inteira, mesmo quando a variável é de quem chamou', () => {
    const calls = (n: number) => ({ calls: [{ name: 'main', line: 9, vars: [] }, { name: 'troca', line: 2, vars: [{ name: 'a', value: '&x' }], args: ['a'] }].slice(0, n) });
    const entrou = marked(calls(1), { ...calls(2), scalars: [{ name: 'a', value: '&x' }] });
    assert.match(entrou.text, /^O programa entrou na função troca, com a = &x\./);
    assert.deepEqual(entrou.code, ['a', '&x']);
    const rodou = marked({ code: 'faltas.put("Ana", 1);' }, {});
    assert.equal(rodou.text, 'faltas.put(...) rodou inteira, e nenhuma variável do painel mudou.');
    assert.deepEqual(rodou.code, ['faltas.put(...)']);
  });

  it('(*v)[1], o item da lista que mora em outro lugar', () => {
    const v = (...values: string[]) => ({ arrays: [{ name: '(*v)', values, length: values.length }], scalars: [{ name: 'v', value: '&nums (main)' }] });
    const { text, code } = marked(v('1', '2'), v('1', '7'));
    assert.equal(text, '(*v)[1] mudou de 2 para 7.');
    assert.deepEqual(code, ['(*v)[1]']);
  });

  const inside = (fields: NonNullable<Snapshot['heap']>[number]['fields']): Partial<Snapshot> => ({ file: 'Caderneta.java', heap: [{ id: '1', type: 'Caderneta', fields }], refs: [{ name: 'this', ref: '1' }] });

  it('a chave de um dicionário e a posição de uma lista num campo', () => {
    const faltas = (n: string) => inside([{ name: 'faltas', value: `{"Ana": ${n}}`, entries: { entries: [{ key: '"Ana"', value: n }], length: 1 } }]);
    const { text, code } = marked(faltas('2'), faltas('3'));
    assert.match(text, /^this\.faltas\["Ana"\] mudou de 2 para 3/);
    assert.deepEqual(code, ['this.faltas["Ana"]']);
    const notas = (n: string) => inside([{ name: 'notas', value: `[0, ${n}]`, items: { values: ['0', n], length: 2 } }]);
    assert.deepEqual(marked(notas('0'), notas('8')).code, ['this.notas[1]']);
  });

  it('o que não é nome fica de fora: a conta, o texto entre colchetes e a palavra', () => {
    const lista = (...values: string[]) => ({ arrays: [{ name: 'v', values, length: values.length, kind: 'list' as const }], scalars: [{ name: 'ch', value: '[]' }] });
    const { text, code } = marked(lista('1'), lista('1', '9'));
    assert.equal(text, 'v ganhou 9 no fim, na posição 1.');
    assert.deepEqual(code, ['v']);
  });
});

describe('A pilha de chamadas quando sobra uma só', () => {
  const frame = (name: string, line: number) => ({ name, line, vars: [] });

  it('conta uma chamada, e diz quem voltou a rodar', () => {
    const panel = openPanel();
    panel.stop(step(5, { calls: [frame('main', 5)] }));
    panel.stop(step(2, { calls: [frame('main', 5), frame('dobro', 2)] }));
    assert.equal(texts(panel.doc, '#calls-count')[0], '2 chamadas');
    assert.match(texts(panel.doc, '#calls-rule')[0], /^A chamada de cima é a que está rodando/);
    panel.stop(step(6, { calls: [frame('main', 6)] }));
    assert.equal(visible(panel.doc, 'calls'), true);
    assert.equal(texts(panel.doc, '#calls-count')[0], '1 chamada');
    assert.equal(texts(panel.doc, '#calls-rule')[0], 'Quem saiu da pilha devolveu a vez a quem chamou, que continua de onde parou.');
  });

  it('a que o erro interrompeu não terminou, nem devolveu a vez a quem chamou', () => {
    for (const [fault, note, rule] of [
      [{ line: 2, fn: 'ler', at: 'catch', broke: [1] }, 'foi interrompida', 'Um erro tirou da pilha quem ainda não tinha chegado ao fim.'],
      [{ at: 'catch', maybe: [1] }, 'saiu da pilha', ''],
    ] as [Fault, string, string][]) {
      const panel = openPanel();
      panel.stop(step(5, { calls: [frame('main', 5)] }));
      panel.stop(step(2, { calls: [frame('main', 5), frame('ler', 2)] }));
      panel.stop(step(7, { calls: [frame('main', 7)], fault }));
      assert.deepEqual(texts(panel.doc, '.is-leaving .call-note'), [note]);
      assert.equal(panel.doc.getElementById('calls-rule')?.textContent, rule);
      assert.equal(visible(panel.doc, 'calls-rule'), rule !== '');
    }
  });

  it('quando ninguém chamou a que terminou, ninguém continua de onde parou', () => {
    const panel = openPanel();
    const later = (name: string, line: number) => ({ ...frame(name, line), later: true as const });
    panel.stop(step(3, { calls: [later('um', 3)] }));
    panel.stop(step(9, { calls: [later('dois', 9)] }));
    assert.deepEqual(texts(panel.doc, '.is-leaving .call-note'), ['terminou']);
    assert.equal(panel.doc.getElementById('calls-rule')?.textContent, '');
  });
});
