import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { seen, stepOf } from './debuggerFalso';
import { hex, story, walk, type Stop, type Var } from './gdbMemoria';

/*
 * No C, o char guarda uma letra; o unsigned char, o signed char, o uint8_t e o int8_t, um número pequeno. O gdb manda
 * os dois juntos ("65 'A'"), e, quando não há letra, "-128 '\200'" ou, pela extensão C/C++, só "201 ''". O CodeLLDB
 * manda só a letra: 'A', '\xff'. Valores gravados dos dois debuggers reais, com o mesmo programa.
 */

const X = 0x5ffe57;
const U = 0x5ffe56;

/** int main com um comando por linha, a partir da 2. */
const main = (...body: string[]) => `int main(void) {\n${body.map((l) => `  ${l}\n`).join('')}  return 0;\n}\n`;
const at = (line: number, vars: Record<string, Var>): Stop => [[{ fn: 'main', line, vars }]];

describe('tipos de um byte do C no gdb', () => {
  it('unsigned char é um número, e depois do 255 vem o 0', async () => {
    const x = (value: string): Record<string, Var> => ({ x: ['unsigned char', value, X] });
    const lines = await story(main('unsigned char x = 255;', 'x++;', 'x = 65;', 'x = 201;'), [at(2, x("8 '\\b'")), at(3, x("255 '\uFFFD'")), at(4, x("0 '\\000'")), at(5, x("65 'A'")), at(6, x("201 ''"))]);
    assert.deepEqual(lines, ['x foi criada valendo 255.', 'x mudou de 255 para 0.', 'x mudou de 0 para 65.', 'x mudou de 65 para 201.']);
  });

  it('signed char, uint8_t e int8_t também', async () => {
    const { frames } = await walk(main('signed char s = -5;', 'uint8_t u = 200;', 'int8_t t = -128;', 'usa(s, u, t);'), [
      at(5, { s: ['signed char', "-5 '\uFFFD'"], u: ['uint8_t', "200 ''"], t: ['int8_t', "-128 '\\200'"] }),
    ]);
    assert.deepEqual(seen(frames[0].snapshot), { s: -5, u: 200, t: -128 });
  });

  it('o char mostra a letra; sem letra nenhuma, o número', async () => {
    const values: [string, string][] = [
      ["97 'a'", "'a'"],
      ["10 '\\n'", "'\\n'"],
      ["0 '\\000'", "'\\0'"],
      ["39 '\\''", "'\\''"],
      ["92 '\\\\'", "'\\\\'"],
      ["32 ' '", "' '"],
      ["5 '\\005'", '5'],
      ["-56 ''", '-56'],
      ["-61 '\uFFFD'", '-61'],
    ];
    for (const [value, expected] of values) {
      const { snapshot } = await stepOf({ type: 'cppdbg', file: '/c/a.c', source: main("char c = 'x';", 'usa(c);'), line: 3, scopes: { Locals: [{ name: 'c', type: 'char', value }] } });
      assert.deepEqual(seen(snapshot), { c: expected }, value);
    }
  });

  it('no array de bytes, números; no de char, letras', async () => {
    const source = `typedef unsigned char byte;\n${main('byte cores[4] = {255, 65, 10, 0};', 'char texto[4] = "oi\\n";', 'usa(cores, texto);')}`;
    const { frames } = await walk(source, [at(5, { cores: ['byte [4]', "255 '\uFFFD',65 'A',10 '\\n',0 '\\000'", 0x5ffe40], texto: ['char [4]', "111 'o',105 'i',10 '\\n',0 '\\000'", 0x5ffe44] })]);
    assert.deepEqual(seen(frames[0].snapshot), { cores: ['255', '65', '10', '0'], texto: ["'o'", "'i'", "'\\n'", "'\\0'"] });
  });

  it('num struct, o byte é número e o char é letra', async () => {
    const source = `typedef struct {\n  unsigned char r;\n  char inicial;\n  int8_t grau;\n  unsigned char cor[3];\n} Pixel;\n${main('Pixel p = {200, 80, -3, {1, 2, 3}};', 'usa(&p);')}`;
    const p: Var = ['Pixel', { r: ['unsigned char', "200 ''"], inicial: ['char', "80 'P'"], grau: ['int8_t', "-3 '\\375'"], cor: ['unsigned char [3]', "1 '\\001',2 '\\002',65 'A'"] }, 0x5ffe30];
    const { frames } = await walk(source, [at(9, { p })]);
    assert.deepEqual(seen(frames[0].snapshot), { p: { Pixel: { r: '200', inicial: "'P'", grau: '-3', cor: '[1, 2, 65]' } } });
  });

  it('o ponteiro para um byte segue a variável, como o int *', async () => {
    const source = `void zera(unsigned char *x) {\n  *x = 0;\n}\n${main('unsigned char x = 65;', 'uint8_t u = 200;', 'uint8_t *pu = &u;', '*pu = 7;', 'zera(&x);')}`;
    const vars = (x: string, u: string, pu: string): Record<string, Var> => ({ x: ['unsigned char', x, X], u: ['uint8_t', u, U], pu: ['uint8_t *', pu, 0x5ffe48] });
    const inside = (line: number, x: string): Stop => [
      [
        { fn: 'zera', line, vars: { x: ['unsigned char *', hex(X)] } },
        { fn: 'main', line: 9, vars: vars(x, "7 '\\a'", hex(U)) },
      ],
    ];
    const lines = await story(source, [at(7, vars("65 'A'", "200 ''", '0x1')), at(8, vars("65 'A'", "200 ''", hex(U))), at(9, vars("65 'A'", "7 '\\a'", hex(U))), inside(2, "65 'A'"), inside(3, "0 '\\000'")]);
    assert.deepEqual(lines, ['pu foi criada valendo &u.', 'u mudou de 200 para 7, porque *pu é u.', 'O programa entrou na função zera, com x = &x (main). Quem chamou fica esperando ela terminar.', '*x mudou de 65 para 0.']);
  });

  it('a função que recebe um array de bytes mostra os números', async () => {
    const source = `void soma(unsigned char *v, int n) {\n  v[0] = 9;\n}\n${main('unsigned char v[3] = {1, 65, 200};', 'soma(v, 3);')}`;
    const V = 0x5ffe40;
    const inside = (line: number, first: string): Stop => [
      [
        { fn: 'soma', line, vars: { v: ['unsigned char *', hex(V)], n: ['int', '3'] } },
        { fn: 'main', line: 6, vars: { v: ['unsigned char [3]', `${first},65 'A',200 ''`, V] } },
      ],
    ];
    const { frames } = await walk(source, [inside(2, "1 '\\001'"), inside(3, "9 '\\t'")]);
    assert.deepEqual(seen(frames[0].snapshot), { v: ['1', '65', '200'], n: 3 });
    assert.equal(frames[1].explanation[0], 'v[0] mudou de 1 para 9.');
  });
});

describe('tipos de um byte do C no CodeLLDB', () => {
  const values = async (type: string, ...values: string[]) => {
    const vars = values.map((value, i) => ({ name: `c${i}`, evaluateName: `c${i}`, type, value, variablesReference: 0 }));
    const session: Session = {
      async customRequest(command: string) {
        if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'main', line: 3, column: 3, source: { path: '/c/a.c' } }], totalFrames: 1 };
        if (command === 'scopes') return { scopes: [{ name: 'Local', variablesReference: 1, expensive: false }] };
        if (command === 'variables') return { variables: vars };
        throw new Error(`Syntax error: ${command}`);
      },
    };
    const source = main(`${type} ${values.map((_, i) => `c${i} = 1`).join(', ')};`, 'usa();');
    const step = await collectStep(session, 1, { debugType: 'lldb', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(source), reason: 'step' });
    return Object.values(seen(step!.snapshot));
  };

  it('a letra que ele manda vira o número nos tipos de número', async () => {
    assert.deepEqual(await values('unsigned char', "'\\xff'", "'\\0'", "'A'", "'\\n'", "'''", "'\\'", "'\\a'"), [255, 0, 65, 10, 39, 92, 7]);
    assert.deepEqual(await values('int8_t', "'\\xfb'", "'\\x05'", "'\\x80'"), [-5, 5, -128]);
    assert.deepEqual(await values('uint8_t', "'\\xc9'"), [201]);
  });

  it('no char, a aspa e a barra saem como no código, e o que não é letra vira número', async () => {
    assert.deepEqual(await values('char', "'a'", "'\\n'", "'\\0'", "'''", "'\\'", "'\\x05'", "'\\xc8'"), ["'a'", "'\\n'", "'\\0'", "'\\''", "'\\\\'", '5', '-56']);
  });
});
