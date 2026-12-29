import * as assert from 'node:assert/strict';
import { seen } from './debuggerFalso';
import { hex, last, story, walk, type Call, type Memory, type Var } from './gdbMemoria';
import { openPanel, texts } from './panel';

/*
 * Ponteiro do C e do C++: p aponta para x, e *p é x. O gdb manda só o endereço ("0x5ffe28") e um filho "*p"; o nome da
 * variável que mora ali sai de perguntas ("&x"). Os formatos são do cppdbg real com o gdb do w64devkit.
 */

const TROCA = `#include <stdio.h>
void troca(int *a, int *b) {
  int t = *a;
  *a = *b;
  *b = t;
}
int main(void) {
  int x = 3, y = 5;
  int *p;
  int **pp;
  p = &x;
  *p = 10;
  p = &y;
  (*p)++;
  pp = &p;
  **pp = 7;
  y = 8;
  troca(&x, &y);
  printf("%d %d\\n", x, y);
  return 0;
}
`;
const X = 0x5ffe5c;
const Y = 0x5ffe58;
const P = 0x5ffe50;
const PP = 0x5ffe48;

describe('Ponteiro do C: p aponta para x, e *p é x', () => {
  const main = (line: number, x: string, y: string, p = 0x9c7500, pp = 0x7ff76c0cd040): [Call[]] => [
    [{ fn: 'main', line, vars: { x: ['int', x, X], y: ['int', y, Y], p: ['int *', hex(p), P], pp: ['int **', hex(pp), PP] } }],
  ];
  const troca = (line: number, x: string, y: string, t: string): [Call[]] => [
    [
      { fn: 'troca', line, vars: { a: ['int *', hex(X), 0x5ffe10], b: ['int *', hex(Y), 0x5ffe18], t: ['int', t, 0x5ffdfc] } },
      { fn: 'main', line: 18, vars: { x: ['int', x, X], y: ['int', y, Y], p: ['int *', hex(Y), P], pp: ['int **', hex(P), PP] } },
    ],
  ];

  it('a função que troca dois valores diz para onde cada ponteiro aponta e o que mudou lá', async () => {
    const lines = await story(TROCA, [main(18, '3', '5', Y, P), troca(3, '3', '5', '-7'), troca(4, '3', '5', '3'), troca(5, '5', '5', '3'), troca(6, '5', '3', '3'), main(19, '5', '3', Y, P)]);
    assert.equal(lines[0], 'O programa entrou na função troca, com a = &x, b = &y. Quem chamou fica esperando ela terminar.');
    assert.equal(lines[1], 't foi criada valendo 3.');
    assert.equal(lines[2], '*a mudou de 3 para 5.');
    assert.equal(lines[3], '*b mudou de 5 para 3.');
    assert.match(lines[4], /^troca terminou\./);
  });

  it('o painel mostra o ponteiro e o que está no lugar para onde ele aponta', async () => {
    const f = await last(TROCA, [troca(5, '5', '5', '3')]);
    assert.deepEqual(seen(f.snapshot), { t: 3, a: '&x', '*a': '5', b: '&y', '*b': '5' });
    assert.deepEqual(f.snapshot.scalars?.map((v) => v.name), ['a', '*a', 'b', '*b']);
    assert.equal(f.kinds.a, 'address');
    assert.equal(f.kinds['*a'], 'integer');
  });

  it('na mesma função, a mudança é contada uma vez, na variável, com o porquê', async () => {
    const lines = await story(TROCA, [main(11, '3', '5'), main(12, '3', '5', X), main(13, '10', '5', X), main(14, '10', '5', Y), main(15, '10', '6', Y), main(16, '10', '6', Y, P), main(17, '10', '7', Y, P), main(18, '10', '8', Y, P)]);
    assert.equal(lines[0], 'p foi criada valendo &x.');
    assert.equal(lines[1], 'x mudou de 3 para 10, porque *p é x.');
    assert.equal(lines[2], 'p mudou de &x para &y.');
    assert.equal(lines[3], 'y avançou de 5 para 6, porque *p é y.');
    assert.equal(lines[4], 'pp foi criada valendo &p.');
    assert.equal(lines[5], 'y avançou de 6 para 7, porque **pp é y.');
    assert.equal(lines[6], 'y avançou de 7 para 8.', 'y = 8 não passou pelo ponteiro');
  });

  it('variável de quem chamou com o mesmo nome da daqui leva a função junto', async () => {
    const source = 'void dobra(int *x) {\n  *x = *x * 2;\n}\nint main(void) {\n  int x = 4;\n  dobra(&x);\n  return 0;\n}\n';
    const at = (line: number, x: string): [Call[]] => [[{ fn: 'dobra', line, vars: { x: ['int *', hex(X), 0x5ffe10] } }, { fn: 'main', line: 6, vars: { x: ['int', x, X] } }]];
    const lines = await story(source, [[[{ fn: 'main', line: 6, vars: { x: ['int', '4', X] } }]], at(2, '4'), at(3, '8')]);
    assert.match(lines[0], /^O programa entrou na função dobra, com x = &x \(main\)\./);
    assert.equal(lines[1], '*x mudou de 4 para 8.');
  });

  it('a condição troca *a pelo valor, e não pelo endereço', async () => {
    const source = 'void ordena(int *a, int *b) {\n  if (*a > *b && a != b) {\n    *a = 0;\n  }\n}\nint main(void) {\n  int x = 9, y = 2;\n  ordena(&x, &y);\n  return 0;\n}\n';
    const f = await last(source, [[[{ fn: 'ordena', line: 2, vars: { a: ['int *', hex(X), 0x5ffe10], b: ['int *', hex(Y), 0x5ffe18] } }, { fn: 'main', line: 8, vars: { x: ['int', '9', X], y: ['int', '2', Y] } }]]]);
    assert.deepEqual(f.snapshot.condition?.parts.map((p) => p.values), ['9 > 2', '&x != &y']);
  });

  it('a pergunta sobre o endereço se repete só para o que já respondeu', async () => {
    const heap = { heap: { 0x791340: ['int', '5'] as Var } };
    const at = (line: number): [Call[], Memory] => [[{ fn: 'main', line, vars: { x: ['int', '3', X], y: ['int', '5', Y], um: ['int *', '0x791340', P] } }], heap];
    const source = 'int main(void) {\n  int x = 3, y = 5;\n  int *um = malloc(sizeof(int));\n  *um = 5;\n  x++;\n  x++;\n  return 0;\n}\n';
    const { asked, frames } = await walk(source, [at(4), at(5), at(6)]);
    assert.deepEqual(asked, [['evaluate &x', 'evaluate &y'], [], []]);
    assert.deepEqual(seen(frames[2].snapshot).um, '0x791340');
    const swap = await walk(TROCA, [main(18, '3', '5', Y, P), troca(3, '3', '5', '-7'), troca(4, '3', '5', '3')]);
    assert.deepEqual(swap.asked[2], ['evaluate &x', 'evaluate &y'], 'uma pergunta por ponteiro, a que deu certo antes');
  });
});

describe('Ponteiro do C que anda num array', () => {
  const V = 0x5ffe34;
  const SOURCE = `int main(void) {
  int v[3] = {4, 5, 6};
  int achados = 0;
  int *p = v;
  p++;
  *p = 50;
  int *fim = v + 3;
  for (p = v; p < fim; p++)
    if (*p > 4) achados++;
  return 0;
}
`;
  const at = (line: number, v: string, p = 0x1, fim = 0x1): [Call[]] => [[{ fn: 'main', line, vars: { v: ['int [3]', v, V], achados: ['int', '0', 0x5ffe30], p: ['int *', hex(p), P], fim: ['int *', hex(fim), PP] } }]];

  it('o endereço vira a posição, e a mudança pelo ponteiro é a da posição', async () => {
    const lines = await story(SOURCE, [at(4, '4,5,6'), at(5, '4,5,6', V), at(6, '4,5,6', V + 4), at(7, '4,50,6', V + 4), at(8, '4,50,6', V + 4, V + 12)]);
    assert.equal(lines[0], 'p foi criada valendo &v[0].');
    assert.equal(lines[1], 'p mudou de &v[0] para &v[1].');
    assert.equal(lines[2], 'v[1] mudou de 5 para 50, porque *p é v[1].');
    assert.match(lines[3], /^fim foi criada valendo &v\[3\]\./);
  });

  it('logo depois do fim do array não há valor para mostrar', async () => {
    const f = await last(SOURCE, [at(8, '4,50,6', V + 4, V + 12)]);
    assert.deepEqual(seen(f.snapshot), { v: ['4', '50', '6'], achados: 0, p: '&v[1]', '*p': '50', fim: '&v[3]' });
  });

  it('a seta do ponteiro fica na posição dele', async () => {
    const f = await last(SOURCE, [at(8, '4,50,6', V + 4, V + 12)]);
    assert.deepEqual(f.arrows.v, [{ name: 'p', index: 1 }]);
  });

  it('no painel, o ponteiro tem o tipo "endereço", explicado num clique, e a cor da seta dele', async () => {
    const { frames } = await walk(SOURCE, [at(6, '4,5,6', V + 4), at(7, '4,50,6', V + 4)]);
    const { doc, stop, errors } = openPanel();
    for (const f of frames) stop(f.snapshot);
    const chip = [...doc.querySelectorAll<HTMLElement>('#vars .var')].find((li) => li.querySelector('.var-name')?.textContent === 'p');
    assert.equal(chip?.querySelector('.var-value')?.textContent, '&v[1]');
    assert.equal(chip?.querySelector('.term')?.textContent, 'endereço');
    assert.ok(chip?.classList.contains('is-pointer'));
    const arrow = [...doc.querySelectorAll<HTMLElement>('.pointer')].find((a) => a.textContent?.includes('p'));
    assert.equal(chip?.style.getPropertyValue('--ptr'), arrow?.style.getPropertyValue('--ptr'));
    assert.deepEqual(texts(doc, '#explanation li'), ['v[1] mudou de 5 para 50, porque *p é v[1].']);
    chip?.querySelector<HTMLElement>('.term')?.click();
    assert.match(doc.getElementById('term')?.textContent ?? '', /^endereço: /);
    assert.deepEqual(errors, []);
  });

  it('matriz: linha e coluna', async () => {
    const source = 'int main(void) {\n  int m[2][3] = {{1, 2, 3}, {4, 5, 6}};\n  int *p = &m[1][2];\n  *p = 9;\n  return 0;\n}\n';
    const f = await last(source, [[[{ fn: 'main', line: 4, vars: { m: ['int [2][3]', '1,2,3,4,5,6', V], p: ['int *', hex(V + 20), P] } }]]]);
    assert.equal(seen(f.snapshot).p, '&m[1][2]');
  });

  it('a função de troca chamada pela de ordenar: a posição é a do array que a outra recebeu', async () => {
    const source = `void troca(int *a, int *b) {
  int t = *a;
  *a = *b;
  *b = t;
}
void ordena(int *v, int n) {
  for (int j = 0; j < n - 1; j++)
    if (v[j] > v[j + 1])
      troca(&v[j], &v[j + 1]);
}
int main(void) {
  int dados[5] = {4, 9, 1, 7, 3};
  ordena(dados, 5);
  return 0;
}
`;
    const D = 0x5ffe20;
    const f = await last(source, [
      [
        [
          { fn: 'troca', line: 2, vars: { a: ['int *', hex(D + 4), 0x5ffd90], b: ['int *', hex(D + 8), 0x5ffd98], t: ['int', '0', 0x5ffd7c] } },
          { fn: 'ordena', line: 9, vars: { v: ['int *', hex(D), 0x5ffdd0], n: ['int', '5', 0x5ffdd8], j: ['int', '1', 0x5ffdbc] } },
          { fn: 'main', line: 13, vars: { dados: ['int [5]', '4,9,1,7,3', D] } },
        ],
      ],
    ]);
    assert.deepEqual(seen(f.snapshot), { a: '&v[1]', '*a': '9', b: '&v[2]', '*b': '1' });
  });
});

describe('Ponteiro do C para o resto', () => {
  const LISTA = `typedef struct No {
  int valor;
  struct No *prox;
} No;
void inserir(No **lista, int num) {
  No *novo = malloc(sizeof(No));
  novo->valor = num;
  novo->prox = *lista;
  *lista = novo;
}
int main(void) {
  No *inicio = NULL;
  inserir(&inicio, 10);
  return 0;
}
`;
  const N = 0x791340;
  const no = (valor: string): Memory => ({ heap: { [N]: { valor: ['int', valor], prox: ['No *', '0x0'] } } });
  const inserir = (line: number, inicio: string, novo: string, valor = '10'): [Call[], Memory] => [
    [
      { fn: 'inserir', line, vars: { lista: ['No **', hex(P), 0x5ffe10], num: ['int', '10', 0x5ffe18], novo: ['No *', novo, 0x5ffde8] } },
      { fn: 'main', line: 13, vars: { inicio: ['No *', inicio, P] } },
    ],
    no(valor),
  ];

  it('ponteiro para ponteiro: *lista é a lista de quem chamou', async () => {
    const lines = await story(LISTA, [
      [[{ fn: 'main', line: 13, vars: { inicio: ['No *', '0x0', P] } }]],
      inserir(6, '0x0', '0x1'),
      inserir(7, '0x0', hex(N), '-7'),
      inserir(8, '0x0', hex(N)),
      inserir(9, '0x0', hex(N)),
      inserir(10, hex(N), hex(N)),
    ]);
    assert.match(lines[0], /^O programa entrou na função inserir, com lista = &inicio, num = 10\./);
    assert.equal(lines[4], '*lista aponta para o mesmo objeto que novo: não é uma cópia. Mudar o objeto por um muda para o outro.');
    const f = await last(LISTA, [inserir(9, '0x0', hex(N))]);
    assert.equal(seen(f.snapshot)['*lista'], null);
    assert.equal(seen(f.snapshot).lista, '&inicio');
  });

  it('quem recebe o endereço e passa adiante não vira array, e nas chamadas de baixo o endereço não aparece', async () => {
    const source =
      'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\nvoid zera(int *x) {\n  *x = 0;\n}\nvoid soma(int *v, int n, int *total, char *nome, No *l) {\n  zera(total);\n  *total = v[0] + n;\n}\nint main(void) {\n  int v[2] = {1, 2};\n  int t = 7;\n  soma(v, 2, &t, "ana", NULL);\n  return 0;\n}\n';
    const V = 0x5ffd00;
    const main: Call = { fn: 'main', line: 15, vars: { v: ['int [2]', '1,2', V], t: ['int', '7', X] } };
    const soma: Call = { fn: 'soma', line: 9, vars: { v: ['int *', hex(V)], n: ['int', '2'], total: ['int *', hex(X)], nome: ['char *', '0x7ff0 "ana"'], l: ['No *', '0x0'] } };
    const f = await last(source, [[[main]], [[soma, main]], [[{ fn: 'zera', line: 6, vars: { x: ['int *', hex(X)] } }, soma, main]]]);
    assert.match(f.explanation[0], /^O programa entrou na função zera, com x = &t\./);
    assert.deepEqual(f.snapshot.calls?.[1].vars, [
      { name: 'n', value: '2' },
      { name: 'nome', value: '"ana"' },
      { name: 'l', value: 'NULL' },
    ]);
  });

  it('memória do malloc: o endereço, o valor dentro dela, e nada depois do free', async () => {
    const source = 'int main(void) {\n  int *um = malloc(sizeof(int));\n  *um = 5;\n  *um += 1;\n  free(um);\n  um = NULL;\n  return 0;\n}\n';
    const at = (line: number, um: string, value?: string): [Call[], Memory] => [[{ fn: 'main', line, vars: { um: ['int *', um, P] } }], value === undefined ? {} : { heap: { [N]: ['int', value] } }];
    const lines = await story(source, [at(2, '0x1'), at(3, hex(N), '-7'), at(4, hex(N), '5'), at(5, hex(N), '6'), at(6, hex(N), '11735120'), at(7, '0x0')]);
    assert.deepEqual(lines, ['um foi criada valendo 0x791340.', '*um mudou de -7 para 5.', '*um mudou de 5 para 6.', 'A memória para onde um apontava foi liberada: um ainda guarda o endereço, mas o que estava lá não vale mais.', 'um mudou de 0x791340 para NULL.']);
  });

  it('o que a função ainda vai preencher não aparece com o lixo da memória', async () => {
    const source = 'void soma(int *v, int n, int *total) {\n  int i;\n  *total = 0;\n  for (i = 0; i < n; i++)\n    *total += v[i];\n}\nint main(void) {\n  int v[3] = {4, 5, 6};\n  int s;\n  soma(v, 3, &s);\n  return 0;\n}\n';
    const at = (line: number, s: string): [Call[]] => [
      [
        { fn: 'soma', line, vars: { v: ['int *', '0x5ffe34', 0x5ffe10], n: ['int', '3', 0x5ffe18], total: ['int *', hex(X), 0x5ffe20], i: ['int', '0', 0x5ffdfc] } },
        { fn: 'main', line: 10, vars: { v: ['int [3]', '4,5,6', 0x5ffe34], s: ['int', s, X] } },
      ],
    ];
    const { frames } = await walk(source, [at(3, '32767'), at(4, '0'), at(5, '0'), at(4, '4')]);
    assert.deepEqual(seen(frames[0].snapshot), { v: ['4', '5', '6'], n: 3, total: '&s' });
    assert.deepEqual(seen(frames[1].snapshot), { v: ['4', '5', '6'], n: 3, total: '&s', '*total': '0' });
    assert.equal(frames[3].explanation[0], '*total mudou de 0 para 4.');
  });

  it('o segundo valor que a função devolve por ponteiro só aparece depois da linha que o escreve', async () => {
    const source = 'void conta(int n, int *soma, float *media) {\n  *soma = 0;\n  *soma += n;\n  *media = *soma / 2.0;\n}\nint main(void) {\n  int soma;\n  float media;\n  conta(9, &soma, &media);\n  return 0;\n}\n';
    const at = (line: number, soma: string, media: string): [Call[]] => [
      [
        { fn: 'conta', line, vars: { n: ['int', '9'], soma: ['int *', hex(X)], media: ['float *', hex(Y)] } },
        { fn: 'main', line: 9, vars: { soma: ['int', soma, X], media: ['float', media, Y] } },
      ],
    ];
    const main: [Call[]] = [[{ fn: 'main', line: 9, vars: { soma: ['int', '16', X], media: ['float', '4.5e-41', Y] } }]];
    assert.deepEqual(await story(source, [main, at(2, '16', '4.5e-41'), at(3, '0', '4.5e-41'), at(4, '9', '4.5e-41'), at(5, '9', '4.5')]), [
      'O programa entrou na função conta, com n = 9, soma = &soma (main), media = &media (main). Quem chamou fica esperando ela terminar.',
      '*soma recebeu 0.',
      '*soma mudou de 0 para 9.',
      '*media recebeu 4.5.',
    ]);
  });

  it('variável global: o gdb já diz o nome', async () => {
    const source = 'int total = 0;\nint main(void) {\n  int *q = &total;\n  *q = 7;\n  return 0;\n}\n';
    const at = (line: number, total: string): [Call[], Memory] => [[{ fn: 'main', line, vars: { q: ['int *', hex(0x7ff6297b7030), P] } }], { globals: { total: ['int', total, 0x7ff6297b7030] } }];
    const lines = await story(source, [at(4, '0'), at(5, '7')]);
    assert.deepEqual(lines, ['total mudou de 0 para 7, porque *q é total.']);
  });

  it('char * é texto, a letra de uma variável, ou NULL', async () => {
    const source = 'void maiuscula(char *c) {\n  *c = 65;\n}\nint main(void) {\n  char letra = 97;\n  char *nome = "Ana";\n  char *nada = NULL;\n  maiuscula(&letra);\n  return 0;\n}\n';
    const main: Call = { fn: 'main', line: 8, vars: { letra: ['char', "97 'a'", X], nome: ['char *', '0x7ff611bed000 "Ana"', P], nada: ['char *', '0x0', PP] } };
    assert.deepEqual(seen((await last(source, [[[main]]])).snapshot), { letra: "'a'", nome: '"Ana"', nada: null });
    const f = await last(source, [[[{ fn: 'maiuscula', line: 2, vars: { c: ['char *', `${hex(X)} "a\\t"`, 0x5ffe10] } }, main]]]);
    assert.deepEqual(seen(f.snapshot), { c: '&letra', '*c': "'a'" });
  });

  it('função, arquivo e void *', async () => {
    const source = 'int dobro(int x) {\n  return 2 * x;\n}\nint main(void) {\n  int x = 3;\n  int (*op)(int) = dobro;\n  FILE *f = fopen("a.txt", "w");\n  void *v = &x;\n  return op(x);\n}\n';
    const vars: Record<string, Var> = { x: ['int', '3', X], op: ['int (*)(int)', '0x7ff6297b1654 <dobro>', P], f: ['FILE *', '0x7ffc2b6a1a30', PP], v: ['void *', hex(X), 0x5ffe40] };
    const f = await last(source, [[[{ fn: 'main', line: 9, vars }]]]);
    assert.deepEqual(seen(f.snapshot), { x: 3, op: 'dobro', f: 'FILE {…}', v: '&x' });
    assert.equal(f.kinds.op, 'function');
  });

  it('a função que recebe o array e duas posições mostra o array inteiro', async () => {
    const source = 'void troca(int v[], int i, int j) {\n  int t = v[i];\n  v[i] = v[j];\n  v[j] = t;\n}\nint main(void) {\n  int dados[4] = {4, 9, 1, 7};\n  troca(dados, 1, 2);\n  return 0;\n}\n';
    const D = 0x5ffe20;
    const f = await last(source, [
      [
        [
          { fn: 'troca', line: 3, vars: { v: ['int *', hex(D), 0x5ffe10], i: ['int', '1', 0x5ffe18], j: ['int', '2', 0x5ffe1c], t: ['int', '9', 0x5ffdfc] } },
          { fn: 'main', line: 8, vars: { dados: ['int [4]', '4,9,1,7', D] } },
        ],
      ],
    ]);
    assert.deepEqual(seen(f.snapshot), { v: ['4', '9', '1', '7'], i: 1, j: 2, t: 9 });
  });

  it('na recursão do quick sort, cada chamada mostra o array inteiro, e a troca diz a posição', async () => {
    const source = `void troca(int *a, int *b) {
  int t = *a;
  *a = *b;
  *b = t;
}
void quick(int v[], int esq, int dir) {
  int i = esq, j = dir;
  if (esq >= dir) return;
  troca(&v[i], &v[j]);
  quick(v, esq, j);
}
int main(void) {
  int *dados = malloc(5 * sizeof(int));
  quick(dados, 0, 4);
  return 0;
}
`;
    const heap: Memory = { heap: Object.fromEntries(['4', '9', '1', '7', '3'].map((v, i) => [N + 4 * i, ['int', v] as Var])) };
    const quick = (line: number, esq: string, dir: string, at: number): Call => ({ fn: 'quick', line, vars: { v: ['int *', hex(N), at], esq: ['int', esq, at + 8], dir: ['int', dir, at + 12], i: ['int', esq, at + 16], j: ['int', dir, at + 20] } });
    const main: Call = { fn: 'main', line: 14, vars: { dados: ['int *', hex(N), P] } };
    const f = await last(source, [[[quick(9, '0', '3', 0x5ffd00), quick(10, '0', '4', 0x5ffd80), main], heap]]);
    assert.deepEqual(seen(f.snapshot), { v: ['4', '9', '1', '7', '3'], esq: 0, dir: 3, i: 0, j: 3 });
    const inside: Call = { fn: 'troca', line: 2, vars: { a: ['int *', hex(N), 0x5ffc10], b: ['int *', hex(N + 12), 0x5ffc18], t: ['int', '0', 0x5ffc00] } };
    const swap = await last(source, [[[inside, quick(9, '0', '3', 0x5ffd00), quick(10, '0', '4', 0x5ffd80), main], heap]]);
    assert.deepEqual(seen(swap.snapshot), { a: '&v[0]', '*a': '4', b: '&v[3]', '*b': '7' });
  });
});
