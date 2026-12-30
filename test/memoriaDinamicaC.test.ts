import * as assert from 'node:assert/strict';
import { allocatedBy, doneBefore, type Allocation } from '../src/model/blocks';
import { hex, story, walk, type Call, type Fields, type Stop, type Var } from './gdbMemoria';

/*
 * Os programas de uma aula de alocação dinâmica: a pilha com int *itens, a matriz int **m, a lista de textos char **nomes e
 * a função que aumenta o array de quem chamou por um int **v. O endereço não diz nada ao aluno: o que ele quer ver são os
 * itens, com o tamanho que o programa pediu.
 */

const HEAP = 0xb63d60;
const LIXO = -1163005939;
const num = (n: number): Var => ['int', String(n)];
const ints = (at: number, ...items: number[]) => Object.fromEntries(items.map((n, i) => [at + 4 * i, num(n)]));
const ptr = (type: string, at: number): Var => [type, at ? hex(at) : '0x0'];

describe('A função que aumenta o array de quem chamou: int **v', () => {
  const C = 'void insere(int **v, int *n, int x) {\n  *v = realloc(*v, (*n + 1) * sizeof(int));\n  (*v)[*n] = x;\n  (*n)++;\n}\nint main(void) {\n  int *v = NULL;\n  int n = 0;\n  insere(&v, &n, 8);\n  insere(&v, &n, 6);\n  return 0;\n}\n';
  const [V, N] = [0x5ffe50, 0x5ffe5c];
  const main = (line: number, n: number, items: number[]): Call => ({ fn: 'main', line, vars: { v: ['int *', items.length ? hex(HEAP) : '0x0', V], n: ['int', String(n), N] } });
  const dentro = (line: number, de: number, x: number, n: number, ...items: number[]): Stop => [[{ fn: 'insere', line, vars: { v: ptr('int **', V), n: ptr('int *', N), x: num(x) } }, main(de, n, items)], { heap: ints(HEAP, ...items) }];
  const fora = (line: number, n: number, ...items: number[]): Stop => [[main(line, n, items)], { heap: ints(HEAP, ...items) }];

  it('mostra os itens lá dentro, com o tamanho de cada momento', async () => {
    const said = await story(C, [fora(9, 0), dentro(2, 9, 8, 0), dentro(3, 9, 8, 0, LIXO), dentro(4, 9, 8, 0, 8), dentro(5, 9, 8, 1, 8), fora(10, 1, 8), dentro(2, 10, 6, 1, 8), dentro(3, 10, 6, 1, 8, LIXO), dentro(4, 10, 6, 1, 8, 6), dentro(5, 10, 6, 2, 8, 6), fora(11, 2, 8, 6)]);
    assert.deepEqual(said.slice(1, 5), ['O array (*v) foi criado com 1 posição.', `(*v)[0] mudou de ${LIXO} para 8.`, '*n mudou de 0 para 1.', 'insere terminou. A chamada de main continua de onde parou. O array v foi criado com 1 posição. n avançou de 0 para 1.']);
    assert.deepEqual(said.slice(6, 9), ['(*v) agora tem 2 posições (antes tinha 1).', `(*v)[1] mudou de ${LIXO} para 6.`, '*n mudou de 1 para 2.']);
    assert.match(said[9], /^insere terminou\. A chamada de main continua de onde parou\./);
  });

  it('na mesma função, o array já tem nome: *pp não é outro', async () => {
    const c = 'int main(void) {\n  int *v = calloc(2, sizeof(int));\n  int **pp = &v;\n  (*pp)[1] = 5;\n  return 0;\n}\n';
    const at = (line: number, pp: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { pp: ptr('int **', pp), v: ['int *', hex(HEAP), V] } }], { heap: ints(HEAP, ...items) }];
    const { snapshots } = await walk(c, [at(3, 7, 0, 0), at(4, V, 0, 0), at(5, V, 0, 5)]);
    assert.deepEqual(snapshots.map((s) => s.arrays.map((a) => a.name).join()), ['v', 'v', 'v']);
  });
});

describe('O array que um struct guarda por um ponteiro: int *itens', () => {
  const C = [
    'typedef struct {', // 1
    '  int *itens;',
    '  int topo;',
    '  int cap;',
    '} Pilha;', // 5
    'void inicia(Pilha *p, int cap) {',
    '  p->itens = malloc(cap * sizeof(int));',
    '  p->topo = 0;',
    '  p->cap = cap;',
    '}', // 10
    'void empilha(Pilha *p, int x) {',
    '  if (p->topo == p->cap) {',
    '    p->cap *= 2;',
    '    p->itens = realloc(p->itens, p->cap * sizeof(int));',
    '  }', // 15
    '  p->itens[p->topo] = x;',
    '  p->topo++;',
    '}',
    'int main(void) {',
    '  Pilha p;', // 20
    '  inicia(&p, 2);',
    '  empilha(&p, 5);',
    '  empilha(&p, 6);',
    '  empilha(&p, 7);',
    '  free(p.itens);', // 25
    '  return 0;',
    '}',
  ].join('\n');
  const P = 0x5ffda0;
  const pilha = (topo: number, cap: number, itens = HEAP): Fields => ({ itens: ptr('int *', itens), topo: num(topo), cap: num(cap) });
  const main = (line: number, topo: number, cap: number, itens?: number): Call => ({ fn: 'main', line, vars: { p: ['Pilha', pilha(topo, cap, itens), P] } });
  const fora = (line: number, topo: number, cap: number, ...items: number[]): Stop => [[main(line, topo, cap)], { heap: ints(HEAP, ...items) }];

  it('com o F10 por cima das funções, os itens mudam junto com o topo', async () => {
    const said = await story(C, [[[main(21, 7, 7, 7)]], fora(22, 0, 2, LIXO, LIXO), fora(23, 1, 2, 5, LIXO), fora(24, 2, 2, 5, 6), fora(25, 3, 4, 5, 6, 7, LIXO), fora(26, 3, 4, 9, 9, 9, 9)]);
    assert.deepEqual(said.slice(1), [
      `p.itens[0] mudou de ${LIXO} para 5. p.topo mudou de 0 para 1.`,
      `p.itens[1] mudou de ${LIXO} para 6. p.topo mudou de 1 para 2.`,
      'p.itens agora tem 4 posições (antes tinha 2). p.topo mudou de 2 para 3. p.cap mudou de 2 para 4.',
      'A memória para onde p.itens apontava foi liberada: p.itens ainda guarda o endereço, mas o que estava lá não vale mais.',
    ]);
  });

  it('e por dentro de empilha', async () => {
    const dentro = (line: number, topo: number, cap: number, ...items: number[]): Stop => [[{ fn: 'empilha', line, vars: { p: ptr('Pilha *', P), x: num(7) } }, main(24, topo, cap)], { heap: ints(HEAP, ...items) }];
    const said = await story(C, [[[main(21, 7, 7, 7)]], fora(22, 0, 2, LIXO, LIXO), fora(24, 2, 2, 5, 6), dentro(12, 2, 2, 5, 6), dentro(13, 2, 2, 5, 6), dentro(14, 2, 4, 5, 6), dentro(16, 2, 4, 5, 6, LIXO, LIXO), dentro(17, 2, 4, 5, 6, 7, LIXO), dentro(18, 3, 4, 5, 6, 7, LIXO)]);
    assert.deepEqual(said.slice(5), ['p.itens agora tem 4 posições (antes tinha 2).', `p.itens[2] mudou de ${LIXO} para 7.`, 'p.topo mudou de 2 para 3.']);
  });

  it('a função que devolve o struct novo já com a memória dentro', async () => {
    const c = `${C.split('\n').slice(0, 5).join('\n')}\nPilha *cria(int cap) {\n  Pilha *nova = malloc(sizeof(Pilha));\n  nova->itens = malloc(cap * sizeof(int));\n  nova->topo = 0;\n  return nova;\n}\nint main(void) {\n  Pilha *p = cria(2);\n  p->itens[0] = 5;\n  return 0;\n}\n`;
    const at = (line: number, p: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { p: ptr('Pilha *', p) } }], { heap: { [HEAP + 0x100]: pilha(0, 7), ...ints(HEAP, ...items) } }];
    const said = await story(c, [at(13, 0), at(14, HEAP + 0x100, LIXO, LIXO), at(15, HEAP + 0x100, 5, LIXO)]);
    assert.equal(said[1], `p.itens[0] mudou de ${LIXO} para 5.`);
  });

  it('os structs guardados por um ponteiro: Contato *contatos', async () => {
    const c = 'typedef struct {\n  int id;\n  int idade;\n} Contato;\ntypedef struct {\n  Contato *contatos;\n  int total;\n} Agenda;\nint main(void) {\n  Agenda a;\n  a.contatos = malloc(2 * sizeof(Contato));\n  a.contatos[0].id = 1;\n  a.contatos[0].idade = 20;\n  return 0;\n}\n';
    const at = (line: number, itens: number, id: number, idade: number): Stop => [
      [{ fn: 'main', line, vars: { a: ['Agenda', { contatos: ptr('Contato *', itens), total: num(0) }, P] } }],
      { structs: { [HEAP]: { type: 'Contato', items: [[id, idade], [LIXO, LIXO]].map(([i, k]) => ({ id: num(i), idade: num(k) })) } }, sizes: { Contato: 8 } },
    ];
    const said = await story(c, [at(11, 7, LIXO, LIXO), at(12, HEAP, LIXO, LIXO), at(13, HEAP, 1, LIXO), at(14, HEAP, 1, 20)]);
    assert.deepEqual(said.slice(1), [`a.contatos[0].id mudou de ${LIXO} para 1.`, `a.contatos[0].idade mudou de ${LIXO} para 20.`]);
  });
});

describe('Matriz e lista de textos pedidas com malloc', () => {
  const CRIA = [
    'int **cria(int l, int c) {', // 1
    '  int **m = malloc(l * sizeof(int *));',
    '  for (int i = 0; i < l; i++) {',
    '    m[i] = malloc(c * sizeof(int));',
    '    for (int j = 0; j < c; j++)', // 5
    '      m[i][j] = 10 * i + j;',
    '  }',
    '  return m;',
    '}',
    'int main(void) {', // 10
    '  int **m = cria(2, 3);',
    '  m[1][2] = 99;',
    '  return 0;',
    '}',
  ].join('\n');
  const ROWS = [HEAP + 0x40, HEAP + 0x80];
  /** A matriz na memória: cada linha, ou o endereço de lixo que ainda está na posição dela. */
  const matrix = (...rows: (number[] | undefined)[]) => Object.assign({}, ...rows.map((row, i) => ({ [HEAP + 8 * i]: ptr('int *', row ? ROWS[i] : 0xbaadf00dbaad), ...(row ? ints(ROWS[i], ...row) : {}) })));
  const main = (line: number, m: number, ...rows: (number[] | undefined)[]): Stop => [[{ fn: 'main', line, vars: { m: ptr('int **', m) } }], { heap: matrix(...rows) }];

  it('com o F10 por cima da função que cria a matriz', async () => {
    const { frames, snapshots } = await walk(CRIA, [main(11, 7), main(12, HEAP, [0, 1, 2], [10, 11, 12]), main(13, HEAP, [0, 1, 2], [10, 11, 99])]);
    assert.deepEqual(snapshots[1].arrays[0]?.rows?.map((r) => r.values.join()), ['0,1,2', '10,11,12']);
    assert.match(frames[1].explanation[0], /^A matriz m foi criada com 2 linhas e 3 colunas\./);
    assert.equal(frames[2].explanation.join(' '), 'm[1][2] mudou de 12 para 99.');
  });

  it('por dentro dela, as linhas aparecem uma a uma', async () => {
    const dentro = (line: number, i: number, j: number, m: number, ...rows: (number[] | undefined)[]): Stop => [[{ fn: 'cria', line, vars: { l: num(2), c: num(3), m: ptr('int **', m), i: num(i), j: num(j) } }, { fn: 'main', line: 11, vars: { m: ptr('int **', 7) } }], { heap: matrix(...rows) }];
    const { snapshots, frames } = await walk(CRIA, [main(11, 7), dentro(2, 7, 7, 7), dentro(3, 7, 7, HEAP, undefined, undefined), dentro(4, 0, 7, HEAP, undefined, undefined), dentro(5, 0, 7, HEAP, [LIXO, LIXO, LIXO], undefined), dentro(6, 0, 0, HEAP, [LIXO, LIXO, LIXO], undefined), dentro(5, 0, 0, HEAP, [0, LIXO, LIXO], undefined)]);
    assert.match(frames[2].explanation[0], /^O array m foi criado com 2 posições\./);
    assert.deepEqual(snapshots[4].arrays[0].rows?.map((r) => r.values.length), [3, 0]);
    assert.match(frames[6].explanation[0], new RegExp(`^m\\[0\\]\\[0\\] mudou de ${LIXO} para 0\\.`));
    assert.deepEqual(snapshots.slice(2).map((s) => s.arrays[0].length), [2, 2, 2, 2, 2]);
  });

  it('a função que recebe a matriz e as medidas', async () => {
    const c = `${CRIA.split('\n').slice(0, 9).join('\n')}\nint soma(int **m, int l, int c) {\n  int s = 0;\n  return s;\n}\nint main(void) {\n  int **m = cria(2, 3);\n  soma(m, 2, 3);\n  return 0;\n}\n`;
    const chamou: Stop = [[{ fn: 'soma', line: 11, vars: { m: ptr('int **', HEAP), l: num(2), c: num(3) } }, main(16, HEAP)[0][0]], { heap: matrix([0, 1, 2], [10, 11, 12]) }];
    const { snapshots } = await walk(c, [main(15, 7), main(16, HEAP, [0, 1, 2], [10, 11, 12]), chamou]);
    assert.deepEqual(snapshots[2].arrays[0]?.rows?.map((r) => r.values.join()), ['0,1,2', '10,11,12']);
  });

  it('com o F5 depois de ela pronta, e dentro da função que a recebe', async () => {
    const c = `${CRIA.split('\n').slice(0, 9).join('\n')}\nint soma(int **m, int l, int c) {\n  int s = 0;\n  return s;\n}\nint main(void) {\n  int **m = cria(2, 3);\n  soma(m, 2, 3);\n  return 0;\n}\n`;
    const rows = [[0, 1, 2], [10, 11, 12]];
    const { snapshots: noMain } = await walk(c, [main(16, HEAP, ...rows)]);
    assert.deepEqual(noMain[0].arrays[0]?.rows?.map((r) => r.values.join()), ['0,1,2', '10,11,12']);
    const { snapshots: noSoma } = await walk(c, [[[{ fn: 'soma', line: 11, vars: { m: ptr('int **', HEAP), l: num(2), c: num(3) } }, main(16, HEAP)[0][0]], { heap: matrix(...rows) }]]);
    assert.deepEqual(noSoma[0].arrays[0]?.rows?.map((r) => r.values.join()), ['0,1,2', '10,11,12']);
  });

  it('a lista de textos: char **nomes', async () => {
    const c = 'int main(void) {\n  char **nomes = malloc(2 * sizeof(char *));\n  nomes[0] = "ana";\n  nomes[1] = "bia";\n  return 0;\n}\n';
    const at = (line: number, nomes: number, ...itens: string[]): Stop => [[{ fn: 'main', line, vars: { nomes: ptr('char **', nomes) } }], { heap: Object.fromEntries(itens.map((t, i) => [HEAP + 8 * i, ['char *', t] as Var])) }];
    const said = await story(c, [at(2, 7), at(3, HEAP, '0xbaadf00dbaad', '0xbaadf00dbaad'), at(4, HEAP, '0x407000 "ana"', '0xbaadf00dbaad'), at(5, HEAP, '0x407000 "ana"', '0x407010 "bia"')]);
    assert.equal(said[0], 'O array nomes foi criado com 2 posições.');
    assert.match(said[1], /^nomes\[0\] mudou de .* para "ana"\.$/);
    assert.match(said[2], /^nomes\[1\] mudou de .* para "bia"\.$/);
  });

  it('Aluno **raiz e No **lista continuam sendo o endereço de um ponteiro', async () => {
    const c = 'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\nvoid insere(No **lista, int n) {\n  No *novo = malloc(sizeof(No));\n  novo->valor = n;\n}\nint main(void) {\n  No *lista = NULL;\n  insere(&lista, 2);\n  return 0;\n}\n';
    const { snapshots } = await walk(c, [[[{ fn: 'insere', line: 6, vars: { lista: ptr('No **', 0x5ffe50), n: num(2), novo: ptr('No *', 7) } }, { fn: 'main', line: 11, vars: { lista: ['No *', '0x0', 0x5ffe50] } }]]]);
    assert.deepEqual(snapshots[0].arrays, []);
    assert.equal(snapshots[0].scalars?.find((s) => s.name === 'lista')?.value, '&lista (main)');
  });
});

describe('O endereço liberado que o malloc deu a outra variável', () => {
  const at = (line: number, v: number, w: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { v: ptr('int *', v), w: ptr('int *', w) } }], { heap: ints(HEAP, ...items) }];

  it('o ponteiro antigo não volta a valer, nem entra na frase do outro free', async () => {
    const c = 'int main(void) {\n  int *v = calloc(2, sizeof(int));\n  free(v);\n  int *w = calloc(2, sizeof(int));\n  w[0] = 5;\n  free(w);\n  v = calloc(1 + 1, sizeof(int));\n  return 0;\n}\n';
    const { frames, snapshots } = await walk(c, [at(3, HEAP, 7, 1, 2), at(4, HEAP, 7, 9, 9), at(5, HEAP, HEAP, 0, 0), at(6, HEAP, HEAP, 5, 0), at(7, HEAP, HEAP, 9, 9), at(8, HEAP, HEAP, 0, 0)]);
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), [
      'A memória para onde v apontava foi liberada: v ainda guarda o endereço, mas o que estava lá não vale mais.',
      'O array w foi criado com 2 posições.',
      'w[0] mudou de 0 para 5.',
      'A memória para onde w apontava foi liberada: w ainda guarda o endereço, mas o que estava lá não vale mais.',
      'O array v foi criado com 2 posições.',
    ]);
    assert.deepEqual(snapshots.map((s) => s.arrays.map((a) => a.name).join()), ['v', '', 'w', 'w', '', 'v']);
  });

  it('nem o campo de um struct', async () => {
    const c = 'typedef struct {\n  int *itens;\n  int topo;\n} Pilha;\nint main(void) {\n  Pilha p;\n  p.itens = calloc(2, sizeof(int));\n  free(p.itens);\n  int *w = calloc(2, sizeof(int));\n  free(w);\n  p.itens = calloc(2, sizeof(int));\n  return 0;\n}\n';
    const passo = (line: number, itens: number, w: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { p: ['Pilha', { itens: ptr('int *', itens), topo: num(0) }, 0x5ffda0], w: ptr('int *', w) } }], { heap: ints(HEAP, ...items) }];
    const said = await story(c, [passo(7, 7, 7), passo(8, HEAP, 7, 1, 2), passo(9, HEAP, 7, 9, 9), passo(10, HEAP, HEAP, 0, 0), passo(11, HEAP, HEAP, 9, 9), passo(12, HEAP, HEAP, 0, 0)]);
    assert.deepEqual(said.slice(1, 4), [
      'A memória para onde p.itens apontava foi liberada: p.itens ainda guarda o endereço, mas o que estava lá não vale mais.',
      'O array w foi criado com 2 posições.',
      'A memória para onde w apontava foi liberada: w ainda guarda o endereço, mas o que estava lá não vale mais.',
    ]);
    assert.equal(said[4], 'O array p.itens foi criado com 2 posições.');
  });
});

describe('O que já tinha sido liberado quando o F5 parou', () => {
  const at = (line: number, v: number, w: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { v: ptr('int *', v), w: ptr('int *', w) } }], { heap: ints(HEAP, ...items) }];

  it('o ponteiro mostra só o endereço, e não volta a valer quando o malloc dá o mesmo lugar a outro', async () => {
    const c = 'int main(void) {\n  int *v = calloc(2, sizeof(int));\n  free(v);\n  int *w = calloc(2, sizeof(int));\n  w[0] = 5;\n  free(w);\n  v = calloc(1 + 1, sizeof(int));\n  return 0;\n}\n';
    const { frames, snapshots } = await walk(c, [at(4, HEAP, 7, 9, 9), at(5, HEAP, HEAP, 0, 0), at(6, HEAP, HEAP, 5, 0), at(7, HEAP, HEAP, 9, 9), at(8, HEAP, HEAP, 0, 0)]);
    assert.deepEqual(snapshots[0].scalars, [{ name: 'v', value: hex(HEAP) }]);
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), [
      'O array w foi criado com 2 posições.',
      'w[0] mudou de 0 para 5.',
      'A memória para onde w apontava foi liberada: w ainda guarda o endereço, mas o que estava lá não vale mais.',
      'O array v foi criado com 2 posições.',
    ]);
  });

  it('num campo de struct', async () => {
    const c = 'typedef struct {\n  int *itens;\n  int topo;\n} Pilha;\nvoid libera(Pilha *p) {\n  free(p->itens);\n}\nint main(void) {\n  Pilha p;\n  p.itens = calloc(2, sizeof(int));\n  libera(&p);\n  int *w = calloc(2, sizeof(int));\n  w[0] = 5;\n  return 0;\n}\n';
    const passo = (line: number, w: number, ...items: number[]): Stop => [[{ fn: 'main', line, vars: { p: ['Pilha', { itens: ptr('int *', HEAP), topo: num(0) }, 0x5ffda0], w: ptr('int *', w) } }], { heap: ints(HEAP, ...items) }];
    const said = await story(c, [passo(12, 7, 9, 9), passo(13, HEAP, 0, 0), passo(14, HEAP, 5, 0)]);
    assert.deepEqual(said, ['O array w foi criado com 2 posições.', 'w[0] mudou de 0 para 5.']);
  });

  it('só o que foi liberado com certeza', () => {
    const c = (corpo: string) => `void tira(No **l) {\n  if (*l) free(*l);\n}\nvoid solta(int **m, int n) {\n  for (int i = 0; i < n; i++) free(m[i]);\n  free(m);\n}\nvoid talvez(int *v) {\n  if (v == NULL) return;\n  free(v);\n}\nint main(void) {\n${corpo}\n  return 0;\n}\n`;
    const at = (corpo: string) => [...(doneBefore(c(corpo), 13 + corpo.split('\n').length).freed ?? [])].sort();
    assert.deepEqual(at('  free(v);\n  delete p;\n  delete[] w;'), ['p', 'v', 'w']);
    assert.deepEqual(at('  solta(m, 2);'), ['m']);
    assert.deepEqual(at('  free(p->itens);\n  free(q.itens);'), ['p->itens', 'q.itens']);
    assert.deepEqual(at('  free(v);\n  v = malloc(4);'), []);
    assert.deepEqual(at('  free(p->itens);\n  p = outro;'), []);
    assert.deepEqual(at('  if (x) free(v);'), []);
    assert.deepEqual(at('  if (x) free(v);\n  else free(v);'), ['v']);
    assert.deepEqual(at('  while (x) free(v);'), []);
    assert.deepEqual(at('  tira(&l);\n  talvez(v);'), []);
    assert.deepEqual(at('  free(v);\n  muda(&v);'), []);
  });
});

describe('O que o debugger mostra no lugar de um texto ou de um array que já foi liberado', () => {
  it('a posição de char **nomes liberada mostra o endereço, e não o texto', async () => {
    const c = 'int main(void) {\n  char **nomes = malloc(2 * sizeof(char *));\n  nomes[0] = malloc(4);\n  strcpy(nomes[0], "bia");\n  free(nomes[0]);\n  nomes[1] = "x";\n  return 0;\n}\n';
    const at = (line: number, ...itens: string[]): Stop => [[{ fn: 'main', line, vars: { nomes: ptr('char **', itens.length ? HEAP : 7) } }], { heap: Object.fromEntries(itens.map((t, i) => [HEAP + 8 * i, ['char *', t] as Var])) }];
    const nada = '0xbaadf00dbaadf00d <error: Cannot access memory at address 0xbaadf00dbaadf00d>';
    const { frames, snapshots } = await walk(c, [at(2), at(3, nada, nada), at(4, '0xb63e00 "\\r\\rP\\001", \'\\360\' <repeats 16 times>, "x"', nada), at(5, '0xb63e00 "bia"', nada), at(6, '0xb63e00 "\\022"', nada), at(7, '0xb63e00 "\\022"', '0x407000 "x"')]);
    assert.deepEqual(snapshots[1].arrays[0].values, ['0xbaadf00dbaadf00d', '0xbaadf00dbaadf00d']);
    assert.equal(frames[4].explanation.join(' '), 'A memória para onde nomes[0] apontava foi liberada: nomes[0] ainda guarda o endereço, mas o que estava lá não vale mais.');
    assert.equal(frames[5].explanation.join(' '), 'nomes[1] mudou de 0xbaadf00dbaadf00d para "x".');
  });

  it('as linhas da matriz, liberadas uma a uma e depois todas', async () => {
    const c = 'int main(void) {\n  int **m = cria(2, 2);\n  free(m[0]);\n  free(m[1]);\n  free(m);\n  return 0;\n}\nint **cria(int l, int c) {\n  int **m = malloc(l * sizeof(int *));\n  for (int i = 0; i < l; i++) m[i] = malloc(c * sizeof(int));\n  return m;\n}\n';
    const at = (line: number, m: number, a: number[], b: number[]): Stop => [[{ fn: 'main', line, vars: { m: ptr('int **', m) } }], { heap: { [HEAP]: ptr('int *', HEAP + 0x40), [HEAP + 8]: ptr('int *', HEAP + 0x80), ...ints(HEAP + 0x40, ...a), ...ints(HEAP + 0x80, ...b) } }];
    const said = await story(c, [at(2, 7, [], []), at(3, HEAP, [1, 2], [3, 4]), at(4, HEAP, [9, 9], [3, 4]), at(5, HEAP, [9, 9], [9, 9]), at(6, HEAP, [9, 9], [9, 9])]);
    assert.deepEqual(said.slice(1), ['m[0]', 'm[1]', 'm'].map((nome) => `A memória para onde ${nome} apontava foi liberada: ${nome} ainda guarda o endereço, mas o que estava lá não vale mais.`));
  });

  it('num laço de uma linha só', async () => {
    const c = 'int main(void) {\n  int **m = malloc(2 * sizeof(int *));\n  for (int i = 0; i < 2; i++) m[i] = malloc(2 * sizeof(int));\n  for (int i = 0; i < 2; i++) free(m[i]);\n  free(m);\n  return 0;\n}\n';
    const at = (line: number, m: number, a: number[], b: number[]): Stop => [[{ fn: 'main', line, vars: { m: ptr('int **', m) } }], { heap: { [HEAP]: ptr('int *', a.length ? HEAP + 0x40 : 0xbaadf00dbaad), [HEAP + 8]: ptr('int *', b.length ? HEAP + 0x80 : 0xbaadf00dbaad), ...ints(HEAP + 0x40, ...a), ...ints(HEAP + 0x80, ...b) } }];
    const said = await story(c, [at(2, 7, [], []), at(3, HEAP, [], []), at(4, HEAP, [1, 2], [3, 4]), at(5, HEAP, [9, 9], [9, 9])]);
    assert.match(said[2], /^A memória para onde m\[0\] e m\[1\] apontavam foi liberada/);
  });
});

describe('O que a função já devolveu quando o F5 para no meio dela', () => {
  const C = 'void libera(int **m, int l) {\n  for (int i = 0; i < l; i++) free(m[i]);\n  free(m);\n}\nint main(void) {\n  int *v = malloc(3 * sizeof(int));\n  int **m = malloc(2 * sizeof(int *));\n  int *w = new int[5];\n  int x = 1;\n  libera(m, 2);\n  free(v);\n  delete[] w;\n  x = 2;\n  v = malloc(4 * sizeof(int));\n  if (x) free(v);\n  return x;\n}\n';
  const at = (line: number) => doneBefore(C, line).asked.map((a) => `${a.target}=${a.count}${a.maybe ? '~' : ''}`).sort();
  it('não conta mais o que já foi liberado', () => {
    assert.deepEqual(at(9), ['m=2', 'v=3', 'w=5']);
    assert.deepEqual(at(11), ['v=3', 'w=5']);
    assert.deepEqual(at(13), []);
    assert.deepEqual(at(15), ['v=4']);
    assert.deepEqual(at(16), ['v=4~']);
  });
});

describe('O que uma linha pede de memória para guardar dentro de outra', () => {
  const by = (code: string, source = '') => allocatedBy(code, source).map((a: Allocation) => `${a.target}=${a.count ?? '?'}${a.maybe ? '~' : ''}`).sort();

  it('cada linha da matriz, num laço que passa por todas', () => {
    assert.deepEqual(by('for (int i = 0; i < l; i++) m[i] = malloc(c * sizeof(int));'), ['m[*]=c']);
    assert.deepEqual(by('for (i = 0; i < 3; ++i) { m[i] = calloc(4, sizeof(int)); }'), ['m[*]=4']);
    assert.deepEqual(by('int **m = malloc(l * sizeof(int *)); for (int i = 0; i < l; i++) m[i] = malloc(c * sizeof(int));'), ['m=l', 'm[*]=c']);
  });
  it('e quando não dá para saber de todas', () => {
    assert.deepEqual(by('for (int i = 0; i < l; i++) m[i] = malloc((i + 1) * sizeof(int));'), []);
    assert.deepEqual(by('for (int i = 1; i < l; i++) m[i] = malloc(c * sizeof(int));'), []);
    assert.deepEqual(by('for (int i = 0; i < l; i += 2) m[i] = malloc(c * sizeof(int));'), []);
    assert.deepEqual(by('int **m = malloc(l * sizeof(int *)); for (int i = 0; i < l - 1; i++) m[i] = malloc(c * sizeof(int));'), ['m=l']);
    assert.deepEqual(by('for (int i = 0; i < l; i++) if (i % 2) m[i] = malloc(c * sizeof(int));').filter((a) => !a.endsWith('~')), []);
    assert.deepEqual(by('for (int i = 0; i < l; i++) m[i] = malloc(c * sizeof(int)); m[0] = NULL;'), []);
  });
  it('o que a função devolve leva junto a memória que ela guardou lá dentro', () => {
    const cria = 'int **cria(int l, int c) {\n  int **m = malloc(l * sizeof(int *));\n  for (int i = 0; i < l; i++) m[i] = malloc(c * sizeof(int));\n  return m;\n}\nPilha *nova(int cap) {\n  Pilha *p = malloc(sizeof(Pilha));\n  if (p == NULL) return NULL;\n  p->itens = malloc(cap * sizeof(int));\n  p->cap = cap;\n  return p;\n}\nvoid aloca(int **m, int l, int c) {\n  for (int i = 0; i < l; i++) m[i] = malloc(c * sizeof(int));\n}\n';
    assert.deepEqual(by('int **grade = cria(2, k + 1);', cria), ['grade=2', 'grade[*]=(k + 1)']);
    assert.deepEqual(by('Pilha *q = nova(10);', cria), ['q->itens=10', 'q=?']);
    assert.deepEqual(by('t->grade = cria(n, n);', cria), ['t->grade=n', 't->grade[*]=n']);
    assert.deepEqual(by('aloca(m, 3, 4);', cria), ['m[*]=4']);
  });
});
