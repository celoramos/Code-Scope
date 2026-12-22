import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import type { Snapshot } from '../src/model/snapshot';

/*
 * Em C, a comparação dá 0 ou 1, e qualquer valor diferente de zero vale como verdadeiro. Respostas do gdb
 * vistas no cppdbg real (gdb 18, gcc 16). O gdb não conhece NULL nem as constantes do #define.
 */

const SOURCE = `#include <stdio.h>
#define N 4
#define MAXIMO (N * 2)
typedef struct No { int v; struct No *prox; } No;
int f(No *l, int n, char *c) {
  if (l == NULL) return 0;
  while (l) l = l->prox;
  if (n < N) n = 1;
  if (n > MAXIMO) n = 2;
  while (*c) c++;
  if (!n) n = 3;
  if (n % 2) n = 4;
  if (n == true) n = 5;
  return n;
}
`;

const ANSWERS: Record<string, string> = {
  'l == 0': '0',
  l: '0xba1470 {...}',
  'n < 4': '1',
  'n > (4 * 2)': '0',
  '*c': "97 'a'",
  '!n': '0',
  'n % 2': '1',
  'n == 1': '0',
};

async function at(line: number, answers = ANSWERS): Promise<Snapshot> {
  const session: Session = {
    async customRequest(command: string, args?: any) {
      if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'f(No * l, int n, char * c)', line, column: 1, source: { path: '/c/a.c' } }] };
      if (command === 'scopes') return { scopes: [{ name: 'Locals', variablesReference: 1 }] };
      if (command === 'evaluate') {
        if (!(args.expression in answers)) throw new Error(`-var-create: unable to create variable object: ${args.expression}`);
        return { result: answers[args.expression] };
      }
      return { variables: args.variablesReference === 1 ? [{ name: 'n', type: 'int', value: '1', variablesReference: 0 }] : [] };
    },
  };
  const step = await collectStep(session, 1, { debugType: 'cppdbg', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(SOURCE) });
  return step!.snapshot;
}

const result = async (line: number) => (await at(line)).condition?.result;

describe('C: o que a condição vai dar', () => {
  it('0 é falso e 1 é verdadeiro', async () => {
    assert.equal(await result(12), true);
    assert.equal(await result(11), false);
  });

  it('ponteiro, resto e caractere: diferente de zero é verdadeiro', async () => {
    assert.equal(await result(7), true);
    assert.equal(await result(10), true);
    assert.equal((await at(7, { l: '0x0' })).condition?.result, false);
    assert.equal((await at(10, { '*c': "0 '\\000'" })).condition?.result, false);
  });

  it('NULL, true e as constantes do #define, que o gdb não conhece', async () => {
    assert.equal(await result(6), false);
    assert.equal(await result(8), true);
    assert.equal(await result(9), false);
    assert.equal(await result(13), false);
  });

  it('no if de uma linha só, o passo seguinte diz que a condição foi falsa', async () => {
    const prev = await at(6);
    const next = await at(7);
    const { explanation } = makeFrame({ snapshot: next, prev, past: [prev, next], index: 2, total: 2 }, DEFAULT_FRAME_OPTIONS);
    assert.ok(explanation.some((e) => /linha 6 foi falsa/.test(e)), explanation.join('\n'));
  });

  it('a resposta que não é número continua sem resultado', async () => {
    assert.equal((await at(7, { l: 'optimized out' })).condition?.result, undefined);
  });
});
