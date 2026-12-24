import * as assert from 'node:assert/strict';
import { diff } from '../src/model/diff';
import { explain } from '../src/model/explain';
import type { Snapshot } from '../src/model/snapshot';

describe('explain', () => {
  it('primeiro passo descreve os arrays', () => {
    assert.deepEqual(explain([{ kind: 'array-added', array: 'arr', length: 5, structure: 'array' }], true), [
      'Primeiro passo: arr tem 5 posições.',
    ]);
  });

  it('primeiro passo sem arrays: quem chama diz onde o programa parou', () => {
    assert.deepEqual(explain([], true, [], 'pt', () => 'Parou antes da linha 1.'), ['Parou antes da linha 1.']);
  });

  it('bloco de itens de uma vez: no fim, no meio e saindo', () => {
    const base = { array: 'lista', structure: 'list' as const };
    assert.deepEqual(explain([{ kind: 'insert-many', ...base, index: 1, values: ['"b"', '"c"'], shifted: false }]), [
      'lista ganhou "b" e "c" no fim, a partir da posição 1.',
    ]);
    assert.deepEqual(explain([{ kind: 'insert-many', ...base, index: 1, values: ['1', '2', '3'], shifted: true }], false, [], 'en'), [
      'lista got 1, 2 and 3 from position 1 on. The items from there on moved up 3 positions.',
    ]);
    assert.deepEqual(explain([{ kind: 'remove-many', ...base, index: 1, values: ['b', 'c'], shifted: true }]), [
      'b e c saíram de lista a partir da posição 1. Os itens seguintes voltaram 2 posições.',
    ]);
    assert.deepEqual(explain([{ kind: 'remove-many', ...base, index: 4, values: ['1', '2', '3', '4', '5', '6'], shifted: false }]), [
      '1, 2, 3, 4 e 2 mais saíram do fim de lista.',
    ]);
  });

  it('posição alterada', () => {
    assert.deepEqual(explain([{ kind: 'set', array: 'arr', index: 2, from: '5', to: '3' }]), [
      'arr[2] mudou de 5 para 3.',
    ]);
  });

  it('troca em um passo', () => {
    assert.deepEqual(explain([{ kind: 'swap', array: 'arr', a: 1, b: 2, steps: 1 }]), [
      'arr[1] e arr[2] trocaram de lugar.',
    ]);
  });

  it('troca em dois passos menciona a auxiliar', () => {
    const [text] = explain([{ kind: 'swap', array: 'arr', a: 0, b: 1, steps: 2 }]);
    assert.match(text, /^arr\[0\] e arr\[1\] terminaram de trocar de lugar\./);
    assert.match(text, /variável auxiliar/);
  });

  it('arrays antes de ponteiros', () => {
    assert.deepEqual(
      explain([
        { kind: 'pointer', name: 'j', from: 0, to: 1 },
        { kind: 'set', array: 'arr', index: 0, from: '5', to: '1' },
      ]),
      ['arr[0] mudou de 5 para 1.', 'j avançou de 0 para 1.'],
    );
  });

  it('ponteiro que recua, que volta a zero e que salta', () => {
    assert.deepEqual(
      explain([
        { kind: 'pointer', name: 'fim', from: 5, to: 4 },
        { kind: 'pointer', name: 'j', from: 3, to: 0, restart: true },
        { kind: 'pointer', name: 'k', from: 3, to: 0 },
        { kind: 'pointer', name: 'meio', from: 2, to: 7 },
      ]),
      ['fim recuou de 5 para 4.', 'j voltou para 0 (o laço recomeçou).', 'k mudou de 3 para 0.', 'meio mudou de 2 para 7.'],
    );
  });

  it('só é o laço recomeçando quando quem rodou foi o cabeçalho do for daquela variável', () => {
    const at = (code: string, name: string, value: number): Snapshot => ({ file: 'a.c', line: 3, code, arrays: [], pointers: [{ name, value }] });
    const said = (code: string, name = 'k', extra: Partial<Snapshot> = {}) => explain(diff(at(code, name, 3), { ...at('x', name, 0), ...extra }))[0];
    for (const code of ['for (int k = 0; k < n; k++) {', 'for (k = 0, m = 9; k < m; k++)', 'for k in range(n):', '} for (let k = 0; f(k); k++) {', 'for k := 0; k < n; k++ {']) assert.match(said(code), /recomeçou/, code);
    for (const code of ['while (k > 0) k -= 3;', 'k = 0;', 'for (int i = 0; i < n; i++) k = 0;', 'for i in range(3): k = 0', 'formar(k);']) assert.equal(said(code), 'k mudou de 3 para 0.', code);
    assert.equal(said('for (int k = 0; k < n; k++) {', 'k', { jumped: true }), 'k mudou de 3 para 0.');
  });

  it('ponteiro criado e removido', () => {
    assert.deepEqual(
      explain([
        { kind: 'pointer', name: 'temp', to: 5 },
        { kind: 'pointer', name: 'k', from: 2 },
      ]),
      ['temp foi criada valendo 5.', 'k saiu de escopo.'],
    );
  });

  it('arrays criados, removidos e trocados', () => {
    assert.deepEqual(
      explain([
        { kind: 'array-added', array: 'copia', length: 1, structure: 'array' },
        { kind: 'array-removed', array: 'tmp' },
        { kind: 'array-resized', array: 'arr', from: 3, to: 6 },
      ]),
      [
        'O array copia foi criado com 1 posição.',
        'O array tmp saiu de escopo.',
        'arr agora tem 6 posições (antes tinha 3).',
      ],
    );
  });

  it('nascimento de lista e matriz', () => {
    assert.deepEqual(
      explain([
        { kind: 'array-added', array: 'lista', length: 0, structure: 'list' },
        { kind: 'array-added', array: 'grade', length: 2, structure: 'matrix', cols: 3 },
      ]),
      ['A lista lista foi criada vazia.', 'A matriz grade foi criada com 2 linhas e 3 colunas.'],
    );
    assert.deepEqual(explain([{ kind: 'array-added', array: 'grade', length: 2, structure: 'matrix', cols: 3 }], true), [
      'Primeiro passo: grade tem 2 linhas e 3 colunas.',
    ]);
  });

  it('lista, matriz e variável simples', () => {
    assert.deepEqual(
      explain([
        { kind: 'insert', array: 'lista', index: 1, value: '"leite"', shifted: true, structure: 'list' },
        { kind: 'remove', array: 'lista', index: 2, value: '"café"', shifted: false, structure: 'list' },
        { kind: 'set', array: 'grade[1]', index: 2, from: '6', to: '60' },
        { kind: 'scalar', name: 'achou', from: 'false', to: 'true' },
      ]),
      [
        'lista ganhou "leite" na posição 1. Os itens que estavam dali em diante andaram uma posição.',
        '"café" saiu do fim de lista (posição 2).',
        'grade[1][2] mudou de 6 para 60.',
        'achou mudou de false para true.',
      ],
    );
  });

  it('nada mudou', () => {
    assert.deepEqual(explain([]), ['Nada mudou neste passo.']);
  });

  it('o caminho do programa substitui o "nada mudou" e vem depois das mudanças', () => {
    assert.deepEqual(explain([], false, ['A condição foi falsa.']), ['A condição foi falsa.']);
    assert.deepEqual(explain([{ kind: 'pointer', name: 'j', from: 0, to: 1 }], false, ['Volta.']), [
      'j avançou de 0 para 1.',
      'Volta.',
    ]);
  });
});
