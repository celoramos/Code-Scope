import * as assert from 'node:assert/strict';
import { run, says, type Frame } from './gdb';

/*
 * No gdb, o F11 na chave que fecha a função para já na linha seguinte de quem chamou: o que a linha da chamada
 * fez com o resultado acontece no mesmo passo. As paradas são as do cppdbg real.
 */

const SOMA = 'int dobro(int k) {\n  int r = k * 2;\n  return r;\n}\nint main(void) {\n  int soma = 1;\n  soma += dobro(4);\n  int total = dobro(soma);\n  if (dobro(total) > 3)\n    soma = 0;\n  return 0;\n}\n';
const main = (line: number, soma: string, total = '32761'): Frame => ({ fn: 'main', line, vars: { soma: ['int', soma], total: ['int', total] } });
const dobro = (line: number, k: string, r: string): Frame => ({ fn: 'dobro', line, vars: { k: ['int', k], r: ['int', r] } });

describe('C: o que a linha da chamada fez aparece quando a função termina', () => {
  it('soma += dobro(4) e int total = dobro(soma)', async () => {
    const past = await run(SOMA, [[main(7, '1')], [dobro(2, '4', '0'), main(7, '1')], [dobro(4, '4', '8'), main(7, '1')], [main(8, '9')], [dobro(4, '9', '18'), main(8, '9')], [main(9, '9', '18')]]);
    assert.deepEqual(says(past, 3), ['dobro terminou. A chamada de main continua de onde parou.', 'soma mudou de 1 para 9.']);
    assert.deepEqual(says(past, 5), ['dobro terminou. A chamada de main continua de onde parou.', 'total foi criada valendo 18.']);
  });

  it('if (dobro(total) > 3): o caminho que o programa tomou', async () => {
    const past = await run(SOMA, [[main(9, '9', '18')], [dobro(4, '18', '36'), main(9, '9', '18')], [main(10, '9', '18')]]);
    assert.deepEqual(says(past, 2), ['dobro terminou. A chamada de main continua de onde parou.', 'A condição da linha 9 foi verdadeira: o programa entrou no if.']);
  });

  it('a linha que só chama a função não ganha frase a mais', async () => {
    const c = 'void f(int k) {\n  k++;\n}\nint main(void) {\n  int a = 1;\n  f(a);\n  return 0;\n}\n';
    const past = await run(c, [[{ fn: 'main', line: 6, vars: { a: ['int', '1'] } }], [{ fn: 'f', line: 3, vars: { k: ['int', '2'] } }, { fn: 'main', line: 6, vars: { a: ['int', '1'] } }], [{ fn: 'main', line: 7, vars: { a: ['int', '1'] } }]]);
    assert.deepEqual(says(past, 2), ['f terminou. A chamada de main continua de onde parou.']);
  });

  it('o array que a função mudou não é contado de novo', async () => {
    const c = 'void ordena(int v[], int n) {\n  v[0] = 1;\n}\nint main(void) {\n  int v[2] = {3, 1}, n = 2;\n  ordena(v, n);\n  n = 0;\n}\n';
    const caller = (line: number, a: string): Frame => ({ fn: 'main', line, vars: { v: ['int [2]', a], n: ['int', '2'] } });
    const inside = (line: number, a: string): Frame => ({ fn: 'ordena', line, vars: { v: ['int [2]', a], n: ['int', '2'] } });
    const past = await run(c, [[caller(6, '3,1')], [inside(2, '3,1'), caller(6, '3,1')], [inside(3, '1,1'), caller(6, '1,1')], [caller(7, '1,1')]]);
    assert.deepEqual(says(past, 2), ['v[0] mudou de 3 para 1.']);
    assert.deepEqual(says(past, 3), ['ordena terminou. A chamada de main continua de onde parou.']);
  });

  it('no JavaScript e no Java, que param de novo na linha da chamada, nada muda', async () => {
    const past = await run(SOMA, [[main(7, '1')], [dobro(4, '4', '8'), main(7, '1')], [main(7, '1')]]);
    assert.deepEqual(says(past, 2), ['dobro terminou. A chamada de main continua de onde parou.']);
  });
});

describe('C: a mesma função chamada de novo sem parar em quem chamou', () => {
  const c = 'int f(int k) {\n  int r = k * 2;\n  return r;\n}\nint main(void) {\n  int s = 0;\n  for (int i = 1; i < 4; i++) s += f(i);\n  return s;\n}\n';
  const at = (line: number, k: string, r: string, s: string, i: string): Frame[] => [
    { fn: 'f', line, vars: { k: ['int', k], r: ['int', r] } },
    { fn: 'main', line: 7, vars: { i: ['int', i], s: ['int', s] } },
  ];

  it('é outra chamada, e não as variáveis mudando de valor', async () => {
    const past = await run(c, [at(3, '1', '2', '0', '1'), at(4, '1', '2', '0', '1'), at(2, '2', '2', '2', '2')]);
    const said = says(past, 2);
    assert.ok(!said.some((e) => /avançou|mudou/.test(e)), said.join('\n'));
    assert.match(said[0], /f.*k = 2/);
  });
});
