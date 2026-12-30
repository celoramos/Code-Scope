import * as assert from 'node:assert/strict';
import { makeFrame } from '../src/model/frame';
import { History, MAX_STEPS } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';

const snap = (line: number): Snapshot => ({ line, file: 'X.java', arrays: [], pointers: [] });

describe('History', () => {
  it('começa vazio', () => {
    assert.equal(new History().current(), undefined);
  });

  it('navega para trás e para frente sem passar das pontas', () => {
    const h = new History();
    [1, 2, 3].forEach((l) => h.push(snap(l)));
    assert.equal(h.current()?.index, 3);
    assert.equal(h.forward(), false);
    assert.equal(h.back(), true);
    assert.equal(h.back(), true);
    assert.equal(h.back(), false);
    const step = h.current();
    assert.equal(step?.snapshot.line, 1);
    assert.equal(step?.prev, undefined);
    assert.equal(step?.total, 3);
  });

  it('entrega os dois passos anteriores para o diff', () => {
    const h = new History();
    [1, 2, 3].forEach((l) => h.push(snap(l)));
    const step = h.current();
    assert.equal(step?.prev?.line, 2);
    assert.equal(step?.older?.line, 1);
  });

  it('um passo novo volta o cursor para o fim', () => {
    const h = new History();
    [1, 2, 3].forEach((l) => h.push(snap(l)));
    h.back();
    h.back();
    h.push(snap(4));
    assert.equal(h.current()?.index, 4);
    assert.equal(h.current()?.snapshot.line, 4);
  });

  it('descarta os passos mais antigos acima do limite', () => {
    const h = new History();
    for (let l = 1; l <= MAX_STEPS + 5; l++) h.push(snap(l));
    assert.equal(h.current()?.total, MAX_STEPS);
    while (h.back());
    assert.equal(h.current()?.snapshot.line, 6);
  });

  describe('contas do algoritmo depois do limite', () => {
    const steps = MAX_STEPS + 225;
    /** Cada parada compara duas posições, e a linha entre uma e outra troca as duas de lugar. */
    const run = () => {
      const h = new History();
      for (let k = 0; k < steps; k++) {
        h.push({
          ...snap(8),
          arrays: [{ name: 'v', values: k % 2 ? ['1', '5'] : ['5', '1'], length: 2 }],
          pointers: [{ name: 'j', value: 0 }],
          condition: { keyword: 'if', line: 8, text: 'v[j] > v[j + 1]', parts: [], ops: [] },
        });
      }
      return h;
    };

    it('os passos que saíram do histórico continuam contados', () => {
      const { stats } = makeFrame(run().current()!);
      assert.deepEqual([stats.comparisons, stats.swaps], [steps, steps - 1]);
    });

    it('voltando, valem as contas daquele passo', () => {
      const h = run();
      h.back();
      assert.equal(makeFrame(h.current()!).stats.comparisons, steps - 1);
    });

    it('o resumo para comparar com outra execução também conta todos', () => {
      assert.deepEqual(run().summary(), { file: 'X.java', steps, comparisons: steps, swaps: steps - 1 });
    });
  });

  it('goto pula para qualquer passo e para nas pontas', () => {
    const h = new History();
    [1, 2, 3, 4].forEach((l) => h.push(snap(l)));
    assert.equal(h.goto(2), true);
    assert.equal(h.current()?.snapshot.line, 2);
    assert.equal(h.goto(2), false);
    h.goto(99);
    assert.equal(h.current()?.index, 4);
    h.goto(-3);
    assert.equal(h.current()?.index, 1);
    assert.equal(new History().goto(1), false);
  });

  it('clear zera tudo', () => {
    const h = new History();
    h.push(snap(1));
    h.clear();
    assert.equal(h.current(), undefined);
  });
});
