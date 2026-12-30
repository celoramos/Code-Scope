import * as assert from 'node:assert/strict';
import { History } from '../src/model/history';
import { makeFrame } from '../src/model/frame';
import type { Snapshot } from '../src/model/snapshot';
import { traceTable } from '../src/model/trace';

const snap = (line: number, pointers: [string, number][], scalars: [string, string][] = [], arrays: Snapshot['arrays'] = []): Snapshot => ({
  file: 'A.java',
  line,
  arrays,
  pointers: pointers.map(([name, value]) => ({ name, value })),
  scalars: scalars.map(([name, value]) => ({ name, value })),
});

describe('teste de mesa', () => {
  it('uma coluna por variável, na ordem em que apareceram', () => {
    const t = traceTable([snap(5, [['i', 0]]), snap(6, [['i', 0], ['soma', 0]]), snap(7, [['i', 1], ['soma', 3]], [['ok', 'true']])]);
    assert.deepEqual(t.columns, ['i', 'soma', 'ok']);
    assert.deepEqual(
      t.rows.map((r) => r.values),
      [
        ['0', undefined, undefined],
        ['0', '0', undefined],
        ['1', '3', 'true'],
      ],
    );
  });

  it('marca só o que mudou desde a linha anterior', () => {
    const t = traceTable([snap(5, [['i', 0], ['j', 4]]), snap(6, [['i', 1], ['j', 4]])]);
    assert.deepEqual(t.rows[0].changed, [false, false]);
    assert.deepEqual(t.rows[1].changed, [true, false]);
  });

  it('variável que saiu de escopo deixa a célula vazia, sem marcar mudança', () => {
    const t = traceTable([snap(5, [['i', 2]]), snap(9, [])]);
    assert.deepEqual(t.rows[1].values, [undefined]);
    assert.deepEqual(t.rows[1].changed, [false]);
  });

  it('de volta a quem chamou, só marca o que a chamada mudou nele', () => {
    const frame = (name: string, line: number) => ({ name, line, vars: [] });
    const main = (line: number, x: number, y: number): Snapshot => ({ ...snap(line, [['x', x], ['y', y]]), calls: [frame('main', line)] });
    const troca = (line: number, t: number): Snapshot => ({ ...snap(line, [['t', t]]), calls: [frame('main', 5), frame('troca', line)] });
    const table = traceTable([main(4, 1, 2), main(5, 1, 3), troca(1, 0), troca(2, 9), main(6, 7, 3), troca(1, 9)]);
    assert.deepEqual(table.columns, ['x', 'y', 't']);
    // x mudou lá dentro; y é o mesmo de antes da chamada. A segunda troca é outra chamada: o t dela nasce de novo.
    assert.deepEqual(table.rows.map((r) => r.changed), [[false, false, false], [false, true, false], [false, false, true], [false, false, true], [true, false, false], [false, false, true]]);
  });

  it('a matriz que perdeu as linhas não vira uma coluna no meio da tabela', () => {
    const m = { name: 'm', values: ['[1, 2]'], length: 1 };
    const table = traceTable([snap(1, [['i', 0]], [], [{ ...m, rows: [{ name: 'm[0]', values: ['1', '2'], length: 2 }] }]), snap(2, [['i', 0]], [], [{ ...m, values: ['0xbc74b0'] }])]);
    assert.deepEqual(table.columns, ['i']);
  });

  it('arrays pequenos entram como texto; matrizes ficam de fora', () => {
    const t = traceTable([
      snap(3, [], [], [
        { name: 'v', values: ['5', '1'], length: 2 },
        { name: 'g', values: ['int[2]'], length: 1, rows: [{ name: 'g[0]', values: ['1', '2'], length: 2 }] },
        { name: 'grande', values: Array(9).fill('0'), length: 9 },
      ]),
    ]);
    assert.deepEqual(t.columns, ['v', 'grande']);
    // Array grande: os primeiros itens e "…". O tamanho entre colchetes ("[9]") parecia um array com o 9 dentro.
    assert.deepEqual(t.rows[0].values, ['[5, 1]', '[0, 0, 0, 0, 0, 0, 0, 0, …]']);
  });

  it('dicionário grande mostra as primeiras entradas e "…", não o tamanho', () => {
    const s = snap(3, []);
    s.maps = [{ name: 'idades', entries: ['a', 'b', 'c', 'd', 'e'].map((k, i) => ({ key: `'${k}'`, value: String(i) })), length: 5 }];
    assert.deepEqual(traceTable([s]).rows[0].values, ["{'a': 0, 'b': 1, 'c': 2, 'd': 3, …}"]);
  });

  it('guarda só as linhas mais recentes e conta as escondidas', () => {
    const many = Array.from({ length: 5 }, (_, k) => snap(k + 1, [['i', k]]));
    const t = traceTable(many, 1, 3);
    assert.equal(t.hidden, 2);
    assert.deepEqual(t.rows.map((r) => r.step), [3, 4, 5]);
  });

  it('o frame traz a tabela até o passo que o aluno está vendo', () => {
    const h = new History();
    h.push(snap(5, [['i', 0]]));
    h.push(snap(6, [['i', 1]]));
    h.push(snap(7, [['i', 2]]));
    h.back();
    const frame = makeFrame(h.current()!);
    assert.deepEqual(frame.trace.rows.map((r) => r.step), [1, 2]);
  });
});
