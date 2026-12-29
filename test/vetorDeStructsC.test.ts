import * as assert from 'node:assert/strict';
import { arrayParameters } from '../src/model/arrayParameters';
import { hex, last, story, walk, type Fields, type Memory, type Stop, type Var } from './gdbMemoria';

/*
 * Um array de structs quase nunca aparece só na função que o criou: a função de ordenar recebe Contato v[], o vetor vem do
 * malloc ou é um std::vector, e a agenda guarda os contatos num campo. Em todos, o que muda é uma posição.
 */

const CONTATO = 'typedef struct {\n  int id;\n  int idade;\n} Contato;\n';
const AT = 0x5ffd00;
const SIZES = { Contato: 8 };
const contato = ([id, idade]: number[]): Fields => ({ id: ['int', String(id)], idade: ['int', String(idade)] });
const contatos = (items: number[][], at = AT, sizes: Record<string, number> = SIZES): Memory => ({ structs: { [at]: { type: 'Contato', items: items.map(contato) } }, sizes });
const num = (n: number): Var => ['int', String(n)];

describe('array de structs recebido por uma função', () => {
  const ORDENA = `${CONTATO}void ordena(Contato v[], int n) {
  for (int j = 0; j < n - 1; j++)
    if (v[j].idade > v[j + 1].idade) {
      Contato aux = v[j];
      v[j] = v[j + 1];
      v[j + 1] = aux;
    }
}
int main(void) {
  Contato turma[3] = {{1, 20}, {2, 18}, {3, 30}};
  ordena(turma, 3);
  return 0;
}
`;
  const main = (line: number): Stop[0][number] => ({ fn: 'main', line, vars: { turma: ['Contato [3]', '', AT] } });
  const dentro = (line: number, items: number[][], aux: number[] = [0, 0]): Stop => [
    [{ fn: 'ordena', line, vars: { v: ['Contato *', hex(AT)], n: num(3), j: num(0), aux: ['Contato', contato(aux), 0x5ffc00] } }, main(16)],
    contatos(items),
  ];

  it('é desenhado como array, e a troca de duas posições é uma troca', async () => {
    const [a, b, c] = [[1, 20], [2, 18], [3, 30]];
    const { frames, snapshots } = await walk(ORDENA, [dentro(8, [a, b, c]), dentro(9, [a, b, c]), dentro(10, [a, b, c], a), dentro(11, [b, b, c], a), dentro(7, [b, a, c], a)]);
    assert.deepEqual(snapshots[0].arrays, [
      {
        name: 'v',
        values: ['{id: 1, idade: 20}', '{id: 2, idade: 18}', '{id: 3, idade: 30}'],
        length: 3,
        fields: [a, b, c].map(([id, idade]) => [{ name: 'id', value: String(id) }, { name: 'idade', value: String(idade) }]),
        id: hex(AT),
      },
    ]);
    assert.equal(frames[3].explanation[0], 'v[0] mudou de {id: 1, idade: 20} para {id: 2, idade: 18}.');
    assert.match(frames[4].explanation[0], /^v\[0\] e v\[1\] terminaram de trocar de lugar/);
  });

  it('o ponteiro para um struct só continua sendo um objeto', async () => {
    const c = `${CONTATO}void aniversario(Contato *c, int anos) {\n  c->idade += anos;\n  (*c).id = 9;\n}\nint main(void) {\n  Contato turma[2] = {{1, 20}, {2, 18}};\n  aniversario(&turma[1], 2);\n  return 0;\n}\n`;
    const at = (line: number, items: number[][]): Stop => [[{ fn: 'aniversario', line, vars: { c: ['Contato *', hex(AT + 8)], anos: num(2) } }, { fn: 'main', line: 11, vars: { turma: ['Contato [2]', '', AT] } }], contatos(items)];
    const { frames, snapshots } = await walk(c, [at(6, [[1, 20], [2, 18]]), at(7, [[1, 20], [2, 20]]), at(8, [[1, 20], [9, 20]])]);
    assert.deepEqual(snapshots[0].arrays, []);
    assert.match(frames[1].explanation[0], /^c\.idade mudou de 18 para 20/);
  });

  it('o que a função faz com o ponteiro diz se ele é um array', () => {
    const of = (header: string, body: string) => [...arrayParameters(`${CONTATO}typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\n${header} {\n  ${body}\n}\n`, 10)].flatMap(([name, p]) => (p ? [[name, p.size]] : []));
    assert.deepEqual(of('void a(Contato v[], int n)', 'v[0].id = 1;'), [['v', 'n']]);
    assert.deepEqual(of('void a(const Contato *v, int n)', 'for (int i = 0; i < n; i++) soma += v[i].idade;'), [['v', 'n']]);
    assert.deepEqual(of('void a(Contato *v, int tam)', '(v + tam - 1)->id = 1;'), [['v', 'tam']]);
    assert.deepEqual(of('void a(struct no v[], int n)', 'v[0].valor = 1;'), [['v', 'n']]);
    assert.deepEqual(of('void a(Contato v[3])', 'v[0].id = 1;'), [['v', '3']]);
    // Um nó, uma pilha, um objeto: o inteiro ao lado é outra coisa.
    assert.deepEqual(of('void a(No *lista, int valor)', 'lista->valor = valor;'), []);
    assert.deepEqual(of('void a(No *lista, int n)', 'while (lista) { imprime(lista, n); lista = lista->prox; }'), []);
    assert.deepEqual(of('void a(No *lista, int n)', 'imprime(lista, n);'), []);
    assert.deepEqual(of('void a(Contato *c, int n)', '(*c).idade = n;'), []);
    // O que anda é o ponteiro: a posição dele é que muda.
    assert.deepEqual(of('int a(Contato *p, int n)', 'while (n-- > 0) s += (p++)->idade;'), []);
  });
});

describe('array de structs do malloc', () => {
  const HEAP = 0xb63d60;

  it('é lido como array, do tamanho pedido', async () => {
    const c = `${CONTATO}int main(void) {\n  int n = 2;\n  Contato *t = malloc(n * sizeof(Contato));\n  t[0].idade = 20;\n  t[1].idade = 30;\n  return 0;\n}\n`;
    const at = (line: number, ...idades: number[]): Stop => [[{ fn: 'main', line, vars: { n: num(2), t: ['Contato *', hex(HEAP)] } }], contatos(idades.map((i) => [1, i]), HEAP)];
    const { frames, snapshots } = await walk(c, [at(8, 0, 0), at(9, 20, 0), at(10, 20, 30)]);
    assert.deepEqual(snapshots[0].arrays[0].values, ['{id: 1, idade: 0}', '{id: 1, idade: 0}']);
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), ['t[0].idade mudou de 0 para 20.', 't[1].idade mudou de 0 para 30.']);
  });

  it('um só não é um array: o nó que veio do calloc(1, ...)', async () => {
    const c = 'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\nint main(void) {\n  No *novo = calloc(1, sizeof(No));\n  novo->valor = 5;\n  int *x = calloc(1, sizeof(int));\n  *x = 7;\n  return 0;\n}\n';
    const no = (valor: number): Fields => ({ valor: num(valor), prox: ['struct no *', '0x0'] });
    const at = (line: number, valor: number, x: string, noX = '0'): Stop => [[{ fn: 'main', line, vars: { novo: ['No *', hex(HEAP)], x: ['int *', x] } }], { heap: { [HEAP]: no(valor), [HEAP + 64]: ['int', noX] } }];
    const { frames, snapshots } = await walk(c, [at(7, 0, '0x10'), at(8, 5, '0x10'), at(9, 5, hex(HEAP + 64)), at(10, 5, hex(HEAP + 64), '7')]);
    assert.deepEqual(snapshots.map((s) => s.arrays), [[], [], [], []]);
    assert.equal(frames[1].explanation[0], 'novo.valor mudou de 0 para 5.');
    assert.equal(frames[3].explanation[0], '*x mudou de 0 para 7.');
  });
});

describe('std::vector: ponteiro e referência para um item', () => {
  const HEAP = 0x7677f0;
  const vector: Var = ['std::vector<Contato, std::allocator<Contato> >', '', 0x5ffd40];
  const turma = (items: number[][]): Memory => ({ ...contatos(items, HEAP), vectors: { turma: { item: 'Contato', at: HEAP, count: items.length } } });

  it('o ponteiro diz a posição, e a mudança é contada uma vez', async () => {
    const cpp = `${CONTATO}int main() {\n  std::vector<Contato> turma = {{1, 20}, {2, 18}};\n  Contato *p = &turma[1];\n  p->idade = 99;\n  return 0;\n}\n`;
    const at = (line: number, p: string, idade: number): Stop => [[{ fn: 'main', line, vars: { turma: vector, p: ['Contato *', p] } }], turma([[1, 20], [2, idade]])];
    const said = await story(cpp, [at(7, '0x10', 18), at(8, hex(HEAP + 8), 18), at(9, hex(HEAP + 8), 99)], '/c/a.cpp');
    assert.deepEqual(said, ['p agora aponta para turma[1] (2).', 'turma[1].idade mudou de 18 para 99, porque *p é turma[1].']);
  });

  it('a referência do for é outro nome da posição', async () => {
    const cpp = `${CONTATO}int main() {\n  std::vector<Contato> turma = {{1, 20}, {2, 18}};\n  for (Contato &a : turma)\n    a.idade++;\n  return 0;\n}\n`;
    const at = (line: number, k: number, ...idades: number[]): Stop => {
      const items = idades.map((idade, i) => [i + 1, idade]);
      return [[{ fn: 'main', line, vars: { turma: vector, a: ['Contato &', contato(items[k]), HEAP + 8 * k] } }], turma(items)];
    };
    const { frames } = await walk(cpp, [at(7, 0, 20, 18), at(8, 0, 20, 18), at(7, 0, 21, 18), at(8, 1, 21, 18), at(7, 1, 21, 19)], { file: '/c/a.cpp' });
    const first = frames.map((f) => f.explanation[0]);
    assert.equal(first[1], 'a é outro nome de turma[0]: não é uma cópia. O que muda em um muda no outro.');
    assert.equal(first[2], 'turma[0].idade mudou de 20 para 21, porque a é turma[0].');
    assert.equal(first[3], 'a é outro nome de turma[1]: não é uma cópia. O que muda em um muda no outro.');
    assert.equal(first[4], 'turma[1].idade mudou de 18 para 19, porque a é turma[1].');
  });

  it('o ponteiro para um número também', async () => {
    const cpp = 'int main() {\n  std::vector<int> v = {3, 9, 4};\n  int *maior = &v[1];\n  *maior = 0;\n  return 0;\n}\n';
    const at = (line: number, p: string, ...items: string[]): Stop => [
      [{ fn: 'main', line, vars: { v: ['std::vector<int, std::allocator<int> >', '', 0x5ffd40], maior: ['int *', p] } }],
      { vectors: { v: { item: 'int', at: HEAP, count: 3 } }, heap: Object.fromEntries(items.map((n, i) => [HEAP + 4 * i, ['int', n]])) },
    ];
    const said = await story(cpp, [at(3, '0x10', '3', '9', '4'), at(4, hex(HEAP + 4), '3', '9', '4'), at(5, hex(HEAP + 4), '3', '0', '4')], '/c/a.cpp');
    assert.deepEqual(said, ['maior foi criada valendo &v[1].', 'v[1] mudou de 9 para 0, porque *maior é v[1].']);
  });
});

describe('array de structs dentro de um struct', () => {
  const AGENDA = `${CONTATO}typedef struct {\n  Contato contatos[2];\n  int total;\n} Agenda;\n`;
  const sizes = { ...SIZES, Agenda: 20 };
  const agenda = (total: number): Fields => ({ contatos: ['Contato [2]', '', AT], total: num(total) });
  const dados = (items: number[][]): Memory => contatos(items, AT, sizes);

  it('conta o campo que mudou na posição que mudou', async () => {
    const c = `${AGENDA}int main(void) {\n  Agenda agenda = {0};\n  agenda.contatos[1].idade = 19;\n  agenda.contatos[0] = agenda.contatos[1];\n  agenda.total++;\n  return 0;\n}\n`;
    const at = (line: number, items: number[][], total = 0): Stop => [[{ fn: 'main', line, vars: { agenda: ['Agenda', agenda(total), AT] } }], dados(items)];
    const { frames, snapshots } = await walk(c, [at(11, [[1, 20], [2, 18]]), at(12, [[1, 20], [2, 19]]), at(13, [[2, 19], [2, 19]]), at(14, [[2, 19], [2, 19]], 1)]);
    assert.equal(snapshots[0].heap?.[0].fields[0].value, '[{id: 1, idade: 20}, {id: 2, idade: 18}]');
    assert.deepEqual(frames.slice(1).map((f) => f.explanation[0]), [
      'agenda.contatos[1].idade mudou de 18 para 19.',
      'agenda.contatos[0] mudou de {id: 1, idade: 20} para {id: 2, idade: 19}.',
      'agenda.total mudou de 0 para 1.',
    ]);
  });

  it('pelo ponteiro para o struct, e pelo ponteiro para a posição', async () => {
    const c = `${AGENDA}int main(void) {\n  Agenda agenda = {0};\n  Contato *p = agenda.contatos;\n  p->idade = 50;\n  p++;\n  p->idade = 60;\n  return 0;\n}\n`;
    const at = (line: number, p: string, ...idades: number[]): Stop => {
      const items = idades.map((idade, i) => [i + 1, idade]);
      return [[{ fn: 'main', line, vars: { agenda: ['Agenda', agenda(2), AT], p: ['Contato *', p] } }], dados(items)];
    };
    const said = await story(c, [at(11, '0x10', 20, 18), at(12, hex(AT), 20, 18), at(13, hex(AT), 50, 18), at(14, hex(AT + 8), 50, 18), at(15, hex(AT + 8), 50, 60)]);
    assert.deepEqual(said, [
      'p agora aponta para agenda.contatos[0] (1).',
      'agenda.contatos[0].idade mudou de 20 para 50, porque *p é agenda.contatos[0].',
      'p agora aponta para agenda.contatos[1] (2).',
      'agenda.contatos[1].idade mudou de 18 para 60, porque *p é agenda.contatos[1].',
    ]);
  });

  it('a troca que a função já contou não é contada de novo na volta', async () => {
    const c = `${AGENDA}void troca(Contato v[], int n) {\n  Contato aux = v[0];\n  v[0] = v[1];\n  v[1] = aux;\n}\nint main(void) {\n  Agenda agenda = {0};\n  troca(agenda.contatos, 2);\n  return 0;\n}\n`;
    const [a, b] = [[1, 20], [2, 18]];
    const main = (line: number): Stop[0][number] => ({ fn: 'main', line, vars: { agenda: ['Agenda', agenda(2), AT] } });
    const dentro = (line: number, ...items: number[][]): Stop => [[{ fn: 'troca', line, vars: { v: ['Contato *', hex(AT)], n: num(2), aux: ['Contato', contato(a), 0x5ffc00] } }, main(16)], dados(items)];
    const said = await story(c, [[[main(16)], dados([a, b])], dentro(10, a, b), dentro(11, a, b), dentro(12, b, b), dentro(13, b, a), [[main(17)], dados([b, a])]]);
    assert.match(said[3], /^v\[0\] e v\[1\] terminaram de trocar de lugar/);
    assert.equal(said[4], 'troca terminou. A chamada de main continua de onde parou.');
  });

  it('no struct que a função recebeu', async () => {
    const c = `${AGENDA}void envelhece(Agenda *a, int k) {\n  a->contatos[k].idade++;\n}\nint main(void) {\n  Agenda agenda = {0};\n  envelhece(&agenda, 1);\n  return 0;\n}\n`;
    const at = (line: number, idade: number): Stop => [
      [{ fn: 'envelhece', line, vars: { a: ['Agenda *', hex(AT)], k: num(1) } }, { fn: 'main', line: 14, vars: { agenda: ['Agenda', agenda(2), AT] } }],
      dados([[1, 20], [2, idade]]),
    ];
    const frame = await last(c, [at(10, 18), at(11, 19)]);
    assert.equal(frame.explanation[0], 'a.contatos[1].idade mudou de 18 para 19.');
  });
});
