import * as assert from 'node:assert/strict';
import { allocatedBy, doneBefore, type Allocation } from '../src/model/blocks';
import { hex, story, walk, type Call, type Stop, type Var } from './gdbMemoria';

/*
 * O tamanho de um array do C que chega por ponteiro é o que ele tinha quando a memória foi pedida, ou quando a função o
 * recebeu. A conta está no código (malloc(n * sizeof(int)), int v[], int n), mas o n de depois pode ser outro: um n--
 * não encolhe o array, e um n++ não o aumenta.
 */

const NOTAS = 0x5ffe00;
const HEAP = 0xb63d60;
const LIXO = '-1163005939';
const num = (n: number): Var => ['int', String(n)];
const ints = (at: number, ...items: (number | string)[]) => Object.fromEntries(items.map((n, i) => [at + 4 * i, ['int', String(n)] as Var]));
const notas = (...items: number[]): Var => [`int [${items.length}]`, items.join(','), NOTAS];
const ptr = (at: number): Var => ['int *', at ? hex(at) : '0x0'];

describe('Tamanho do array que a função recebeu', () => {
  const main = (line: number, ...items: number[]): Call => ({ fn: 'main', line, vars: { notas: notas(...items) } });

  it('o bubble sort que diminui o n não encolhe o array', async () => {
    const c = 'void bolha(int *v, int n) {\n  int trocou = 1;\n  while (trocou) {\n    trocou = 0;\n    for (int i = 0; i < n - 1; i++)\n      if (v[i] > v[i + 1]) trocou = 1;\n    n--;\n  }\n}\nint main(void) {\n  int notas[3] = {1, 2, 3};\n  bolha(notas, 3);\n  return 0;\n}\n';
    const at = (line: number, n: number, trocou: number): Stop => [[{ fn: 'bolha', line, vars: { v: ptr(NOTAS), n: num(n), trocou: num(trocou) } }, main(12, 1, 2, 3)]];
    const { snapshots, frames } = await walk(c, [[[main(12, 1, 2, 3)]], at(2, 3, 1), at(3, 3, 1), at(4, 3, 1), at(5, 3, 0), at(7, 3, 0), at(3, 2, 0), at(9, 2, 0)]);
    assert.deepEqual(snapshots.slice(1).map((s) => s.arrays.map((a) => a.values.length).join()), ['3', '3', '3', '3', '3', '3', '3']);
    assert.match(frames[6].explanation.join(' '), /^n recuou de 3 para 2\. Fim de uma volta do laço/);
  });

  it('nem o laço que leva o n até zero', async () => {
    const c = 'int soma(int v[], int n) {\n  int s = 0;\n  while (n > 0) {\n    n--;\n    s += v[n];\n  }\n  return s;\n}\nint main(void) {\n  int notas[2] = {3, 7};\n  return soma(notas, 2);\n}\n';
    const at = (line: number, n: number, s: number): Stop => [[{ fn: 'soma', line, vars: { v: ptr(NOTAS), n: num(n), s: num(s) } }, main(11, 3, 7)]];
    const { snapshots, frames } = await walk(c, [[[main(11, 3, 7)]], at(2, 2, 0), at(3, 2, 0), at(4, 2, 0), at(5, 1, 0), at(3, 1, 7), at(4, 1, 7), at(5, 0, 7), at(3, 0, 10), at(7, 0, 10)]);
    assert.ok(snapshots.slice(1).every((s) => s.arrays[0]?.values.join() === '3,7'));
    assert.equal(frames[4].explanation[0], 'n recuou de 2 para 1.');
    assert.equal(frames[7].explanation[0], 'n recuou de 1 para 0.');
  });

  it('a recursão recebe um pedaço menor em cada chamada, e cada uma fica com o seu', async () => {
    const c = 'int soma(int v[], int n) {\n  if (n == 0)\n    return 0;\n  int resto = soma(v, n - 1);\n  return v[n - 1] + resto;\n}\nint main(void) {\n  int notas[2] = {3, 7};\n  return soma(notas, 2);\n}\n';
    const call = (line: number, n: number, resto?: number): Call => ({ fn: 'soma', line, vars: { v: ptr(NOTAS), n: num(n), resto: num(resto ?? -1163005939) } });
    const { snapshots } = await walk(c, [[[main(9, 3, 7)]], [[call(2, 2), main(9, 3, 7)]], [[call(4, 2), main(9, 3, 7)]], [[call(2, 1), call(4, 2), main(9, 3, 7)]], [[call(5, 2, 3), main(9, 3, 7)]]]);
    assert.deepEqual(snapshots.slice(1).map((s) => s.arrays[0]?.values.join()), ['3,7', '3,7', '3', '3,7']);
  });

  it('a segunda chamada da mesma função pode receber outro tamanho', async () => {
    const c = 'void zera(int v[], int n) {\n  v[n - 1] = 0;\n}\nint main(void) {\n  int notas[3] = {1, 2, 3};\n  zera(notas, 3); zera(notas, 1);\n  return 0;\n}\n';
    const at = (line: number, n: number, ...items: number[]): Stop => [[{ fn: 'zera', line, vars: { v: ptr(NOTAS), n: num(n) } }, main(6, ...items)]];
    const { snapshots } = await walk(c, [[[main(6, 1, 2, 3)]], at(2, 3, 1, 2, 3), at(3, 3, 1, 2, 0), at(2, 1, 1, 2, 0), at(3, 1, 0, 2, 0)]);
    assert.deepEqual(snapshots.slice(1).map((s) => s.arrays[0]?.values.length), [3, 3, 1, 1]);
  });

  it('o F5 no meio do laço: vale o tamanho já visto, ou o do array de quem chamou', async () => {
    const c = 'int soma(int v[], int n) {\n  int s = 0;\n  while (n > 0) {\n    n--;\n    s += v[n];\n  }\n  return s;\n}\nint main(void) {\n  int notas[3] = {3, 7, 5};\n  return soma(notas, 3);\n}\n';
    const at = (line: number, n: number, jump?: true): Stop => [[{ fn: 'soma', line, vars: { v: ptr(NOTAS), n: num(n), s: num(0) } }, main(11, 3, 7, 5)], jump ? { jump } : {}];
    assert.deepEqual((await walk(c, [at(2, 3), at(5, 2, true), at(5, 1, true)])).snapshots.map((s) => s.arrays[0]?.values.length), [3, 3, 3]);
    assert.deepEqual((await walk(c, [at(5, 2, true), at(5, 1, true)])).snapshots.map((s) => s.arrays[0]?.values.length), [3, 3]);
  });
});

describe('Ponteiro que anda pelo array', () => {
  const main = (line: number, ...items: number[]): Call => ({ fn: 'main', line, vars: { notas: notas(...items) } });

  it('s += *v++: quem muda é o ponteiro, e não os itens', async () => {
    const c = 'int soma(int *v, int n) {\n  int s = 0;\n  for (int i = 0; i < n; i++) {\n    s += *v++;\n  }\n  return s;\n}\nint main(void) {\n  int notas[3] = {3, 9, 5};\n  return soma(notas, 3);\n}\n';
    const at = (line: number, k: number, s: number, i: number): Stop => [[{ fn: 'soma', line, vars: { v: ptr(NOTAS + 4 * k), n: num(3), s: num(s), i: num(i) } }, main(10, 3, 9, 5)]];
    const { frames, snapshots } = await walk(c, [[[main(10, 3, 9, 5)]], at(2, 0, 0, 0), at(3, 0, 0, 0), at(4, 0, 0, 0), at(3, 1, 3, 0), at(4, 1, 3, 1), at(3, 2, 12, 1)]);
    assert.match(frames[4].explanation.join(' '), /^s mudou de 0 para 3\. v mudou de &notas\[0\] para &notas\[1\]\./);
    assert.match(frames[6].explanation.join(' '), /^s mudou de 3 para 12\. v mudou de &notas\[1\] para &notas\[2\]\./);
    assert.ok(snapshots.every((s) => !s.arrays.some((a) => a.name === 'v')));
  });

  it('*dst++ = *src++ copia sem dizer que os dois arrays mudaram', async () => {
    const OUTRA = 0x5ffd00;
    const c = 'void copia(int *dst, const int *src, int n) {\n  while (n--)\n    *dst++ = *src++;\n}\nint main(void) {\n  int notas[2] = {3, 9};\n  int outra[2] = {0};\n  copia(outra, notas, 2);\n  return 0;\n}\n';
    const at = (line: number, k: number, n: number, ...outra: number[]): Stop => [
      [
        { fn: 'copia', line, vars: { dst: ptr(OUTRA + 4 * k), src: ['const int *', hex(NOTAS + 4 * k)], n: num(n) } },
        { fn: 'main', line: 8, vars: { notas: notas(3, 9), outra: ['int [2]', outra.join(','), OUTRA] } },
      ],
    ];
    const said = await story(c, [at(2, 0, 2, 0, 0), at(3, 0, 1, 0, 0), at(2, 1, 1, 3, 0), at(3, 1, 0, 3, 0)]);
    assert.match(said[0], /^n recuou de 2 para 1\. A condição/);
    assert.match(said[1], /^dst mudou de &outra\[0\] para &outra\[1\]\. src mudou de &notas\[0\] para &notas\[1\]\. Fim de uma volta/);
  });
});

describe('Memória pedida com malloc e realloc', () => {
  const main = (line: number, vars: Record<string, Var>, heap: Record<number, Var> = {}): Stop => [[{ fn: 'main', line, vars }], { heap }];

  it('o array cresce quando o realloc roda, e não quando o n muda', async () => {
    const c = 'int main(void) {\n  int *v = NULL;\n  int n = 0;\n  v = realloc(v, (n + 1) * sizeof(int));\n  v[n] = 7;\n  n++;\n  v = realloc(v, (n + 1) * sizeof(int));\n  v[n] = 3;\n  n++;\n  return 0;\n}\n';
    const at = (line: number, n: number, ...items: (number | string)[]) => main(line, { v: ptr(items.length ? HEAP : 0), n: num(n) }, ints(HEAP, ...items));
    const said = await story(c, [at(4, 0), at(5, 0, LIXO), at(6, 0, 7), at(7, 1, 7), at(8, 1, 7, LIXO), at(9, 1, 7, 3), at(10, 2, 7, 3)]);
    assert.deepEqual(said, [
      'O array v foi criado com 1 posição.',
      `v[0] mudou de ${LIXO} para 7.`,
      'n avançou de 0 para 1.',
      'v agora tem 2 posições (antes tinha 1).',
      `v[1] mudou de ${LIXO} para 3.`,
      'n avançou de 1 para 2.',
    ]);
  });

  it('cap *= 2 ainda não aumentou nada, e o segundo malloc não vale para o primeiro', async () => {
    const c = 'int main(void) {\n  int cap = 2;\n  int *w = malloc(cap * sizeof(int));\n  cap *= 2;\n  w = realloc(w, cap * sizeof(int));\n  cap = 1;\n  return 0;\n}\n';
    const at = (line: number, cap: number, ...items: (number | string)[]) => main(line, { cap: num(cap), w: ptr(HEAP) }, ints(HEAP, ...items));
    const said = await story(c, [at(3, 2, 5, 6), at(4, 2, 5, 6), at(5, 4, 5, 6), at(6, 4, 5, 6, LIXO, LIXO), at(7, 1, 5, 6, LIXO, LIXO)]);
    assert.deepEqual(said, ['O array w foi criado com 2 posições.', 'cap mudou de 2 para 4.', 'w agora tem 4 posições (antes tinha 2).', 'cap mudou de 4 para 1.']);
  });

  it('a conta que muda o n na própria linha', async () => {
    const c = 'int main(void) {\n  int *v = NULL;\n  int n = 0;\n  v = realloc(v, ++n * sizeof(int));\n  v = realloc(v, (n + 1) * sizeof(int)); v[n++] = 5;\n  return 0;\n}\n';
    const at = (line: number, n: number, ...items: (number | string)[]) => main(line, { v: ptr(items.length ? HEAP : 0), n: num(n) }, ints(HEAP, ...items));
    const { snapshots } = await walk(c, [at(4, 0), at(5, 1, LIXO), at(6, 2, LIXO, 5)]);
    assert.deepEqual(snapshots.map((s) => s.arrays[0]?.values.length), [undefined, 1, 2]);
  });

  it('o F5 depois do laço: o n já contou o último item', async () => {
    const c = 'int main(void) {\n  int *v = NULL;\n  int n = 0;\n  while (n < 2) {\n    v = realloc(v, (n + 1) * sizeof(int));\n    v[n] = n;\n    n++;\n  }\n  n = 0;\n  return 0;\n}\n';
    const at = (line: number, n: number, ...items: (number | string)[]): Stop => [[{ fn: 'main', line, vars: { v: ptr(items.length ? HEAP : 0), n: num(n) } }], { heap: ints(HEAP, ...items), jump: true }];
    const sizes = async (...stops: Stop[]) => (await walk(c, stops)).snapshots.map((s) => s.arrays[0]?.values.length);
    assert.deepEqual(await sizes(at(9, 2, 0, 1)), [2]);
    assert.deepEqual(await sizes(at(6, 1, 0, LIXO)), [2]);
    assert.deepEqual(await sizes(at(5, 1, 0)), [1], 'a volta anterior já pediu a memória');
    assert.deepEqual(await sizes(at(10, 0, 0, 1)), [undefined], 'ninguém sabe quanto o n valia');
    assert.deepEqual(await sizes(at(9, 2, 0, 1), at(10, 0, 0, 1)), [2, 2]);
  });
});

describe('Memória pedida dentro de outra função', () => {
  const CRIA = 'int *cria(int n) {\n  int *v = malloc(n * sizeof(int));\n  for (int i = 0; i < n; i++) v[i] = i;\n  return v;\n}\nint main(void) {\n  int *w = cria(3);\n  w[1] = 99;\n  int *meio = w + 1;\n  *meio = 5;\n  free(w);\n  return 0;\n}\n';
  const L = Number(LIXO);
  const main = (line: number, w: number, meio: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { w: ptr(w), meio: ptr(meio) } }], { heap: ints(HEAP, ...items) }];
  const fim = [main(8, HEAP, L, 0, 1, 2), main(9, HEAP, L, 0, 99, 2), main(10, HEAP, HEAP + 4, 0, 99, 2), main(11, HEAP, HEAP + 4, 0, 5, 2), main(12, HEAP, HEAP + 4, 0, 1, 2)];
  const contado = [
    'w[1] mudou de 1 para 99.',
    'meio foi criada valendo &w[1].',
    'w[1] mudou de 99 para 5, porque *meio é w[1].',
    'A memória para onde w e meio apontavam foi liberada: eles ainda guardam o endereço, mas o que estava lá não vale mais.',
  ];

  it('quem recebe o endereço de volta tem o array inteiro', async () => {
    const dentro = (line: number, v: number, ...items: number[]): Stop => [[{ fn: 'cria', line, vars: { n: num(3), v: ptr(v) } }, main(7, L, L)[0][0]], { heap: ints(HEAP, ...items) }];
    const said = await story(CRIA, [main(7, L, L), dentro(2, L), dentro(3, HEAP, L, L, L), dentro(4, HEAP, 0, 1, 2), dentro(5, HEAP, 0, 1, 2), ...fim]);
    assert.equal(said[4], 'cria terminou. A chamada de main continua de onde parou. O array w foi criado com 3 posições.');
    assert.deepEqual(said.slice(5), contado);
  });

  it('e o F10 por cima da chamada também sabe o tamanho', async () => {
    const said = await story(CRIA, [main(7, L, L), ...fim]);
    assert.deepEqual(said, ['O array w foi criado com 3 posições.', ...contado]);
  });

  it('a função que guarda o array na variável de quem chamou', async () => {
    const c = 'void insere(int **v, int *n, int x) {\n  *v = realloc(*v, (*n + 1) * sizeof(int));\n  (*v)[*n] = x;\n  (*n)++;\n}\nint main(void) {\n  int *v = NULL;\n  int n = 0;\n  insere(&v, &n, 8);\n  insere(&v, &n, 6);\n  n = 0;\n  return 0;\n}\n';
    const at = (line: number, n: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { v: ptr(items.length ? HEAP : 0), n: num(n) } }], { heap: ints(HEAP, ...items) }];
    assert.deepEqual(await story(c, [at(9, 0), at(10, 1, 8), at(11, 2, 8, 6), at(12, 0, 8, 6)]), [
      'O array v foi criado com 1 posição. n avançou de 0 para 1.',
      'v agora tem 2 posições (antes tinha 1). n avançou de 1 para 2.',
      'n mudou de 2 para 0.',
    ]);
  });

  it('dois ponteiros para o mesmo começo: o primeiro é o array, e o outro aponta para ele', async () => {
    const c = 'int *cria(int n) {\n  return malloc(n * sizeof(int));\n}\nint main(void) {\n  int *w = cria(2);\n  int *p = w;\n  p++;\n  return 0;\n}\n';
    const at = (line: number, w: number, p: number): Stop => [[{ fn: 'main', line, vars: { p: ptr(p), w: ptr(w) } }], { heap: ints(HEAP, 4, 6) }];
    assert.deepEqual(await story(c, [at(5, L, L), at(6, HEAP, L), at(7, HEAP, HEAP), at(8, HEAP, HEAP + 4)]), ['O array w foi criado com 2 posições.', 'p foi criada valendo &w[0].', 'p mudou de &w[0] para &w[1].']);
  });
});

describe('Quem mostra o array, quando mais de um ponteiro leva a ele', () => {
  const L = Number(LIXO);
  const B = HEAP + 0x40;
  const at = (line: number, vars: Record<string, number>, a: number[], b: number[] = [], outras: Record<string, Var> = {}): Stop => [
    [{ fn: 'main', line, vars: { ...Object.fromEntries(Object.entries(vars).map(([name, v]) => [name, ptr(v)])), ...outras } }],
    { heap: { ...ints(HEAP, ...a), ...ints(B, ...b) } },
  ];

  it('o realloc que passa por um ponteiro de ajuda: o array continua sendo o v', async () => {
    const c = 'int main(void) {\n  int *v = calloc(2, sizeof(int));\n  v[0] = 7;\n  int *novo = realloc(v, 3 * sizeof(int));\n  v = novo;\n  v[1] = 5;\n  return 0;\n}\n';
    const antes = [at(2, { v: L, novo: L }, []), at(3, { v: HEAP, novo: L }, [0, 0]), at(4, { v: HEAP, novo: L }, [7, 0])];
    const mudou = await walk(c, [...antes, at(5, { v: HEAP, novo: B }, [1, 2], [7, 0, L]), at(6, { v: B, novo: B }, [1, 2], [7, 0, L]), at(7, { v: B, novo: B }, [1, 2], [7, 5, L])]);
    assert.deepEqual(mudou.snapshots.map((s) => s.arrays.map((a) => `${a.name}=${a.values.length}`).join(' ')), ['', 'v=2', 'v=2', 'novo=3', 'v=3 novo=3', 'v=3 novo=3']);
    assert.equal(mudou.frames[3].explanation.join(' '), 'O array novo foi criado com 3 posições. A memória para onde v apontava foi liberada: v ainda guarda o endereço, mas o que estava lá não vale mais.');
    assert.match(mudou.frames[5].explanation[0], /^v\[1\] mudou de 0 para 5/);
    // O realloc que coube no mesmo lugar: o v já tem o tamanho novo.
    const ficou = await walk(c, [...antes, at(5, { v: HEAP, novo: HEAP }, [7, 0, L]), at(6, { v: HEAP, novo: HEAP }, [7, 0, L]), at(7, { v: HEAP, novo: HEAP }, [7, 5, L])]);
    assert.deepEqual(ficou.snapshots.slice(3).map((s) => s.arrays.map((a) => `${a.name}=${a.values.length}`).join(' ')), ['v=3 novo=3', 'v=3 novo=3', 'v=3 novo=3']);
    assert.match(ficou.frames[3].explanation[0], /^v agora tem 3 posições \(antes tinha 2\)\./);
  });

  it('trocar dois ponteiros com um terceiro: quem não saiu do lugar não mudou', async () => {
    const c = 'int main(void) {\n  int *atual = calloc(2, sizeof(int));\n  int *prox = calloc(2, sizeof(int));\n  int *tmp = atual;\n  atual = prox;\n  prox = tmp;\n  prox[1] = atual[1];\n  return 0;\n}\n';
    const said = await story(c, [at(4, { atual: HEAP, prox: B, tmp: L }, [1, 2], [3, 4]), at(5, { atual: HEAP, prox: B, tmp: HEAP }, [1, 2], [3, 4]), at(6, { atual: B, prox: B, tmp: HEAP }, [1, 2], [3, 4]), at(7, { atual: B, prox: HEAP, tmp: HEAP }, [1, 2], [3, 4]), at(8, { atual: B, prox: HEAP, tmp: HEAP }, [1, 4], [3, 4])]);
    // Os itens não mudaram: quem mudou foi o ponteiro.
    assert.deepEqual(said, [
      'tmp não é uma cópia: atual e tmp são o mesmo array. Mudar um muda o outro.',
      'atual agora é outro array: [3, 4]. prox não é uma cópia: atual e prox são o mesmo array. Mudar um muda o outro.',
      'prox agora é outro array: [1, 2]. tmp não é uma cópia: prox e tmp são o mesmo array. Mudar um muda o outro.',
      'prox[1] mudou de 2 para 4.',
    ]);
  });

  it('o ponteiro que anda pelo array não é outro array, ainda que comece no mesmo lugar', async () => {
    const c = 'int main(void) {\n  int *v = malloc(2 * sizeof(int));\n  for (int *p = v; p < v + 2; p++) {\n    *p = p[0] + 1;\n  }\n  return 0;\n}\n';
    const { snapshots } = await walk(c, [at(3, { v: HEAP, p: L }, [4, 6]), at(4, { v: HEAP, p: HEAP }, [4, 6]), at(3, { v: HEAP, p: HEAP }, [5, 6]), at(4, { v: HEAP, p: HEAP + 4 }, [5, 6])]);
    assert.deepEqual(snapshots.map((s) => s.arrays.map((a) => a.name).join()), ['v', 'v', 'v', 'v']);
    assert.deepEqual(snapshots.map((s) => s.scalars?.find((x) => x.name === 'p')?.value), [undefined, '&v[0]', '&v[0]', '&v[1]']);
  });

  it('a variável nova com o mesmo nome da de quem chamou não faz o ponteiro mudar', async () => {
    const c = 'void f(int *p) {\n  *p = 1;\n  int x = 2;\n  *p = x;\n}\nint main(void) {\n  int x = 0;\n  f(&x);\n  return 0;\n}\n';
    const X = 0x5ffe5c;
    const dentro = (line: number, fora: number, x: number): Stop => [[{ fn: 'f', line, vars: { p: ptr(X), x: ['int', String(x), 0x5ffe20] } }, { fn: 'main', line: 8, vars: { x: ['int', String(fora), X] } }]];
    const said = await story(c, [dentro(2, 0, L), dentro(3, 1, L), dentro(4, 1, 2), dentro(5, 2, 2)]);
    assert.deepEqual(said, ['*p mudou de 0 para 1.', 'x foi criada valendo 2.', '*p mudou de 1 para 2.']);
  });

  it('o ponteiro que a função recebe sem o tamanho mostra o array inteiro de quem chamou', async () => {
    const c = '#define N 3\nvoid zera(int v[]) {\n  for (int i = 0; i < N; i++) v[i] = 0;\n}\nint main(void) {\n  int notas[N] = {1, 2, 3};\n  zera(notas);\n  return 0;\n}\n';
    const { snapshots } = await walk(c, [[[{ fn: 'zera', line: 3, vars: { v: ptr(NOTAS) } }, { fn: 'main', line: 7, vars: { notas: notas(1, 2, 3) } }]]]);
    assert.deepEqual(snapshots[0].arrays.map((a) => [a.name, a.values.join()]), [['v', '1,2,3']]);
  });

  it('o array global pedido em outra função', async () => {
    const c = 'int *v;\nvoid inicia(void) {\n  v = malloc(3 * sizeof(int));\n  v[0] = 1;\n}\nint main(void) {\n  inicia();\n  v[1] = 2;\n  int *p = &v[1];\n  return 0;\n}\n';
    const V = 0x407030;
    const stop = (fn: string, line: number, addr: number, p: number, ...items: number[]): Stop => [
      [...(fn === 'inicia' ? [{ fn, line, vars: {} }] : []), { fn: 'main', line: fn === 'main' ? line : 7, vars: { p: ptr(p) } }],
      { globals: { v: ['int *', addr ? hex(addr) : '0x0', V] }, heap: ints(HEAP, ...items) },
    ];
    const passos = [stop('main', 7, 0, L), stop('inicia', 3, 0, L), stop('inicia', 4, HEAP, L, L, L, L), stop('inicia', 5, HEAP, L, 1, L, L), stop('main', 8, HEAP, L, 1, L, L), stop('main', 9, HEAP, L, 1, 2, L), stop('main', 10, HEAP, HEAP + 4, 1, 2, L)];
    assert.deepEqual((await walk(c, passos)).snapshots.map((s) => s.arrays[0]?.values.length), [undefined, undefined, 3, 3, 3, 3, 3]);
    assert.equal((await story(c, passos)).at(-1), 'p foi criada valendo &v[1].');
    // O F5 direto para o main, depois do inicia().
    const pulo = stop('main', 9, HEAP, L, 1, 2, L);
    pulo[1]!.jump = true;
    assert.equal((await walk(c, [pulo])).snapshots[0].arrays[0]?.values.length, 3);
  });
});

describe('Ponteiro para o meio da memória que foi liberada', () => {
  const at = (line: number, vars: Record<string, Var>, heap: Record<number, Var>): Stop => [[{ fn: 'main', line, vars }], { heap, sizes: { Aluno: 8 } }];
  const said = 'A memória para onde v e p apontavam foi liberada: eles ainda guardam o endereço, mas o que estava lá não vale mais.';

  it('continua sem valer nos passos seguintes, até o endereço ser pedido de novo', async () => {
    const c = 'int main(void) {\n  int *v = calloc(3, sizeof(int));\n  int *p = &v[2];\n  free(v);\n  int x = 1;\n  v = calloc(3, sizeof(int));\n  x = 2;\n  return 0;\n}\n';
    const passo = (line: number, v: number, p: number, x: number, ...itens: number[]) => at(line, { v: ptr(v), p: ptr(p), x: ['int', String(x)] }, ints(HEAP, ...itens));
    const { frames, snapshots } = await walk(c, [passo(3, HEAP, 7, 7, 1, 2, 3), passo(4, HEAP, HEAP + 8, 7, 1, 2, 3), passo(5, HEAP, HEAP + 8, 7, 9, 9, 9), passo(6, HEAP, HEAP + 8, 1, 9, 9, 9), passo(7, HEAP, HEAP + 8, 1, 0, 0, 0), passo(8, HEAP, HEAP + 8, 2, 0, 0, 0)]);
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')).slice(0, 4), ['p foi criada valendo &v[2].', said, 'x foi criada valendo 1.', 'O array v foi criado com 3 posições.']);
    assert.deepEqual(snapshots[3].arrays, []);
    assert.deepEqual(snapshots[5].arrays.map((a) => a.values.join()), ['0,0,0']);
  });

  it('num array de structs, e no campo de um deles', async () => {
    const c = 'typedef struct {\n  int id;\n  float nota;\n} Aluno;\nint main(void) {\n  Aluno *v = calloc(3, sizeof(Aluno));\n  Aluno *p = &v[1];\n  float *n = &v[2].nota;\n  free(v);\n  return 0;\n}\n';
    const heap = Object.fromEntries([0, 1, 2].map((i) => [HEAP + 8 * i, ['Aluno', { id: ['int', String(i)], nota: ['float', String(5 + i)] }] as Var]));
    const passo = (line: number, p: number, n: number) => at(line, { v: ['Aluno *', hex(HEAP)], p: ['Aluno *', hex(p)], n: ['float *', hex(n)] }, heap);
    const { frames, snapshots } = await walk(c, [passo(7, 7, 7), passo(8, HEAP + 8, 7), passo(9, HEAP + 8, HEAP + 20), passo(10, HEAP + 8, HEAP + 20)]);
    assert.deepEqual(snapshots[2].scalars?.map((s) => `${s.name}=${s.value}`).filter((s) => !s.startsWith('*')), ['n=&v[2].nota']);
    assert.equal(frames[3].explanation.join(' '), 'A memória para onde v, p e n apontavam foi liberada: eles ainda guardam o endereço, mas o que estava lá não vale mais.');
  });
});

describe('O que uma linha pede de memória', () => {
  const FUNCOES = [
    'int *cria(int n) { int *v = malloc(n * sizeof(int)); return v; }',
    'float *direto(int linhas, int colunas) { return calloc(linhas * colunas, sizeof(float)); }',
    'void preenche(int **v, int *n) { *n = 4; *v = malloc(*n * sizeof(int)); }',
    'void cresce(int **v, int *n) { *v = realloc(*v, (*n + 1) * sizeof(int)); (*n)++; }',
    'void inicia(Pilha *p, int cap) { p->itens = malloc(cap * sizeof(int)); p->cap = cap; p->topo = 0; }',
    'void dobra(Pilha *p) { if (p->topo == p->cap) { p->cap *= 2; p->itens = realloc(p->itens, p->cap * sizeof(int)); } p->topo++; }',
    'int *perdido(int n) { int t = n * 2; int *v = malloc(t * sizeof(int)); return v; }',
    'No *no(int v) { No *novo = malloc(sizeof(No)); novo->v = v; return novo; }',
    'int *outro(void) { return cria(7); }',
    'int *pergunta(int *n) { int tam; scanf("%d", &tam); int *v = malloc(tam * sizeof(int)); *n = tam; return v; }',
    'int cuidadosa(int **v, int *n) { int *novo = realloc(*v, (*n + 1) * sizeof(int)); if (novo == NULL) return 0; *v = novo; (*n)++; return 1; }',
    'void teimosa(int **v, int *n) { int *novo; if (!(novo = realloc(*v, (*n + 1) * sizeof(int)))) { printf("erro"); exit(1); } *v = novo; ++*n; }',
    'void garante(Pilha *p) { if (p->topo < p->cap) return; int nova = p->cap * 2; int *novo = realloc(p->itens, nova * sizeof(int)); if (!novo) exit(1); p->itens = novo; p->cap = nova; }',
    'void positivo(int **v, int *n, int x) { if (x < 0) return; *v = realloc(*v, (*n + 1) * sizeof(int)); (*v)[*n] = x; (*n)++; }',
    'void conta(int *n, int x) { if (x < 0) return; (*n)++; }',
  ].join('\n');
  const show = (list: readonly Allocation[]) => list.map((a) => `${a.target} = ${a.count ?? '?'}${a.maybe ? ' (talvez)' : ''}`);
  const of = (code: string, result?: boolean) => show(allocatedBy(code, FUNCOES, result));

  it('na própria linha', () => {
    assert.deepEqual(of('int *v = malloc(n * sizeof(int));'), ['v = n']);
    assert.deepEqual(of('int *v = (int *) malloc(sizeof(int) * (n + 1));'), ['v = (n + 1)']);
    assert.deepEqual(of('p->itens = calloc(p->cap, sizeof *p->itens);'), ['p->itens = p->cap']);
    assert.deepEqual(of('(*l).itens = new int[10];'), ['l->itens = 10']);
    assert.deepEqual(of('Aluno *turma = new Aluno[n];'), ['turma = n']);
    assert.deepEqual(of('int *a = malloc(3 * sizeof(int)), *b = malloc(4 * sizeof(int));'), ['a = 3', 'b = 4']);
    assert.deepEqual(of('if ((v = malloc(n * sizeof(int))) == NULL) return 1;'), ['v = n']);
    assert.deepEqual(of('m[i] = malloc(3 * sizeof(int));'), ['m[i] = 3']);
    assert.deepEqual(of('No *novo = malloc(sizeof(No));'), ['novo = ?']);
    assert.deepEqual(of('int *v = malloc(leTamanho() * sizeof(int));'), ['v = ?']);
    assert.deepEqual(of('int *v = malloc(100);'), ['v = ?'], 'bytes, e não itens');
    assert.deepEqual(of('int *v = malloc(sizeof(int) * n + 1);'), ['v = ?'], 'um byte a mais não é um item');
    assert.deepEqual(of('int *v = malloc((n > 0 ? n : 1) * sizeof(int));'), ['v = (n > 0 ? n : 1)']);
    assert.deepEqual(of('printf("v = malloc(3 * sizeof(int))"); // v = malloc(3 * sizeof(int))'), []);
  });

  it('com o n mudando na mesma linha: a conta vale depois de ela rodar', () => {
    assert.deepEqual(of('v = realloc(v, ++n * sizeof(int));'), ['v = n']);
    assert.deepEqual(of('v = realloc(v, n++ * sizeof(int));'), ['v = (n - 1)']);
    assert.deepEqual(of('v = realloc(v, (cap *= 2) * sizeof(int));'), ['v = cap']);
    assert.deepEqual(of('v = realloc(v, (n + 1) * sizeof(int)); v[n++] = x;'), ['v = ((n - 1) + 1)']);
    assert.deepEqual(of('v = malloc(n * sizeof(int)); n = 0;'), ['v = ?']);
    assert.deepEqual(of('v = malloc(n * sizeof(int)); if (x) n++;'), ['v = ?']);
    assert.deepEqual(of('v = malloc(n * sizeof(int)); conta(&n, 3);'), ['v = ?']);
    assert.deepEqual(of('v = malloc(n * sizeof(int)); if (v) n++;'), ['v = (n - 1)'], 'o malloc de uma aula não falha');
    assert.deepEqual(of('v = malloc(n * sizeof(int)); scanf("%d", &n);'), ['v = ?']);
    assert.deepEqual(of('int *v = new int[n]; std::cin >> n >> m;'), ['v = ?']);
  });

  it('por dentro das funções do programa', () => {
    assert.deepEqual(of('int *w = cria(k + 1);'), ['w = (k + 1)']);
    assert.deepEqual(of('float *m = direto(3, c);'), ['m = 3 * c']);
    assert.deepEqual(of('preenche(&v, &n);'), ['v = n']);
    assert.deepEqual(of('cresce(&v, &n);'), ['v = ((n - 1) + 1)']);
    assert.deepEqual(of('inicia(&p, 10);'), ['p.itens = 10']);
    assert.deepEqual(of('dobra(&p);'), ['p.itens = p.cap (talvez)']);
    assert.deepEqual(of('dobra(p);'), ['p->itens = p->cap (talvez)']);
    assert.deepEqual(of('int *v = perdido(3);'), ['v = ?'], 't só existe dentro dela');
    assert.deepEqual(of('No *a = no(3);'), ['a = ?']);
    assert.deepEqual(of('int *z = outro();'), ['z = 7']);
    assert.deepEqual(of('int *z = pergunta(&n);'), ['z = n'], 'o tam some, mas o valor dele ficou no n');
    assert.deepEqual(of('int *z = cria(leTamanho());'), ['z = ?']);
  });

  it('quando um if, um laço, um switch ou um return decide', () => {
    assert.deepEqual(of('cuidadosa(&v, &n);'), ['v = ((n - 1) + 1)'], 'o return é só para quando falta memória');
    assert.deepEqual(of('teimosa(&v, &n);'), ['v = ((n - 1) + 1)']);
    assert.deepEqual(of('garante(&p);'), ['p.itens = p.cap (talvez)']);
    assert.deepEqual(of('positivo(&v, &n, x);'), ['v = ((n - 1) + 1) (talvez)']);
    const DOIS = 'if (x) v = malloc(3 * sizeof(int)); else v = malloc(5 * sizeof(int));';
    assert.deepEqual([of(DOIS), of(DOIS, true), of(DOIS, false)], [['v = ?'], ['v = 3'], ['v = 5']]);
    assert.deepEqual(of('switch (x) { case 1: v = malloc(3 * sizeof(int)); break; case 2: v = malloc(5 * sizeof(int)); break; }'), ['v = ? (talvez)']);
    assert.deepEqual(of('switch (x) { case 1: v = malloc(3 * sizeof(int)); break; default: n = 3; }'), ['v = 3 (talvez)']);
    assert.deepEqual(of('while (le(&x)) { if (n == cap) { cap *= 2; v = realloc(v, cap * sizeof(int)); } v[n++] = x; }'), ['v = cap (talvez)']);
    assert.deepEqual(of('while (1) { if (!le(&x)) break; v = realloc(v, (n + 1) * sizeof(int)); v[n++] = x; }'), ['v = ((n - 1) + 1) (talvez)']);
    assert.deepEqual(of('for (int i = 0; i < 20; i++) { if (n % 10 == 0) v = realloc(v, (n + 10) * sizeof(int)); v[n++] = i; }'), ['v = ? (talvez)'], 'de dez em dez');
  });

  it('o que a função já pediu quando chega numa linha', () => {
    const c = [
      'int main(void) {', // 1
      '  int cap = 2, n = 0, x;',
      '  int *v = malloc(cap * sizeof(int));', // 3
      '  while (scanf("%d", &x) == 1) {',
      '    if (n == cap) {', // 5
      '      cap *= 2;',
      '      v = realloc(v, cap * sizeof(int));', // 7
      '    }',
      '    v[n++] = x;', // 9
      '  }',
      '  int *w = NULL;', // 11
      '  for (int i = 0; i < n; i++) {',
      '    int *novo = realloc(w, (i + 1) * sizeof(int));', // 13
      '    if (novo == NULL) return 1;',
      '    w = novo;', // 15
      '    w[i] = v[i];',
      '  }', // 17
      '  switch (n) {',
      '    case 1:', // 19
      '      v = realloc(v, 3 * sizeof(int));',
      '      break;', // 21
      '    default:',
      '      n = 3;', // 23
      '  }',
      '  do {', // 25
      '    v = realloc(v, n * sizeof(int));',
      '  } while (n-- > 9);', // 27
      '  return 0;',
      '}', // 29
    ].join('\n');
    const v = (line: number) => show(doneBefore(c, line).asked).filter((a) => a.startsWith('v ')).join();
    const w = (line: number) => show(doneBefore(c, line).asked).filter((a) => a.startsWith('w ')).join();
    assert.deepEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(v), ['', '', 'v = cap', 'v = cap', 'v = cap', 'v = (cap / 2)', 'v = cap', 'v = cap', 'v = cap', 'v = cap']);
    assert.deepEqual([20, 21, 23, 25, 26, 27, 28].map(v), ['v = cap', 'v = 3', 'v = cap', 'v = ?', 'v = ?', 'v = n', 'v = (n + 1)']);
    // No cabeçalho do for, o i ainda não andou.
    assert.deepEqual([11, 12, 13, 15, 16, 17, 18].map(w), ['', 'w = (i + 1) (talvez)', 'w = ((i - 1) + 1) (talvez)', 'w = ((i - 1) + 1) (talvez)', 'w = (i + 1)', 'w = (i + 1)', 'w = ((i - 1) + 1) (talvez)']);
  });
});
