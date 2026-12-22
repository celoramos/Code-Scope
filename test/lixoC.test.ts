import * as assert from 'node:assert/strict';
import { names, run, says, type Frame } from './gdb';

/* O gdb manda a variável antes de a linha dela rodar, com o que estava na memória. */

describe('C: lixo da memória fora do painel', () => {
  const soma = 'int dobro(int k) {\n  return k * 2;\n}\nint main(void) {\n  int n = 3, soma = 0;\n  for (int i = 1; i <= n; i++)\n    soma += i;\n  int total = dobro(soma);\n  struct No *lista = cria(total);\n  return 0;\n}\n';
  const main = (line: number, n: string, s: string, i?: string, total = '32761'): Frame => ({
    fn: 'main',
    line,
    vars: { ...(i ? { i: ['int', i] } : {}), n: ['int', n], soma: ['int', s], total: ['int', total], lista: ['struct No *', '0x7ff730ce18b0'] },
  });

  it('a variável do for só aparece depois que o começo do laço roda', async () => {
    const past = await run(soma, [[main(5, '0', '1130')], [main(6, '3', '0', '1130352704')], [main(7, '3', '0', '1')], [main(6, '3', '1', '1')], [main(7, '3', '1', '2')]]);
    assert.deepEqual(past.map(names), [[], ['n', 'soma'], ['i', 'n', 'soma'], ['i', 'n', 'soma'], ['i', 'n', 'soma']]);
    assert.deepEqual(past[1].calls?.at(-1)?.vars.map((v) => v.name), ['n', 'soma']);
    assert.ok(says(past, 2).some((e) => /^i foi criada valendo 1\.$/.test(e)), says(past, 2).join('\n'));
    assert.equal(past[1].condition?.first, true);
  });

  it('na pilha, quem chamou não mostra a variável que está esperando o resultado', async () => {
    const [, inside] = await run(soma, [[main(8, '3', '6')], [{ fn: 'dobro', line: 2, vars: { k: ['int', '6'] } }, main(8, '3', '6')]]);
    assert.deepEqual(inside.calls?.map((c) => c.vars.map((v) => v.name)), [['n', 'soma'], ['k']]);
  });

  it('o ponteiro com lixo nem é seguido', async () => {
    const asked: string[] = [];
    await run(soma, [[main(5, '0', '1130')]], asked);
    assert.deepEqual(asked, []);
  });

  it('for (int x : v): x e as variáveis internas do compilador', async () => {
    const cpp = 'int main() {\n  int v[2] = {4, 5};\n  int s = 0;\n  for (int x : v)\n    s += x;\n  return s;\n}\n';
    const at = (line: number, s: string, x: string): Frame => ({
      fn: 'main',
      line,
      vars: { __for_range: ['int (&)[2]', '0x5ffe'], __for_begin: ['int', '32761'], __for_end: ['int', '1'], x: ['int', x], s: ['int', s] },
    });
    const past = await run(cpp, [[{ fn: 'main', line: 3, vars: { s: ['int', '77'] } }], [at(4, '0', '1708736')], [at(5, '0', '4')], [at(4, '4', '4')]]);
    assert.deepEqual(past.map(names), [[], ['s'], ['s', 'x'], ['s', 'x']]);
  });

  it('int temp; sem valor: aparece quando recebe o primeiro, e continua nas voltas seguintes', async () => {
    const c = 'void f(int a) {\n  int temp;\n  while (a > 0) {\n    if (a % 2)\n      temp = a;\n    a--;\n  }\n}\n';
    const at = (line: number, a: string, temp: string): Frame[] => [{ fn: 'f', line, vars: { a: ['int', a], temp: ['int', temp] } }];
    const past = await run(c, [at(3, '3', '-858993460'), at(4, '3', '-858993460'), at(5, '3', '-858993460'), at(6, '3', '3'), at(3, '2', '3'), at(4, '2', '3')]);
    assert.deepEqual(past.map((s) => names(s).includes('temp')), [false, false, false, true, true, true]);
  });
});
