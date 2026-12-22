import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { notYetCreated } from '../src/model/tdz';

/*
 * No laço, o V8 deixa o let e o const do bloco com o valor da volta anterior até a declaração rodar de novo,
 * e o js-debug mostra esse valor. Paradas e colunas vistas no debugger real (Node 24).
 */

/** O @ marca a coluna em que o js-debug parou. */
function hidden(marked: string): string[] {
  const rows = marked.split('\n');
  const line = rows.findIndex((r) => r.includes('@'));
  const column = rows[line].indexOf('@') + 1;
  rows[line] = rows[line].replace('@', '');
  return [...notYetCreated(rows.join('\n'), line + 1, column)].sort();
}

describe('let e const que ainda não nasceram nesta volta', () => {
  it('a declaração em que parou e as de baixo, no bloco', () => {
    const loop = (a: string, b: string, c: string) => `let total = 0;\nfor (let i = 0; i < 2; i++) {\n  const dobro = ${a}[v[i] * 2];\n  let soma = ${b}dobro[0] + i;\n  ${c}total += soma;\n}\nlet fim = 1;`;
    assert.deepEqual(hidden(loop('@', '', '')), ['dobro', 'fim', 'soma']);
    assert.deepEqual(hidden(loop('', '@', '')), ['fim', 'soma']);
    assert.deepEqual(hidden(loop('', '', '@')), ['fim']);
  });

  it('bloco de dentro: as que vêm depois, no bloco de fora, também não nasceram', () => {
    assert.deepEqual(hidden('while (x) {\n  if (a) {\n    @f();\n  }\n  const y = 1;\n  { const z = 1; }\n}'), ['y']);
  });

  it('para na função: o const do módulo, mais abaixo no texto, já pode existir', () => {
    assert.deepEqual(hidden('function f() {\n  @g();\n  let a = 1;\n}\nconst cache = {};\nf();'), ['a']);
    assert.deepEqual(hidden('const f = (x) => {\n  return @cache[x];\n};\nconst cache = {};'), []);
    assert.deepEqual(hidden('class A {\n  m(v) {\n    @g();\n    const b = 1;\n  }\n}\nconst cache = {};'), ['b']);
    assert.deepEqual(hidden('const o = {\n  m() {\n    @g();\n  },\n};\nconst cache = {};'), []);
    assert.deepEqual(hidden('v.forEach(x => {\n  @g(x);\n  const c = x;\n});\nconst cache = {};'), ['c']);
  });

  it('várias na mesma linha, desestruturação e tipos do TypeScript', () => {
    assert.deepEqual(hidden('let a = @1, b = 2;'), ['a', 'b']);
    assert.deepEqual(hidden('let a = 1, b = @2;'), ['b']);
    assert.deepEqual(hidden('let a = 1; let b = @2; let c = 3;'), ['b', 'c']);
    assert.deepEqual(hidden('const { a, b: c, ...d } = @f();'), ['a', 'c', 'd']);
    assert.deepEqual(hidden('const [x, , y = 1] = @f();'), ['x', 'y']);
    assert.deepEqual(hidden('const mapa: Map<string, number> = @new Map();\nlet n: number;'), ['mapa', 'n']);
  });

  it('o cabeçalho do for: k antes do começo, x antes de a coleção ser lida', () => {
    assert.deepEqual(hidden('for (let k = @0; k < 3; k++) f(k);'), ['k']);
    assert.deepEqual(hidden('for (let k = 0; @k < 3; k++) f(k);'), []);
    assert.deepEqual(hidden('for (let k = 0; k < 3; @k++) f(k);'), []);
    assert.deepEqual(hidden('for (const [a, b] of @m) f(a);'), ['a', 'b']);
    assert.deepEqual(hidden('for (@const x of v) f(x);'), []);
    assert.deepEqual(hidden('for (const x of v) @f(x);'), []);
  });

  it('chave em texto, comentário, template e expressão regular não conta', () => {
    assert.deepEqual(hidden("while (x) {\n  @f('}');\n  // }\n  /* } */\n  const a = `}${b}`;\n  const r = /[{]/;\n}\nlet z = 1;"), ['a', 'r', 'z']);
    assert.deepEqual(hidden('function f() {\n  @g(/}/);\n  g(`\n}\n`);\n  let a = 1;\n}\nlet z = 1;'), ['a']);
  });

  it('var não some: ela existe desde o começo da função', () => {
    assert.deepEqual(hidden('while (x) {\n  @f();\n  var a = 1;\n}'), []);
  });

  it('no passo, a variável da volta anterior sai do painel', async () => {
    const code = 'for (let i = 0; i < 2; i++) {\n  const dobro = [v[i] * 2];\n  f(dobro);\n}';
    const at = async (line: number, column: number) => {
      const session: Session = {
        async customRequest(command: string, args?: any) {
          if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'f', line, column, source: { path: '/a.js' } }] };
          if (command === 'scopes') return { scopes: [{ name: 'Block: f', variablesReference: 1 }] };
          if (command === 'evaluate') return { result: 'false' };
          return { variables: args.variablesReference === 1 ? [{ name: 'dobro', type: 'Array', value: '(1) [2]', variablesReference: 2 }, { name: 'i', type: 'number', value: '1', variablesReference: 0 }] : [{ name: '0', type: 'number', value: '2', variablesReference: 0 }] };
        },
      };
      const s = (await collectStep(session, 1, { debugType: 'pwa-node', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code) }))!.snapshot;
      return [...s.arrays.map((a) => a.name), ...s.pointers.map((p) => p.name)];
    };
    assert.deepEqual(await at(2, 17), ['i']);
    assert.deepEqual(await at(3, 3), ['dobro', 'i']);
  });
});
