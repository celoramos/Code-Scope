import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { declaredClasses } from '../src/debug/adapters/adapter';
import { javascriptAdapter as js } from '../src/debug/adapters';
import type { Snapshot } from '../src/model/snapshot';

/* Tudo que uma variável de JavaScript pode guardar, com o texto que o js-debug deu no Node 24. */

const v = (name: string, type: string, value: string, variablesReference = 9) => ({ name, type, value, variablesReference });
const scalar = (type: string, value: string, ref = 9) => {
  const s = js.shape(v('x', type, value, ref));
  return s.kind === 'scalar' ? s.value : s.kind;
};

/** Lê uma parada do programa com as locais e os filhos dados. */
async function read(code: string, locals: object[], children: Record<number, object[]> = {}): Promise<Snapshot> {
  const session: Session = {
    async customRequest(command: string, args?: any) {
      if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: '<anonymous>', line: code.split('\n').length, source: { path: '/a.js' } }] };
      if (command === 'scopes') return { scopes: [{ name: 'Local: module', variablesReference: 1 }] };
      if (command === 'evaluate') return { result: 'false' };
      return { variables: args.variablesReference === 1 ? locals : (children[args.variablesReference] ?? []) };
    },
  };
  return (await collectStep(session, 1, { debugType: 'pwa-node', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code) }))!.snapshot;
}

const fn = (name: string, value: string, type = 'Function') => v(name, type, value);

describe('função guardada numa variável', () => {
  it('com outro nome ou recebida de quem chamou é um valor; a que o arquivo define, não', async () => {
    const code = [
      "const { join, resolve: res } = require('path');",
      "import { soma as mais, sub } from './contas';",
      'function soma(a, b) { return a + b; }',
      'async function busca() {}',
      'class Pilha {}',
      'const dobro = (x) => x * 2;',
      'const tripla = async x => x * 3;',
      'let quad = function (x) { return 4 * x; };',
      'const op = soma;',
      'const c = contador();',
      'const m = Math.max;',
      'const T = Pilha;',
      'console.log(op);',
    ].join('\n');
    const s = await read(code, [
      fn('join', 'ƒ join(...args) {\n  validate();\n}'),
      fn('res', 'ƒ resolve(...args) {\n  validate();\n}'),
      fn('mais', 'ƒ soma(a, b) { return a + b; }'),
      fn('sub', '(a, b) => a - b'),
      fn('soma', 'ƒ soma(a, b) { return a + b; }'),
      fn('busca', 'async ƒ busca() {}', 'AsyncFunction'),
      fn('Pilha', 'class Pilha {}'),
      fn('dobro', '(x) => x * 2'),
      fn('tripla', 'async x => x * 3', 'AsyncFunction'),
      fn('quad', 'ƒ (x) { return 4 * x; }'),
      fn('op', 'ƒ soma(a, b) { return a + b; }'),
      fn('c', '() => ++n'),
      fn('m', 'ƒ max()'),
      fn('T', 'class Pilha {}'),
    ]);
    assert.deepEqual(s.scalars, [
      { name: 'op', value: 'ƒ soma(a, b)', callable: true },
      { name: 'c', value: '() => ++n', callable: true },
      { name: 'm', value: 'ƒ max()', callable: true },
      { name: 'T', value: 'class Pilha', callable: true },
    ]);
  });

  it('a função devolvida aparece com um texto curto, e não com o código inteiro', () => {
    const value = 'ƒ g(...a) {\n  return a.length >= f.length ? f(...a) : (...b) => g(...a, ...b);\n}';
    assert.equal(js.returnValue?.(fn('Return value', value))?.value, 'ƒ g(...a)');
    assert.equal(js.returnValue?.(v('Return value', 'number', '3', 0))?.value, '3');
  });

  it('o getter de uma classe não é uma função guardada', () => {
    assert.equal(js.shape(v('area', 'function', 'ƒ area()')).kind, 'skip');
  });
});

describe('valores do JavaScript', () => {
  it('typed array, Buffer e arguments são arrays de tamanho fixo; subclasse de Array é lista', () => {
    const seq = (type: string, value: string) => js.shape(v('x', type, value));
    assert.deepEqual(seq('Uint8Array', 'Uint8Array(2) [3, 1, buffer: ArrayBuffer(2), byteLength: 2]'), { kind: 'sequence', length: 2, collection: 'array' });
    assert.deepEqual(seq('BigInt64Array', 'BigInt64Array(1) [1n, buffer: ArrayBuffer(8)]'), { kind: 'sequence', length: 1, collection: 'array' });
    assert.deepEqual(seq('Uint8Array', 'Uint8Array(0) [buffer: ArrayBuffer(0), byteLength: 0]'), { kind: 'sequence', length: 0, collection: 'array' });
    assert.deepEqual(seq('Buffer', 'Buffer(2) [111, 105, buffer: ArrayBuffer(65536)]'), { kind: 'sequence', length: 2, collection: 'array' });
    assert.deepEqual(seq('Arguments', "Arguments(2) [1, 'b', callee: ƒ, Symbol(Symbol.iterator): ƒ]"), { kind: 'sequence', length: 2, collection: 'array' });
    assert.deepEqual(seq('Pilha', 'Pilha(2) [1, 2]'), { kind: 'sequence', length: 2, collection: 'list' });
    assert.deepEqual(seq('Pilha', 'Pilha(0) []'), { kind: 'sequence', length: 0, collection: 'list' });
  });

  it('subclasse de Map e de Set continua dicionário e conjunto', () => {
    assert.deepEqual(js.shape(v('x', 'Mapa', 'Mapa(1) {size: 1, a => 1}')), { kind: 'map', length: 1 });
    assert.deepEqual(js.shape(v('x', 'Conj', 'Conj(1) {size: 1, 1}')), { kind: 'sequence', length: 1, collection: 'set' });
    // Vazia, só o nome diz o que ela é.
    assert.deepEqual(js.shape(v('x', 'Mapa', 'Mapa(0) {size: 0}')), { kind: 'map', length: 0 });
    assert.deepEqual(js.shape(v('x', 'MeuConjunto', 'MeuConjunto(0) {size: 0}')), { kind: 'empty-list', collection: 'set' });
  });

  it('data, expressão regular e símbolo aparecem com o valor', () => {
    assert.equal(scalar('object', 'Wed Dec 31 1969 21:00:00 GMT-0300 (Horário Padrão de Brasília)', 0), 'Wed Dec 31 1969 21:00:00 GMT-0300');
    assert.equal(scalar('object', 'Invalid Date', 0), 'Invalid Date');
    assert.equal(scalar('object', '/a(b)/g', 0), '/a(b)/g');
    assert.equal(scalar('symbol', 'Symbol(id)', 0), 'Symbol(id)');
  });

  it('promessa e gerador dizem em que estado estão', () => {
    assert.equal(scalar('Promise', "Promise {[[PromiseState]]: 'pending', [[PromiseResult]]: undefined}"), 'Promise <pending>');
    assert.equal(scalar('Promise', "Promise {[[PromiseState]]: 'fulfilled', [[PromiseResult]]: 5}"), 'Promise <fulfilled: 5>');
    assert.equal(scalar('Promise', "Promise {[[PromiseState]]: 'rejected', [[PromiseResult]]: Error: ruim\n    at x (a.js:1:2)}"), 'Promise <rejected: Error: ruim>');
    assert.equal(scalar('fibo', "fibo {[[GeneratorState]]: 'suspended'}"), 'fibo <suspended>');
    assert.equal(scalar('fibo', "fibo {[[GeneratorState]]: 'closed'}"), 'fibo <closed>');
  });

  it('objeto da biblioteca vira o nome dele, sem as entranhas', () => {
    assert.equal(scalar('ArrayBuffer', 'ArrayBuffer(4) {byteLength: 4, maxByteLength: 4}'), 'ArrayBuffer(4)');
    assert.equal(scalar('DataView', 'DataView(4) {buffer: ArrayBuffer(4), byteLength: 4}'), 'DataView(4)');
    assert.equal(scalar('WeakMap', 'WeakMap'), 'WeakMap');
    assert.equal(scalar('Array Iterator', 'Array Iterator'), 'Array Iterator');
    assert.equal(scalar('MapIterator', 'MapIterator {1 => 2}'), 'MapIterator');
    assert.equal(scalar('Object', 'Proxy(Array) {0: 1}'), 'Proxy(Array)');
    assert.equal(scalar('Number', 'Number (3)'), 'Number (3)');
    assert.equal(scalar('Math', 'Math {abs: ƒ, acos: ƒ, …}'), 'Math');
  });

  it('objeto de classe que o programa não declarou aparece pelo nome; o do aluno, com os campos', async () => {
    const snap = await read("class No {}\nconst u = new URL('https://a.com');\nfim();", [v('u', 'URL', 'URL {#context: URLContext}', 5), v('n', 'No', 'No {valor: 1}', 6)], { 6: [v('valor', 'number', '1', 0)] });
    assert.deepEqual(snap.scalars, [{ name: 'u', value: 'URL' }]);
    assert.deepEqual(snap.heap?.map((o) => [o.type, o.fields]), [['No', [{ name: 'valor', value: '1' }]]]);
  });

  it('função construtora e classe guardada em const são classes do aluno', () => {
    const names = declaredClasses('function Nodo(d) { this.dado = d; }\nconst n = new Nodo(1);\nconst Anon = class { };\nlet Ponto = function (x) { this.x = x; };\nnew Ponto(1);\nfunction soma(a) {}\nconst d = new Date();');
    assert.deepEqual([...names].sort(), ['Anon', 'Nodo', 'Ponto']);
  });

  it('função dentro de array, de dicionário e de objeto: um texto curto, e não o código inteiro', () => {
    const text = (type: string, value: string) => js.formatElement(v('0', type, value));
    assert.equal(text('Function', '(a, b) => a + b'), '(a, b) => a + b');
    assert.equal(text('Function', '(alvo, i = 0, f = v.length - 1) => {\n  if (i > f) return -1;\n  return 2;\n}'), '(alvo, i = 0, f = v.length - 1) => {…}');
    assert.equal(text('Function', 'ƒ max()'), 'ƒ max()');
    assert.equal(text('Function', 'ƒ readFile(path, options, callback) {\r\n  callback ||= options;\r\n}'), 'ƒ readFile(path, options, callback)');
    assert.equal(text('Function', 'class Pilha extends Array { constructor() { super(); this.a = 1; } }'), 'class Pilha');
    assert.equal(text('string', "'function x() {}'"), "'function x() {}'");
  });

  it('item de Set que é array ou objeto mostra o conteúdo', async () => {
    const snap = await read('const s = new Set([[1, 2], { a: 1 }]);\nfim();', [v('s', 'Set', 'Set(3) {size: 3, (2) [1, 2], {a: 1}, x}', 5)], {
      // O js-debug embrulha cada item: { value: item }.
      5: [v('0', 'Object', 'Array(2)', 6), v('1', 'Object', 'Object', 7), v('2', 'Object', '"x"', 8), v('size', 'number', '3', 0)],
      6: [v('value', 'Array', '(2) [1, 2]', 16)],
      7: [v('value', 'Object', '{a: 1}', 17)],
    });
    assert.deepEqual(snap.arrays[0].values, ['[1, 2]', '{a: 1}', '"x"']);
  });

  it('Map de listas (grafo) mostra os vizinhos, e Map de objetos mostra os campos', async () => {
    const snap = await read("const g = new Map([['a', ['b', 'c']], ['b', { peso: 1 }]]);\nfim();", [v('g', 'Map', 'Map(2) {size: 2, a => (2) [b, c], b => {peso: 1}}', 5)], {
      5: [v('0', 'Object', '{"a" => Array(2)}', 6), v('1', 'Object', '{"b" => Object}', 7), v('size', 'number', '2', 0)],
      6: [v('key', 'string', "'a'", 0), v('value', 'Array', "(2) ['b', 'c']", 16)],
      7: [v('key', 'string', "'b'", 0), v('value', 'Object', '{peso: 1}', 17)],
      16: [v('0', 'string', "'b'", 0), v('1', 'string', "'c'", 0), v('length', 'number', '2', 0)],
    });
    assert.deepEqual(snap.maps?.[0].entries, [
      { key: '"a"', value: "['b', 'c']", items: ["'b'", "'c'"] },
      { key: '"b"', value: '{peso: 1}' },
    ]);
  });

  it('lista vazia não pede os itens: o debugger já disse que não há nenhum', async () => {
    const asked: number[] = [];
    const locals = [v('g', 'Array', '(2) [Array(0), Array(1)]', 5), v('s', 'Array', '(0) []', 6)];
    const children: Record<number, object[]> = { 1: locals, 5: [v('0', 'Array', '(0) []', 7), v('1', 'Array', '(1) [3]', 8)], 8: [v('0', 'number', '3', 0)] };
    const session: Session = {
      async customRequest(command: string, args?: any) {
        if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'f', line: 1, source: { path: '/a.js' } }] };
        if (command === 'scopes') return { scopes: [{ name: 'Local', variablesReference: 1 }] };
        if (command === 'evaluate') return { result: 'false' };
        asked.push(args.variablesReference);
        return { variables: children[args.variablesReference] ?? [] };
      },
    };
    const snap = (await collectStep(session, 1, { debugType: 'pwa-node', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource('fim();') }))!.snapshot;
    assert.deepEqual(snap.arrays.map((a) => [a.name, a.length, a.rows?.map((r) => r.values)]), [['g', 2, [[], ['3']]], ['s', 0, undefined]]);
    assert.deepEqual(asked.filter((r) => r === 6 || r === 7), []);
  });

  it('getter não é campo: o texto do objeto só tem o que ele guarda', () => {
    const fields = js.objectFields!([v('dono', 'string', "'Ana'", 0), v('saldo', 'function', 'ƒ saldo() { return this.#saldo; }', 5), v('#saldo', 'number', '50', 0), v('avisa', 'Function', '() => 1', 6), v('[[Prototype]]', 'Object', 'Object', 7)]);
    assert.deepEqual(fields.map((f) => f.name), ['dono', '#saldo', 'avisa']);
  });

  it('erro guardado numa lista mostra a mensagem, sem a pilha de chamadas', () => {
    assert.equal(js.formatElement(v('0', 'TypeError', 'TypeError: falhou\n    at a.js:1:2')), 'TypeError: falhou');
  });

  it('this de um setTimeout é um objeto do Node, não do programa', async () => {
    const snap = await read('class No {}\nfim();', [v('this', 'Timeout', 'Timeout {_idleTimeout: 1}', 5)]);
    assert.deepEqual([snap.scalars, snap.refs ?? []], [[], []]);
  });

  it('módulo trazido com require não é um dicionário do programa', async () => {
    const code = "const fs = require('fs');\nconst { join } = require('node:path');\nconst meu = require('./meu');\nfim();";
    const snap = await read(code, [v('fs', 'Object', '{appendFile: ƒ, access: ƒ, …}', 5), v('meu', 'Object', '{a: 1}', 6)], { 5: [v('access', 'Function', 'ƒ access()', 0)], 6: [v('a', 'number', '1', 0)] });
    assert.deepEqual(snap.maps?.map((m) => m.name), ['meu']);
  });

  it('parâmetro com o nome de um módulo continua no painel', async () => {
    const snap = await read("import path, { join } from 'node:path';\nfunction anda(path) {\n  fim();", [v('path', 'Object', '{casa: 1}', 5)], { 5: [v('casa', 'number', '1', 0)] });
    assert.deepEqual(snap.maps?.map((m) => m.name), ['path']);
    const module = await read("import path, { join } from 'node:path';\nfim();", [v('path', 'Object', '{resolve: ƒ}', 5)], { 5: [v('resolve', 'Function', 'ƒ resolve() {}', 7)] });
    assert.deepEqual(module.maps ?? [], []);
  });
});
