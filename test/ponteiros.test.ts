import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { enclosingFunction } from '../src/model/enclosing';
import { doneBefore } from '../src/model/blocks';
import { arrayParameters } from '../src/model/arrayParameters';
import { typedefs, type TypeNames } from '../src/model/cTypes';

type Var = { name: string; value: string; type?: string; variablesReference: number; evaluateName?: string };

describe('Tamanho de um ponteiro que é array, pelo código', () => {
  /** Os parâmetros que são array, com o tamanho que o código diz. */
  const received = (c: string, line: number, types?: TypeNames) => [...arrayParameters(c, line, types)].flatMap(([name, p]) => (p?.size && !p.guessed ? [[name, p.size]] : []));
  /** Os que têm só um palpite, ou nem isso: quem sabe é o array de quem chamou. */
  const unsure = (c: string, line: number) => [...arrayParameters(c, line)].flatMap(([name, p]) => (p && (p.guessed || !p.size) ? [name] : []));
  const asked = (c: string, line: number) => doneBefore(c, line).asked.flatMap((a) => (a.count ? [[a.target, a.count]] : []));

  it('parâmetro: o inteiro logo depois do array, ou o de antes', () => {
    const c = 'void ordena(int v[], int n) {\n  int i;\n}\nint soma(int tam, const double *notas) {\n  return 0;\n}\nvoid fixo(float v[10]) {\n  v[0] = 1;\n}\n';
    assert.deepEqual(received(c, 2), [['v', 'n']]);
    assert.deepEqual(received(c, 5), [['notas', 'tam']]);
    assert.deepEqual(received(c, 8), [['v', '10']]);
  });
  it('chave na linha de baixo, como em muito livro de C', () => {
    const c = 'void ordena(int *v, int n)\n{\n  int i = 0;\n}\n';
    assert.ok(enclosingFunction(c, 3, false)?.startsWith('void ordena'));
    assert.deepEqual(received(c, 3), [['v', 'n']]);
  });
  it('malloc, calloc, realloc e new[]', () => {
    const c = [
      'int main(void) {',
      '  int *v = malloc(n * sizeof(int));',
      '  double *d = (double *) malloc(sizeof(double) * (n + 1));',
      '  int *z = calloc(tam, sizeof *z);',
      '  v = realloc(v, 2 * n * sizeof(int));',
      '  No *um = malloc(sizeof(No));',
      '  int *w = new int[k];',
      '  return 0;',
      '}',
    ].join('\n');
    assert.deepEqual(asked(c, 5), [['v', 'n'], ['d', '(n + 1)'], ['z', 'tam']], 'o realloc ainda não rodou');
    assert.deepEqual(asked(c, 8), [['d', '(n + 1)'], ['z', 'tam'], ['v', '2 * n'], ['w', 'k']], 'um nó só não é array');
  });
  it('tamanho que muda o programa ao ser calculado fica de fora, e o que mudou o n é refeito', () => {
    const c = [
      'int main(void) {',
      '  int *a = malloc(leTamanho() * sizeof(int));',
      '  int *b = calloc(lê(), sizeof(int));',
      '  int *c = malloc(sizeof(int) * n++);',
      '  int *d = new int[(k >>= 1)];',
      '  int *e = malloc(n * sizeof(int));',
      '  return 0;',
      '}',
    ].join('\n');
    assert.deepEqual(asked(c, 7), [['c', '(n - 1)'], ['d', 'k'], ['e', 'n']]);
  });
  it('realloc com tamanho que não dá para perguntar apaga o tamanho antigo, que não vale mais', () => {
    const c = 'int main(void) {\n  int *v = malloc(n * sizeof(int));\n  v = realloc(v, leTamanho() * sizeof(int));\n  return 0;\n}\n';
    assert.deepEqual(asked(c, 4), []);
  });
  it('tamanho escrito com #define vai para o gdb como número', () => {
    const c = '#define N 5\n#define BYTES (N * sizeof(int))\nint f(int v[N], double *w, int n) {\n  int *a = malloc(N * sizeof(int));\n  int *b = calloc(N + 1, sizeof(int));\n  return 0;\n}\n';
    assert.deepEqual(received(c, 5), [['v', '5'], ['w', 'n']]);
    assert.deepEqual(asked(c, 6), [['a', '5'], ['b', '5 + 1']]);
    // O N mora no .h.
    assert.deepEqual([...arrayParameters('int f(int v[N]) {\n  return v[0];\n}\n', 2, undefined, new Map([['N', '8']]))], [['v', { size: '8' }]]);
  });
  it('o ponteiro que a função só preenche (*total = 0) não é array, mesmo com um inteiro ao lado', () => {
    const c = 'void media(int *v, int n, int *soma, float *media) {\n  *soma = 0;\n  for (int i = 0; i < n; i++) *soma += v[i];\n  *media = (float) *soma / n;\n  (*soma)++;\n}\n';
    assert.deepEqual(received(c, 3), [['v', 'n']]);
    assert.deepEqual(unsure(c, 3), []);
  });
  it('o ponteiro que anda pelo array (*p++ = 0) não é o array: ele aponta para uma posição de cada vez', () => {
    const walks = ['while (n-- > 0) *p++ = 0;', 'for (; n > 0; n--, ++p) *p = 0;', 'while (n-- > 0) { *p = 0; p += 1; }', 'for (int i = 0; i < n; i++) p = p + 1;', 'p = &p[1];', 'p--;'];
    for (const body of walks) assert.deepEqual([...arrayParameters(`void zera(int *p, int n) {\n  ${body}\n}\n`, 2)], [['p', null]], body);
    const stays = ['(*p)++;', 'p[i]++;', '++p[i];', '*p += n;', 'x = p[i] + 1;', 'int *fim = p + n;', '*(p + i) = 0;'];
    for (const body of stays) assert.notEqual(arrayParameters(`void zera(int p[], int n) {\n  ${body}\n}\n`, 2).get('p'), null, body);
    assert.deepEqual(received('int soma(int *v, int n) {\n  int s = 0;\n  for (int i = 0; i < n; i++) s += *(v + i);\n  return s;\n}\n', 3), [['v', 'n']]);
  });
  it('a função que muda o inteiro do tamanho: o de agora pode não ser o que ela recebeu', () => {
    const of = (body: string) => arrayParameters(`void f(int v[], int n, int k) {\n  ${body}\n}\n`, 2).get('v');
    for (const body of ['n--;', 'while (n-- > 0) v[n] = 0;', 'n -= 2;', 'n = n / 2;', '--n;', 'le(&n);', 'std::cin >> n;']) assert.deepEqual(of(body), { size: 'n', changes: true }, body);
    for (const body of ['v[0] = n;', 'if (n == 2) k = n;', 'k = n - 1;', 'v[n - 1]--;', 'k--;']) assert.deepEqual(of(body), { size: 'n' }, body);
    assert.deepEqual(doneBefore('void f(int v[], int n) {\n  int s = 0;\n  while (n > 0) {\n    n--;\n  }\n}\n', 2).changed, new Set());
    assert.ok(doneBefore('void f(int v[], int n) {\n  int s = 0;\n  while (n > 0) {\n    n--;\n  }\n}\n', 4).changed.has('n'));
  });
  it('a função que põe memória nova no parâmetro', () => {
    assert.deepEqual(arrayParameters('int *cresce(int *v, int n) {\n  v = realloc(v, (n + 1) * sizeof(int));\n  v[n] = 0;\n  return v;\n}\n', 3).get('v'), { size: 'n', replaced: true });
  });
  it('sem nenhum inteiro ao lado, quem sabe o tamanho é o array de quem chamou', () => {
    assert.deepEqual([...arrayParameters('void ordena(int v[]) {\n  for (int i = 0; i < 5; i++) v[i] = 0;\n}\n', 2)], [['v', {}]]);
    assert.deepEqual([...arrayParameters('void ordena(int *v) {\n  for (int i = 0; i < 5; i++) v[i] = 0;\n}\n', 2)], [['v', {}]]);
    assert.deepEqual([...arrayParameters('void troca(int *a, int *b) {\n  int t = a[0]; a[0] = *b; *b = t;\n}\n', 2)], [['a', null], ['b', null]], 'a[0] é o mesmo que *a');
    assert.deepEqual([...arrayParameters('void le(int *n) {\n  scanf("%d", n);\n}\n', 2)], [['n', null]]);
  });
  it('o array de bytes e o do tipo que o programa criou', () => {
    const of = (header: string, types = '') => received(`${types}${header} {\n  v[0] = 1;\n}\n`, types.split('\n').length + 1, typedefs(types));
    assert.deepEqual(of('void f(unsigned char *v, int n)'), [['v', 'n']]);
    assert.deepEqual(of('void f(const uint8_t v[], size_t tam)'), [['v', 'tam']]);
    assert.deepEqual(of('void f(unsigned v[], unsigned n)'), [['v', 'n']]);
    assert.deepEqual(of('void f(Elemento v[], int n)', 'typedef int Elemento;\n'), [['v', 'n']]);
    assert.deepEqual(of('void f(const Elemento *v, Tamanho n)', 'typedef double Elemento;\ntypedef int Tamanho;\n'), [['v', 'n']]);
    assert.deepEqual(of('void f(Vetor v)', 'typedef int Vetor[10];\n'), [['v', '10']]);
    assert.deepEqual(of('void f(char *v, int n)'), [], 'char * é um texto');
    assert.deepEqual(of('void f(Nome *v, int n)', 'typedef char *Nome;\n'), []);
    assert.deepEqual(of('void f(int, int *, int n)'), [], 'parâmetro sem nome');
  });
  it('entre vários inteiros, o tamanho é o que tem nome de tamanho', () => {
    assert.deepEqual(received('int busca(int v[], int x, int n) {\n  return 0;\n}\n', 2), [['v', 'n']]);
    assert.deepEqual(received('int busca(int alvo, int tamanho, int *v) {\n  return v[0];\n}\n', 2), [['v', 'tamanho']]);
    assert.deepEqual(unsure('int busca(int v[], int x, int n) {\n  return v[x];\n}\n', 2), []);
  });
  it('posição não é tamanho: sem um nome de tamanho, o que se tem é um palpite', () => {
    for (const c of ['void troca(int v[], int i, int j) {\n  int t = v[i];\n}\n', 'void quick(int v[], int esq, int dir) {\n  int p = v[dir];\n}\n', 'int pega(int *v, int i) {\n  return v[i];\n}\n', 'void poe(int *v, int valor) {\n  v[0] = valor;\n}\n']) {
      assert.deepEqual(unsure(c, 2), ['v'], c);
    }
    assert.deepEqual(unsure('void ordena(int v[], int t) {\n  for (int i = 0; i < t; i++) v[i] = 0;\n}\n', 2), [], 'o t é o limite do laço');
    assert.deepEqual(unsure('void zera(int *v, int k) {\n  *v = 0;\n  limpa(v, k);\n}\n', 2), ['v'], 'só o que a outra faz dirá');
  });
  it('troca(int *a, int *b) não é array: não tem inteiro de tamanho', () => {
    assert.deepEqual([...arrayParameters('void troca(int *a, int *b) {\n  int t = *a;\n}\n', 2)], [['a', null], ['b', null]]);
  });
});

function session(line: number, vars: Record<number, Var[]>, evaluate: Record<string, object>): Session {
  return {
    async customRequest(command: string, args?: any) {
      if (command === 'stackTrace') return { stackFrames: [{ id: 10, name: 'ordena', line, source: { path: '/c/a.c' } }] };
      if (command === 'scopes') return { scopes: [{ name: 'Locals', variablesReference: 1 }] };
      if (command === 'evaluate') {
        const r = evaluate[args.expression];
        if (!r) throw new Error(`sem ${args.expression}`);
        return r;
      }
      return { variables: vars[args.variablesReference] ?? [] };
    },
  };
}

const step = (s: Session, text: string) => collectStep(s, 1, { debugType: 'cppdbg', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(text) }).then((r) => r!.snapshot);

describe('C: o array que a função recebe por ponteiro', () => {
  const source = 'void ordena(int v[], int n) {\n  for (int i = 0; i < n; i++) {}\n}\n';
  const items = [5, 1, 4].map((x, i) => ({ name: `[${i}]`, value: String(x), type: 'int', variablesReference: 0 }));

  it('a função de ordenar mostra o array inteiro, não só o endereço', async () => {
    const s = session(
      2,
      {
        1: [
          { name: 'v', value: '0x5ffe40', type: 'int *', variablesReference: 2, evaluateName: 'v' },
          { name: 'n', value: '3', type: 'int', variablesReference: 0 },
        ],
        2: [{ name: '*v', value: '5', type: 'int', variablesReference: 0 }],
        3: items,
      },
      { n: { result: '3' }, '*(int (*)[3])v': { result: '{5, 1, 4}', variablesReference: 3 } },
    );
    const snap = await step(s, source);
    assert.deepEqual(snap.arrays.find((a) => a.name === 'v')?.values, ['5', '1', '4']);
  });

  it('ponteiro com lixo (ainda sem valor) não é lido', async () => {
    const s = session(2, { 1: [{ name: 'v', value: '0x1', type: 'int *', variablesReference: 2 }] }, { n: { result: '3' } });
    const snap = await step(s, source);
    assert.equal(snap.arrays.length, 0);
  });
});

describe('C e C++: struct e objeto guardados direto na variável', () => {
  it('"Aluno a;" vira um objeto com os campos', async () => {
    const source = 'typedef struct { char nome[10]; int nota; } Aluno;\nint main(void) {\n  Aluno a = {"ana", 9};\n  return 0;\n}\n';
    const s = session(
      4,
      {
        1: [{ name: 'a', value: '{...}', type: 'Aluno', variablesReference: 2, evaluateName: 'a' }],
        2: [
          { name: 'nome', value: String.raw`"ana\000\000\000\000\000\000\000"`, type: 'char [10]', variablesReference: 5 },
          { name: 'nota', value: '9', type: 'int', variablesReference: 0 },
        ],
      },
      {},
    );
    const snap = await step(s, source);
    assert.deepEqual(snap.refs, [{ name: 'a', ref: '=a', holds: true }]);
    assert.deepEqual(
      snap.heap?.[0].fields.map((f) => `${f.name}=${f.value}`),
      ['nome="ana"', 'nota=9'],
    );
  });

  it('char nome[10] que o gdb mostra só pelo tamanho: o texto sai dos itens, até o primeiro \\000', async () => {
    // Formato do gdb real no CI (Windows e Linux): o campo vem como array, e cada item como "97 'a'".
    const source = 'typedef struct { char nome[10]; int nota; } Aluno;\nint main(void) {\n  Aluno a = {"ana", 9};\n  return 0;\n}\n';
    const letras = ['97', "'a'", '110', "'n'", '97', "'a'"];
    const chars = [0, 1, 2].map((i) => ({ name: `[${i}]`, value: `${letras[2 * i]} ${letras[2 * i + 1]}`, type: 'char', variablesReference: 0 }));
    const zeros = [3, 4, 5, 6, 7, 8, 9].map((i) => ({ name: `[${i}]`, value: String.raw`0 '\000'`, type: 'char', variablesReference: 0 }));
    const s = session(
      4,
      {
        1: [{ name: 'a', value: '{...}', type: 'Aluno', variablesReference: 2, evaluateName: 'a' }],
        2: [
          { name: 'nome', value: '[10]', type: 'char [10]', variablesReference: 5 },
          { name: 'nota', value: '9', type: 'int', variablesReference: 0 },
        ],
        5: [...chars, ...zeros],
      },
      {},
    );
    const snap = await step(s, source);
    assert.deepEqual(
      snap.heap?.[0].fields.map((f) => `${f.name}=${f.value}`),
      ['nome="ana"', 'nota=9'],
    );
  });
});
