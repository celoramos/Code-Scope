import * as assert from 'node:assert/strict';
import { Threads } from '../src/core/threads';
import { countSteps } from '../src/model/focus';
import { makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';
import { parseSession, serializeSession } from '../src/model/session';
import type { Snapshot } from '../src/model/snapshot';
import { traceTable } from '../src/model/trace';

/*
 * O programa que faz mais de uma coisa ao mesmo tempo (threads, goroutines, workers, processos): o debugger para ora
 * numa parte dele, ora em outra, e cada passo só se compara com os da mesma parte.
 */

const file = '/aula/conta.py';
const ELSEWHERE = 'Este passo é de outra parte do programa, que roda ao mesmo tempo que a do passo anterior: outra thread ou outro processo.';

type Values = Record<string, number>;
const vars = (values: Values) => Object.entries(values).map(([name, value]) => ({ name, value: String(value), type: 'int' }));

/** O programa principal: a primeira thread a parar fica sem número. */
const main = (line: number, code: string, values: Values = {}, more: Partial<Snapshot> = {}): Snapshot => ({
  line, file, code, arrays: [], pointers: [], scalars: vars(values), calls: [{ name: '<module>', program: true, fn: 'conta.py', line, vars: [] }], ...more,
});
/** A função conta(n), rodando na segunda thread. */
const conta = (line: number, code: string, values: Values = {}, more: Partial<Snapshot> = {}): Snapshot => ({
  line, file, code, arrays: [], pointers: [], scalars: vars(values), calls: [{ name: 'conta', fn: 'conta', line, vars: vars(values) }], thread: 1, ...more,
});

function walk(...steps: Snapshot[]): Frame {
  const history = new History();
  steps.forEach((s) => history.push(s));
  return makeFrame(history.current()!);
}

describe('o programa que faz mais de uma coisa ao mesmo tempo', () => {
  const start = [main(11, 'total = 1'), main(12, 't = Thread(target=conta, args=(2,))', { total: 1 }), main(13, 't.start()', { total: 1 })];

  it('a parada em outra thread não diz que o programa principal terminou nem que ele espera', () => {
    const f = walk(...start, conta(5, 'soma = 0', { n: 2 }));
    assert.deepEqual(f.explanation, [ELSEWHERE, 'O programa parou antes da linha 5, que ainda não rodou. Até aqui existe a variável n.']);
    assert.deepEqual([f.calls, f.changes, f.executed], [[], [], undefined]);
  });

  it('de volta à primeira, conta o que mudou nela desde a última parada dela', () => {
    const f = walk(...start, conta(5, 'soma = 0', { n: 2 }), conta(6, 'for i in range(n):', { n: 2, soma: 0 }), main(14, 'total = total + 1', { total: 1 }), conta(7, 'soma = soma + i', { n: 2, soma: 0, i: 0 }), main(15, 't.join()', { total: 2 }));
    assert.deepEqual(f.explanation, [ELSEWHERE, 'total mudou de 1 para 2.']);
    assert.deepEqual(f.executed, { line: 14, code: 'total = total + 1' });
  });

  it('dois passos seguidos na mesma thread não repetem o aviso', () => {
    const f = walk(...start, conta(5, 'soma = 0', { n: 2 }), conta(6, 'for i in range(n):', { n: 2, soma: 0 }));
    assert.deepEqual(f.explanation, ['soma foi criada valendo 0.']);
  });

  it('as voltas de um laço são contadas na thread dele', () => {
    const block = { from: 7, to: 7 };
    const head = (values: Values) => conta(6, 'for i in range(n):', values, { block });
    const f = walk(
      main(13, 't.start()'),
      head({ n: 2, soma: 0 }),
      main(14, 'total = total + 1', { total: 1 }),
      conta(7, 'soma = soma + i', { n: 2, soma: 0, i: 0 }),
      main(15, 't.join()', { total: 2 }),
      head({ n: 2, soma: 0, i: 0 }),
      conta(7, 'soma = soma + i', { n: 2, soma: 0, i: 1 }),
      head({ n: 2, soma: 1, i: 1 }),
      conta(8, 'print(soma)', { n: 2, soma: 1, i: 1 }),
    );
    assert.deepEqual(f.loopsEnded, [{ line: 6, rounds: 2 }]);
  });

  it('a troca de duas posições é contada mesmo com um passo de outra thread no meio', () => {
    const v = (...values: number[]) => ({ arrays: [{ name: 'v', values: values.map(String), length: values.length }] });
    const steps = [main(1, 'v[0], v[1] = v[1], v[0]', {}, v(5, 3)), conta(5, 'soma = 0'), main(2, 'print(v)', {}, v(3, 5))];
    assert.equal(walk(...steps).stats.swaps, 1);
    assert.equal(countSteps(steps).swaps, 1);
  });

  it('o palpite sobre uma variável não é conferido com a de mesmo nome da outra thread', () => {
    assert.deepEqual(walk(main(1, 'n = 7'), conta(5, 'soma = 0', { n: 2 })).answers, {});
    assert.deepEqual(walk(main(1, 'n = 7'), main(2, 'print(n)', { n: 7 })).answers, { n: '7' });
  });

  it('no teste de mesa, a linha marca o que mudou na thread dela e diz a função', () => {
    const { rows, columns, showCalls } = traceTable([main(13, 't.start()', { total: 1 }), conta(5, 'soma = 0', { n: 2 }), main(14, 'total = total + 1', { total: 1 }), main(15, 't.join()', { total: 2 })]);
    assert.deepEqual(columns, ['total', 'n']);
    assert.deepEqual(rows.map((r) => r.changed), [[false, false], [false, false], [false, false], [true, false]]);
    assert.equal(showCalls, true);
    assert.deepEqual(rows.map((r) => r.call), [undefined, 'conta', undefined, undefined]);
  });

  it('a busca por uma variável para onde ela mudou, e não a cada troca de thread', () => {
    const history = new History();
    [main(13, 't.start()', { total: 1 }), conta(5, 'soma = 0', { n: 2 }), main(14, 'total = total + 1', { total: 1 }), conta(6, 'print(n)', { n: 2 }), main(15, 't.join()', { total: 2 })].forEach((s) => history.push(s));
    history.goto(1);
    assert.equal(history.find('total', 1), true);
    assert.equal(history.current()?.index, 5);
  });

  it('a sessão salva guarda de que thread é cada passo', () => {
    const read = parseSession(serializeSession([main(13, 't.start()'), conta(5, 'soma = 0', { n: 2 })]));
    assert.deepEqual(read?.map((s) => s.thread), [undefined, 1]);
  });
});

describe('de que thread é cada parada', () => {
  const python = { id: 'a', type: 'debugpy' };

  it('a primeira fica sem número, e as outras são numeradas na ordem em que param', () => {
    const threads = new Threads();
    assert.deepEqual([1, 7, 1, 9, 7].map((id) => threads.of(python, id)), [undefined, 1, undefined, 2, 1]);
  });

  it('cada processo tem as próprias threads, mesmo com ids iguais', () => {
    const threads = new Threads();
    assert.deepEqual([threads.of(python, 1), threads.of({ id: 'filho', type: 'debugpy' }, 1)], [undefined, 1]);
  });

  it('um programa novo começa de novo', () => {
    const threads = new Threads();
    threads.of(python, 1);
    threads.clear();
    assert.equal(threads.of(python, 7), undefined);
  });

  it('sem saber qual é, vale a primeira', () => {
    const threads = new Threads();
    assert.deepEqual([threads.of(python, undefined), threads.of(python, 7), threads.of(python, 8)], [undefined, undefined, 1]);
  });

  it('no C#, o que vem depois de um await continua em outra thread, e é a mesma parte do programa', () => {
    // coreclr é o .NET de hoje; clr, o .NET Framework.
    for (const type of ['coreclr', 'clr']) {
      const threads = new Threads();
      assert.deepEqual([1, 7, 9].map((id) => threads.of({ id: 'a', type }, id)), [undefined, undefined, undefined], type);
    }
  });
});
