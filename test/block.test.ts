import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { blockOf, inSameLoop } from '../src/model/block';
import { makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';

const lines = (code: string) => code.split('\n');

/** Passa pelas linhas dadas (e colunas, quando o debugger informa) e devolve as frases do último passo. */
async function phrases(file: string, code: string, stops: ({ line: number; column?: number } | number)[], evaluate: (expression: string) => string = () => ''): Promise<string[]> {
  const history = new History();
  for (const stop of stops) {
    const at = typeof stop === 'number' ? { line: stop } : stop;
    const session: Session = {
      async customRequest(command: string, args?: any) {
        if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'f', ...at, source: { path: file } }] };
        if (command === 'scopes') return { scopes: [{ name: 'Local', variablesReference: 1 }] };
        if (command === 'evaluate') return { result: evaluate(args.expression) };
        return { variables: [] };
      },
    };
    const type = file.endsWith('.py') ? 'debugpy' : file.endsWith('.js') ? 'pwa-node' : file.endsWith('.c') ? 'cppdbg' : 'java';
    const step = await collectStep(session, 1, { debugType: type, limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code), previous: history.last() });
    history.push(step!.snapshot);
  }
  return makeFrame(history.current()!).explanation;
}

describe('o corpo de um if ou de um laço', () => {
  it('chave na mesma linha, na linha de baixo e corpo sem chave', () => {
    assert.deepEqual(blockOf(lines('if (a > b) {\n  x();\n  y();\n}\nz();'), 1, 'c'), { from: 2, to: 4 });
    assert.deepEqual(blockOf(lines('if (a > b)\n{\n  x();\n}\nz();'), 1, 'c'), { from: 2, to: 4 });
    assert.deepEqual(blockOf(lines('if (a > b)\n  x();\nz();'), 1, 'c'), { from: 2, to: 2 });
    assert.deepEqual(blockOf(lines('for (;;)\n  if (a)\n    x();\nz();'), 1, 'c'), { from: 2, to: 3 });
  });

  it('condição em várias linhas', () => {
    assert.deepEqual(blockOf(lines('if (a > b &&\n    c > d) {\n  x();\n}'), 1, 'c'), { from: 3, to: 4 });
    assert.deepEqual(blockOf(lines('if (a > b and\n    c > d):\n  x()\ny()'), 1, 'python'), { from: 3, to: 3 });
  });

  it('corpo na própria linha', () => {
    assert.deepEqual(blockOf(lines('if (a) return;\nx();'), 1, 'c'), { from: 1, to: 1, inline: true });
    assert.deepEqual(blockOf(lines('if (a) { x(); }\ny();'), 1, 'c'), { from: 1, to: 1, inline: true });
    assert.deepEqual(blockOf(lines('if a: x()\ny()'), 1, 'python'), { from: 1, to: 1, inline: true });
    assert.deepEqual(blockOf(lines('if d[a:b] == "x:": # nota: aqui\n  x()'), 1, 'python'), { from: 2, to: 2 });
  });

  it('Go não tem parênteses; chave dentro de texto não conta', () => {
    assert.deepEqual(blockOf(lines('if x := f(); x > 0 {\n\ty()\n}\nz()'), 1, 'go'), { from: 2, to: 3 });
    assert.deepEqual(blockOf(lines("if (c == '{') {\n  x('}');\n}\ny();"), 1, 'c'), { from: 2, to: 3 });
  });

  it('linha comum não tem corpo', () => {
    assert.equal(blockOf(lines('x = 1'), 1, 'python'), undefined);
    assert.equal(blockOf(lines('if (a'), 1, 'c'), undefined);
  });
});

describe('o caminho que o programa tomou', () => {
  const guard = 'def f(i):\n    if i == 3: raise ValueError(i)\n    return i\n';

  it('if falso com o corpo na mesma linha não vira "entrou no if"', async () => {
    assert.deepEqual(await phrases('/a.py', guard, [2, 3], () => 'False'), ['A condição da linha 2 foi falsa: o programa pulou o bloco do if.']);
    assert.deepEqual(await phrases('/a.js', 'if (i === 3) throw 1;\nfim();\n', [1, 2], () => 'false'), ['A condição da linha 1 foi falsa: o programa pulou o bloco do if.']);
  });

  it('if verdadeiro com o corpo na mesma linha', async () => {
    assert.deepEqual(await phrases('/a.js', 'if (i === 3) x = 1;\nfim();\n', [1, 2], () => 'true'), ['A condição da linha 1 foi verdadeira: o programa entrou no if.']);
  });

  it('sem saber o resultado, o corpo na mesma linha não ganha palpite', async () => {
    assert.deepEqual(await phrases('/a.py', 'if proximo(): x = 1\ny = 2\n', [1, 2]), ['Nada mudou neste passo.']);
  });

  it('chave na linha de baixo (C): entrar no bloco não é pular', async () => {
    const c = 'void f(int a)\n{\n  if (le(a))\n  {\n    a++;\n  }\n  a--;\n}\n';
    assert.deepEqual(await phrases('/a.c', c, [3, 5]), ['A condição da linha 3 foi verdadeira: o programa entrou no if.']);
    assert.deepEqual(await phrases('/a.c', c, [3, 7]), ['A condição da linha 3 foi falsa: o programa pulou o bloco do if.']);
  });

  it('linha seguinte de uma condição em várias linhas não é o corpo', async () => {
    const py = 'if (le() and\n        le()):\n    x = 1\ny = 2\n';
    assert.deepEqual(await phrases('/a.py', py, [1, 2]), ['Nada mudou neste passo.']);
    assert.deepEqual(await phrases('/a.py', py, [1, 3]), ['A condição da linha 1 foi verdadeira: o programa entrou no if.']);
  });

  it('laço de uma linha só: sair dele não é entrar no corpo', async () => {
    const js = 'for (const x of v) c[x]++;\nfim();\n';
    assert.deepEqual(await phrases('/a.js', js, [1, 2]), ['A condição do laço na linha 1 ficou falsa: o laço terminou.']);
    assert.deepEqual(await phrases('/a.js', 'for (const x of v) if (x > 3) break;\nfim();\n', [1, 2]), ['Nada mudou neste passo.']);
  });

  it('laços encaixados na mesma linha: a coluna diz qual condição será testada', async () => {
    const js = '  for (let k = 0; k < 3; k++) for (let i = 0; i < 4; i++) m[k][i]++;\nfim();\n';
    const col = (s: string) => ({ line: 1, column: js.indexOf(s) + 1 });
    const inner = js.indexOf('for (let i') - 2;
    assert.deepEqual(blockOf(lines(js), 1, 'c', col('k < 3').column), { from: 1, to: 1, inline: true });
    assert.deepEqual(blockOf(lines(js), 1, 'c', col('i < 4').column), { from: 1, to: 1, inline: true, at: inner });
    assert.deepEqual(blockOf(lines(js), 1, 'c', col('m[k]').column), { from: 1, to: 1, inline: true, inside: true, at: inner });
    assert.deepEqual(blockOf(lines(js), 1, 'c', col('k++').column), { from: 1, to: 1, inline: true });
    const flow = async (from: string, to: string) => (await phrases('/a.js', js, [col(from), col(to)], () => 'true'))[0];
    assert.equal(await flow('k < 3', 'let i'), 'A condição do laço na linha 1 é verdadeira: o programa entra no corpo do laço.');
    assert.equal(await flow('i < 4', 'm[k]'), 'A condição do laço na linha 1 é verdadeira: o programa entra no corpo do laço.');
    assert.equal(await flow('i < 4', 'k++'), 'A condição do laço na linha 1 ficou falsa: o laço terminou.');
  });

  it('o while no meio da linha, dentro de uma arrow', () => {
    const arrow = 'v.forEach((q) => { while (q-- > 0) r.push(q); });';
    const at = arrow.indexOf('while');
    assert.deepEqual(blockOf([arrow], 1, 'c', arrow.indexOf('q--') + 1), { from: 1, to: 1, inline: true, at });
    assert.deepEqual(blockOf([arrow], 1, 'c', arrow.indexOf('r.push') + 1), { from: 1, to: 1, inline: true, inside: true, at });
    assert.equal(blockOf([arrow], 1, 'c', arrow.indexOf('forEach') + 1), undefined);
  });

  it('depois do corpo, na mesma linha, não é o corpo', async () => {
    const js = '  if (a) x(); y();\nfim();\n';
    const col = (s: string) => ({ line: 1, column: js.indexOf(s) + 1 });
    assert.deepEqual(blockOf(lines(js), 1, 'c', col('y()').column), { from: 1, to: 1, inline: true, after: true });
    assert.deepEqual(await phrases('/a.js', js, [col('if'), col('y()')], () => 'false'), ['A condição da linha 1 foi falsa: o programa pulou o bloco do if.']);
    assert.deepEqual(await phrases('/a.js', js, [col('y()'), 2], () => 'true'), ['y(...) rodou inteira, e nenhuma variável do painel mudou.']);
  });

  it('do while: voltar para cima é mais uma volta; seguir é o fim', async () => {
    const js = 'do {\n  i++;\n} while (i < 3);\nfim();\n';
    assert.deepEqual(await phrases('/a.js', js, [3, 2], () => 'true'), ['A condição do laço na linha 3 é verdadeira: o programa entra no corpo do laço.']);
    assert.deepEqual(await phrases('/a.js', js, [3, 4], () => 'false'), ['A condição do laço na linha 3 ficou falsa: o laço terminou.']);
    assert.deepEqual(blockOf(lines('do\n{\n  i++;\n}\nwhile (i < 3);\n'), 5, 'c'), { from: 3, to: 4, tail: true });
    // Um while comum depois de um bloco não é o fim de um do.
    assert.equal(blockOf(lines('if (a) {\n  x();\n}\nwhile (i < 3) {\n  y();\n}\n'), 4, 'c')?.tail, undefined);
  });

  it('do while numa linha só', async () => {
    for (const js of ['  do i++; while (i < 3);\nfim();\n', '  do { i++; } while (i < 3);\nfim();\n']) {
      const col = (s: string) => ({ line: 1, column: js.indexOf(s) + 1 });
      assert.deepEqual(blockOf(lines(js), 1, 'c', col('i < 3').column), { from: 1, to: 1, inline: true, tail: true, at: js.indexOf('while') - 2 });
      assert.deepEqual(await phrases('/a.js', js, [col('i < 3'), col('i++')], () => 'true'), ['A condição do laço na linha 1 é verdadeira: o programa entra no corpo do laço.']);
      assert.deepEqual(await phrases('/a.js', js, [col('i < 3'), 2], () => 'false'), ['A condição do laço na linha 1 ficou falsa: o laço terminou.']);
    }
  });

  it('parado no corpo, na mesma linha do if, a condição já foi testada', async () => {
    const js = 'if (i < 3) { i++; j++; }\nfim();\n';
    assert.deepEqual(await phrases('/a.js', js, [{ line: 1, column: 5 }, { line: 1, column: 14 }], () => 'true'), ['A condição da linha 1 foi verdadeira: o programa entrou no if.']);
    assert.deepEqual(await phrases('/a.js', js, [{ line: 1, column: 5 }, { line: 1, column: 14 }, { line: 2, column: 1 }], () => 'true'), ['Nada mudou neste passo.']);
  });
});

describe('duas paradas no mesmo laço', () => {
  it('sem o texto do arquivo não dá para dizer que é um laço, e a leitura não quebra', () => {
    // Código que só existe na memória do programa (o eval, os internos do Node): o painel não tem as linhas.
    assert.equal(inSameLoop([], 453, 453, 'c'), false);
    assert.equal(inSameLoop(['for (;;) {', '  a++;', '}'], 2, 2, 'c'), true);
  });
});
