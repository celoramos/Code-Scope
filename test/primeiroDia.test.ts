import * as assert from 'node:assert/strict';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import { variableKinds } from '../src/model/kinds';
import type { Snapshot } from '../src/model/snapshot';

/*
 * O primeiro dia de aula: um programa de três linhas, sem lista nem laço. O painel tem de falar
 * de variável, texto, número, print e input antes de falar de array.
 */

const snap = (over: Partial<Snapshot>): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });

function frames(snapshots: Snapshot[], language: 'pt' | 'en' = 'pt') {
  const history = new History();
  return snapshots.map((s) => {
    history.push(s);
    const step = history.current();
    assert.ok(step);
    return makeFrame(step, { ...DEFAULT_FRAME_OPTIONS, language });
  });
}

const last = (snapshots: Snapshot[], language: 'pt' | 'en' = 'pt') => frames(snapshots, language).at(-1)?.explanation;

describe('primeiro dia: a primeira frase', () => {
  it('sem variável nenhuma, diz que a linha ainda não rodou', () => {
    assert.deepEqual(last([snap({ code: 'idade = 18' })]), ['O programa parou antes da linha 1, que ainda não rodou. Nenhuma variável foi criada até aqui.']);
    assert.deepEqual(last([snap({ code: 'idade = 18' })], 'en'), ['The program stopped before line 1, which has not run yet. No variable has been created so far.']);
  });

  it('com variáveis, diz quais já existem', () => {
    const s = snap({ line: 3, pointers: [{ name: 'idade', value: 18 }], scalars: [{ name: 'nome', value: "'Ana'" }] });
    assert.deepEqual(last([s]), ['O programa parou antes da linha 3, que ainda não rodou. Até aqui existem as variáveis idade e nome.']);
    assert.deepEqual(last([snap({ line: 2, pointers: [{ name: 'idade', value: 18 }] })]), ['O programa parou antes da linha 2, que ainda não rodou. Até aqui existe a variável idade.']);
  });

  it('variável que aponta para objeto também conta', () => {
    const s = snap({ line: 9, refs: [{ name: 'conta', ref: '1' }], heap: [{ id: '1', type: 'Conta', fields: [] }] });
    assert.match(last([s])?.[0] ?? '', /existe a variável conta/);
  });
});

describe('primeiro dia: o tipo de cada variável', () => {
  const kinds = (file: string, scalars: [string, string][], pointers: string[] = []) => variableKinds(snap({ file, scalars: scalars.map(([name, value]) => ({ name, value })), pointers: pointers.map((name) => ({ name, value: 1 })) }));

  it('Python: inteiro, decimal, texto, booleano e None', () => {
    assert.deepEqual(kinds('a.py', [['altura', '1.75'], ['nome', "'Ana'"], ['letra', "'a'"], ['ativo', 'True'], ['nada', 'None'], ['grande', '100000000000000000000']], ['idade']), {
      idade: 'integer',
      altura: 'decimal',
      nome: 'text',
      letra: 'text',
      ativo: 'boolean',
      nada: 'none',
      grande: 'integer',
    });
  });

  it('número entre aspas é texto: é a confusão clássica do input()', () => {
    assert.deepEqual(kinds('a.py', [['idade', "'18'"]]), { idade: 'text' });
  });

  it('JavaScript não separa inteiro de decimal', () => {
    assert.deepEqual(kinds('a.js', [['x', '1.5'], ['y', 'undefined'], ['z', 'NaN'], ['n', '10n'], ['t', '"oi"']], ['i']), { i: 'number', x: 'number', y: 'none', z: 'number', n: 'number', t: 'text' });
  });

  it('aspas simples são uma letra em Java, C, C# e Go', () => {
    assert.deepEqual(kinds('A.java', [['c', "'a'"], ['s', '"a"']]), { c: 'letter', s: 'text' });
    assert.deepEqual(kinds('a.c', [['c', "97 'a'"]]), { c: 'letter' });
  });

  it('função tem tipo próprio, e o que não reconhece fica sem etiqueta', () => {
    assert.deepEqual(variableKinds(snap({ scalars: [{ name: 'f', value: 'soma', callable: true }, { name: 'cor', value: 'Cor.AZUL' }] })), { f: 'function' });
  });

  it('o quadro leva os tipos para o painel', () => {
    assert.deepEqual(frames([snap({ pointers: [{ name: 'idade', value: 18 }] })])[0].kinds, { idade: 'integer' });
  });
});
