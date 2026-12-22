import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { pythonAdapter as py } from '../src/debug/adapters';
import type { Snapshot } from '../src/model/snapshot';

/* Tudo que uma variável de Python pode guardar, com o texto que o debugpy deu no Python 3.12. */

const v = (name: string, type: string, value: string, variablesReference = 0) => ({ name, type, value, variablesReference, evaluateName: name });
const scalar = (type: string, value: string, ref = 0) => {
  const [x] = py.normalize!([v('x', type, value, ref)]);
  const s = py.shape(x);
  return s.kind === 'scalar' ? s.value : s.kind;
};

/** Lê uma parada na última linha do programa com as locais, os filhos e as respostas do evaluate dadas. */
async function read(code: string, locals: object[], children: Record<number, object[]> = {}, evaluate: Record<string, object> = {}): Promise<Snapshot> {
  const session: Session = {
    async customRequest(command: string, args?: any) {
      if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: '<module>', line: code.split('\n').length, source: { path: '/a.py' } }] };
      if (command === 'scopes') return { scopes: [{ name: 'Locals', variablesReference: 1 }] };
      if (command === 'evaluate') return evaluate[args.expression] ?? { result: 'False' };
      return { variables: args.variablesReference === 1 ? locals : (children[args.variablesReference] ?? []) };
    },
  };
  return (await collectStep(session, 1, { debugType: 'debugpy', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code) }))!.snapshot;
}
const names = (s: Snapshot) => (s.scalars ?? []).map((x) => `${x.name} = ${x.value}`);

describe('valores do Python', () => {
  it('iterador, gerador, arquivo, tarefa: o nome, sem endereço nem caminho', () => {
    assert.equal(scalar('list_iterator', '<list_iterator object at 0x000001A0428D85B0>'), '<list_iterator>');
    assert.equal(scalar('zip', '<zip object at 0x000001A042C416C0>'), '<zip>');
    assert.equal(scalar('memoryview', '<memory at 0x0000014A5DF89300>', 5), '<memory>');
    assert.equal(scalar('generator', '<generator object media at 0x000001A042C416C0>', 5), '<generator media>');
    assert.equal(scalar('coroutine', '<coroutine object busca at 0x000001A042C416C0>', 5), '<coroutine busca>');
    assert.equal(scalar('lock', '<unlocked _thread.lock object at 0x0000014A5D5AD740>'), '<unlocked lock>');
    assert.equal(scalar('property', '<property object at 0x0000027CBF2840E0>'), '<property>');
  });

  it('objeto de biblioteca sem texto próprio aparece pelo nome', async () => {
    const s = await read(
      'import random\nr = random.Random(3)\nprint(r)',
      [
        v('r', 'Random', '<random.Random object at 0x0000014A5B5B0970>', 5),
        v('th', 'Thread', '<Thread(Thread-6 (soma), stopped 24236)>', 6),
        v('trava', 'Lock', '<asyncio.locks.Lock object at 0x000001F63A521A30 [unlocked]>', 7),
        v('p', 'Task', "<Task pending name='Task-5' coro=<busca() running at C:\\Users\\ana\\a.py:3>>", 8),
        v('t', 'Task', "<Task finished name='Task-4' coro=<busca() done, defined at C:\\Users\\ana\\a.py:3> result=5>", 8),
        v('arq', 'TextIOWrapper', "<_io.TextIOWrapper name='C:\\\\Users\\\\ana\\\\x.txt' mode='r' encoding='utf-8'>", 9),
      ],
    );
    assert.deepEqual(names(s), ['r = <Random>', 'th = <Thread(Thread-6 (soma), stopped)>', 'trava = <Lock [unlocked]>', "p = <Task pending name='Task-5' coro=<busca() running>>", "t = <Task finished name='Task-4' coro=<busca() done> result=5>", "arq = <TextIOWrapper name='x.txt' mode='r' encoding='utf-8'>"]);
  });

  it('Queue, LifoQueue e PriorityQueue aparecem com os itens', async () => {
    const queue = (items: string, ref: number, type = 'deque') => [v('maxsize', 'int', '0'), v('queue', type, items, ref)];
    const s = await read(
      'from queue import Queue, LifoQueue, PriorityQueue\nprint(q)',
      [v('q', 'Queue', '<queue.Queue object at 0x000001CA14864B00>', 10), v('p', 'LifoQueue', '<queue.LifoQueue object at 0x000001CA14864B01>', 20), v('pq', 'PriorityQueue', '<queue.PriorityQueue object at 0x000001CA14864B02>', 30), v('vazia', 'Queue', '<queue.Queue object at 0x000001CA14864B03>', 40)],
      {
        10: queue("deque(['a', 'b'])", 11),
        11: [v('0', 'str', "'a'"), v('1', 'str', "'b'"), v('len()', 'int', '2')],
        20: queue('[1, 2]', 21, 'list'),
        21: [v('0', 'int', '1'), v('1', 'int', '2'), v('len()', 'int', '2')],
        30: queue("[(1, 'a'), (2, 'b')]", 31, 'list'),
        31: [v('0', 'tuple', "(1, 'a')", 32), v('1', 'tuple', "(2, 'b')", 33), v('len()', 'int', '2')],
        32: [v('0', 'int', '1'), v('1', 'str', "'a'"), v('len()', 'int', '2')],
        33: [v('0', 'int', '2'), v('1', 'str', "'b'"), v('len()', 'int', '2')],
        40: queue('deque([])', 41),
      },
    );
    assert.deepEqual(s.arrays.map((a) => [a.name, a.kind, a.values]), [['q', 'queue', ["'a'", "'b'"]], ['p', 'stack', ['1', '2']], ['pq', 'heap', ["[1, 'a']", "[2, 'b']"]], ['vazia', 'queue', []]]);
  });

  it('array.array: os itens vêm do tolist, porque o debugpy não os lista', async () => {
    const s = await read("arr = array('i', [3, 1])\nprint(arr)", [v('arr', 'array', "array('i', [3, 1])", 5)], { 5: [v('itemsize', 'int', '4'), v('typecode', 'str', "'i'")], 6: [v('0', 'int', '3'), v('1', 'int', '1'), v('len()', 'int', '2')] }, { 'len(arr)': { result: '2' }, '(arr)[:2].tolist()': { result: '[3, 1]', variablesReference: 6 } });
    assert.deepEqual(s.arrays.map((a) => [a.name, a.values, a.length]), [['arr', ['3', '1'], 2]]);
  });

  it('função guardada em outro nome é um valor; a do próprio def, não', async () => {
    const code = ['from math import sqrt as raiz, pi', 'import functools', 'def soma(a, b):', '    return a + b', 'class Pilha: pass', '@functools.cache', 'def fib(n): return n', 'dobro = lambda x: x * 2', 'op = soma', 'fn = len', 'tipo = int', 'met = [].append', 'print(op)'].join('\n');
    const s = await read(
      code,
      [v('function variables', '', '', 5), v('class variables', '', '', 6), v('fib', '_lru_cache_wrapper', '<functools._lru_cache_wrapper object at 0x000001A042C416C0>', 7)],
      {
        5: [
          v('soma', 'function', '<function soma at 0x000001A0437D28E0>'),
          v('raiz', 'builtin_function_or_method', '<built-in function sqrt>'),
          v('dobro', 'function', '<function <lambda> at 0x000001A0437D28E0>'),
          v('op', 'function', '<function soma at 0x000001A0437D28E0>'),
          v('fn', 'builtin_function_or_method', '<built-in function len>'),
          v('met', 'builtin_function_or_method', '<built-in method append of list object at 0x000001A0437D28E0>'),
        ],
        6: [v('Pilha', 'type', "<class '__main__.Pilha'>"), v('tipo', 'type', "<class 'int'>"), v('Ponto', 'type', "<class '__main__.Ponto'>")],
      },
    );
    assert.deepEqual(names(s), ['op = <function soma>', 'fn = <built-in function len>', 'met = <built-in method append>', "tipo = <class 'int'>"]);
  });

  it('lista com funções e classes: as posições que o debugpy guarda em grupos', async () => {
    const s = await read(
      'print(v)',
      [v('v', 'list', '[<function soma at 0x000001A0437D28E0>, 3, <class Pilha>]', 5)],
      {
        5: [v('function variables', '', '', 6), v('class variables', '', '', 7), v('1', 'int', '3'), v('len()', 'int', '3')],
        6: [v('append', 'builtin_function_or_method', '<built-in method append of list object at 0x1>'), v('0', 'function', '<function soma at 0x000001A0437D28E0>')],
        7: [v('2', 'type', "<class '__main__.Pilha'>")],
      },
    );
    assert.deepEqual(s.arrays[0].values, ['<function soma>', '3', "<class 'Pilha'>"]);
  });
});
