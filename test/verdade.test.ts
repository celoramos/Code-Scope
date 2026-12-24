import * as assert from 'node:assert/strict';
import { evaluateCondition } from '../src/debug/conditionEval';
import { javascriptAdapter } from '../src/debug/adapters/javascript';
import { pythonAdapter } from '../src/debug/adapters/python';
import type { Session } from '../src/debug/dapCollector';
import { isSafe, parseCondition } from '../src/model/condition';
import type { Snapshot } from '../src/model/snapshot';

/*
 * while (no), while fila:, if resto: a condição é um valor, e não uma comparação. Quem decide se ele vale como
 * verdadeiro é a própria linguagem, então a pergunta vai embrulhada em bool(...) ou !!(...).
 */

const parado: Snapshot = { file: 'a.py', line: 1, arrays: [], pointers: [], scalars: [{ name: 'g', value: '<generator quadrados>' }, { name: 'it', value: '<list_iterator>' }] };

async function pergunta(code: string, python: boolean, result = 'True') {
  const asked: string[] = [];
  const session: Session = {
    async customRequest(_command: string, args?: any) {
      asked.push(args.expression);
      return { result: python ? result : result.toLowerCase() };
    },
  };
  const { truthy } = python ? pythonAdapter : javascriptAdapter;
  const info = await evaluateCondition(session, 1, parseCondition(code, python ? 'python' : 'c')!, parado, undefined, { truthy });
  return { asked, result: info.result };
}

describe('condição que é um valor, e não uma comparação', () => {
  it('Python: lista, número e objeto', async () => {
    assert.deepEqual(await pergunta('while fila:', true), { asked: ['bool(fila)'], result: true });
    assert.deepEqual(await pergunta('if n % 2 and dx:', true, 'False'), { asked: ['bool(n % 2)'], result: false });
    assert.deepEqual(await pergunta('if not fila:', true), { asked: ['not fila'], result: true });
    assert.deepEqual(await pergunta('if a < b:', true), { asked: ['a < b'], result: true });
    assert.deepEqual(await pergunta('if x in v:', true), { asked: ['x in v'], result: true });
  });

  it('JavaScript: objeto, número e texto', async () => {
    assert.deepEqual(await pergunta('while (atual) {', false), { asked: ['!!(atual)'], result: true });
    assert.deepEqual(await pergunta('if (n & 1) {', false), { asked: ['!!(n & 1)'], result: true });
    assert.deepEqual(await pergunta('if (!achou) {', false), { asked: ['!achou'], result: true });
    assert.deepEqual(await pergunta('if (a === b) {', false), { asked: ['a === b'], result: true });
    // O sinal dentro do colchete não faz da condição uma comparação.
    assert.deepEqual(await pergunta('if (v[a < b ? 0 : 1]) {', false), { asked: ['!!(v[a < b ? 0 : 1])'], result: true });
  });

  it('gerador e iterador: perguntar gastaria os itens', async () => {
    for (const code of ['if 3 in g:', 'if max(g) > 3:', 'if 3 in it:']) assert.deepEqual(await pergunta(code, true), { asked: [], result: undefined }, code);
    assert.deepEqual((await pergunta('if g is None:', true)).asked, ['g is None']);
  });

  it('not, and e or antes do parêntese não são chamadas', () => {
    assert.ok(isSafe('not (0 <= x < 3 and (y > 1))'));
    assert.ok(isSafe('a in (1, 2)'));
    assert.ok(!isSafe('not (f(x))'));
  });
});
