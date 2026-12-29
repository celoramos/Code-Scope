import * as assert from 'node:assert/strict';
import { seen } from './debuggerFalso';
import { hex, story, walk, type Call, type Fields, type Memory, type Stop, type Var } from './gdbMemoria';

/*
 * Ponteiro para um campo de struct: insere(&p->topo, v), soma(&turma[1].idade), fim = &(*fim)->prox. O gdb só dá o
 * endereço; o nome do lugar sai do struct em que ele cai.
 */

const N = [0x791340, 0x791380, 0x7913c0];
const LISTA = 'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\n';
const no = (valor: number, prox = '0x0'): Fields => ({ valor: ['int', String(valor)], prox: ['struct no *', prox] });
/** Os três nós da lista, com os valores dados, um depois do outro. */
const nodes = (...values: number[]): Memory['heap'] => Object.fromEntries(values.map((v, i) => [N[i], no(v, i + 1 < values.length ? hex(N[i + 1]) : '0x0')]));
const sizes = { No: 16, Pilha: 16, Aluno: 28, Circulo: 12, Ponto: 8 };

describe('ponteiro para um campo de struct', () => {
  const PILHA = 0x5ffe30;
  const pilha = (topo: string, tamanho = '0'): Var => ['Pilha', { topo: ['No *', topo], tamanho: ['int', tamanho] }, PILHA];
  const source = `${LISTA}typedef struct {\n  No *topo;\n  int tamanho;\n} Pilha;\nvoid insere(No **l, int valor) {\n  No *novo = cria(valor);\n  novo->prox = *l;\n  *l = novo;\n}\nvoid empilha(Pilha *p, int valor) {\n  insere(&p->topo, valor);\n  p->tamanho++;\n}\nint main(void) {\n  Pilha pilha = {NULL, 0};\n  empilha(&pilha, 1);\n  return 0;\n}\n`;
  const empilha = (line: number, topo: string): Call[] => [
    { fn: 'empilha', line, vars: { p: ['Pilha *', hex(PILHA)], valor: ['int', '1'] } },
    { fn: 'main', line: 20, vars: { pilha: pilha(topo) } },
  ];
  const insere = (line: number, topo: string, novo: string): Call[] => [{ fn: 'insere', line, vars: { l: ['No **', hex(PILHA)], valor: ['int', '1'], novo: ['No *', novo] } }, ...empilha(15, topo)];

  it('insere(&p->topo, v): o nome do campo, o que há nele e a hora em que muda', async () => {
    const heap = { [N[0]]: no(1) };
    const { frames } = await walk(source, [
      [empilha(15, '0x0'), { sizes }],
      [insere(10, '0x0', '0x1'), { sizes }],
      [insere(12, '0x0', hex(N[0])), { sizes, heap }],
      [insere(13, hex(N[0]), hex(N[0])), { sizes, heap }],
    ]);
    assert.deepEqual(seen(frames[1].snapshot), { l: '&p->topo', valor: 1, '*l': null });
    assert.equal(frames[1].explanation[0], 'O programa entrou na função insere, com l = &p->topo, valor = 1. Quem chamou fica esperando ela terminar.');
    assert.equal(frames[3].explanation[0], '*l aponta para o mesmo objeto que novo: não é uma cópia. Mudar o objeto por um muda para o outro.');
  });

  it('no main, &pilha.topo; e a pergunta de cada endereço não se repete à toa', async () => {
    const direct = source.replace('  empilha(&pilha, 1);', '  insere(&pilha.topo, 1);');
    const stop = (line: number, topo: string, novo: string): Call[] => [{ fn: 'insere', line, vars: { l: ['No **', hex(PILHA)], valor: ['int', '1'], novo: ['No *', novo] } }, { fn: 'main', line: 20, vars: { pilha: pilha(topo) } }];
    const { frames, evaluated } = await walk(direct, [[[{ fn: 'main', line: 20, vars: { pilha: pilha('0x0') } }], { sizes }], [stop(10, '0x0', '0x1'), { sizes }], [stop(11, '0x0', hex(N[0])), { sizes, heap: { [N[0]]: no(-1163005939, '0xbaadf00d') } }]]);
    assert.equal(seen(frames[1].snapshot).l, '&pilha.topo');
    assert.equal(seen(frames[2].snapshot).l, '&pilha.topo');
    assert.ok(evaluated[2].length <= 6, evaluated[2].join(' | '));
  });

  const ALUNO = 'typedef struct {\n  char nome[8];\n  int idade;\n  float notas[3];\n} Aluno;\n';
  const aluno = (nome: string, idade: number, notas: string): Fields => ({ nome: ['char [8]', [...nome.padEnd(8, '\0')].map((c) => (c === '\0' ? "0 '\\000'" : `${c.charCodeAt(0)} '${c}'`)).join(',')], idade: ['int', String(idade)], notas: ['float [3]', notas] });
  const ANA = 0x5ffe40;
  const TURMA = 0x5ffd80;

  it('soma(&ana.idade), soma(&turma[1].idade) e dobra(&turma[1].notas[2])', async () => {
    const c = `${ALUNO}void soma(int *x) {\n  *x += 1;\n}\nvoid dobra(float *n) {\n  *n = *n * 2;\n}\nint main(void) {\n  Aluno ana = {"Ana", 20, {7, 8, 9}};\n  Aluno turma[2] = {{"Bia", 19, {1, 2, 3}}, {"Caio", 21, {4, 5, 6}}};\n  soma(&ana.idade);\n  soma(&turma[1].idade);\n  dobra(&turma[1].notas[2]);\n  return 0;\n}\n`;
    const main = (line: number, ana: number, caio: number, nota = '6'): [Call, Memory] => [
      { fn: 'main', line, vars: { ana: ['Aluno', aluno('Ana', ana, '7,8,9'), ANA], turma: ['Aluno [2]', '', TURMA] } },
      { sizes, structs: { [TURMA]: { type: 'Aluno', items: [aluno('Bia', 19, '1,2,3'), aluno('Caio', caio, `4,5,${nota}`)] } } },
    ];
    const inside = (fn: string, line: number, name: string, type: string, at: number, [call, memory]: [Call, Memory]): Stop => [[{ fn, line, vars: { [name]: [type, hex(at)] } }, call], memory];
    const soma = (line: number, at: number, caller: [Call, Memory]) => inside('soma', line, 'x', 'int *', at, caller);
    const lines = await story(c, [
      [[main(15, 20, 21)[0]], main(15, 20, 21)[1]],
      soma(7, ANA + 8, main(15, 20, 21)),
      soma(8, ANA + 8, main(15, 21, 21)),
      [[main(16, 21, 21)[0]], main(16, 21, 21)[1]],
      soma(7, TURMA + 28 + 8, main(16, 21, 21)),
      soma(8, TURMA + 28 + 8, main(16, 21, 22)),
      [[main(17, 21, 22)[0]], main(17, 21, 22)[1]],
      inside('dobra', 10, 'n', 'float *', TURMA + 28 + 12 + 8, main(17, 21, 22)),
      inside('dobra', 11, 'n', 'float *', TURMA + 28 + 12 + 8, main(17, 21, 22, '12')),
    ]);
    assert.match(lines[0], /^O programa entrou na função soma, com x = &ana\.idade\./);
    assert.equal(lines[1], '*x mudou de 20 para 21.');
    assert.match(lines[3], /^O programa entrou na função soma, com x = &turma\[1\]\.idade\./);
    assert.equal(lines[4], '*x mudou de 21 para 22.');
    assert.match(lines[6], /^O programa entrou na função dobra, com n = &turma\[1\]\.notas\[2\]\./);
    assert.equal(lines[7], '*n mudou de 6 para 12.');
  });

  it('o campo que a função vai preencher não aparece com o lixo da memória', async () => {
    const c = `${ALUNO}void le(int *x) {\n  *x = 20;\n}\nint main(void) {\n  Aluno a;\n  le(&a.idade);\n  return 0;\n}\n`;
    const main = (idade: number): Call => ({ fn: 'main', line: 11, vars: { a: ['Aluno', aluno('@@', idade, '1e-41,0,0'), ANA] } });
    const le = (line: number, idade: number): Stop => [[{ fn: 'le', line, vars: { x: ['int *', hex(ANA + 8)] } }, main(idade)], { sizes }];
    const { frames } = await walk(c, [[[main(32767)], { sizes }], le(7, 32767), le(8, 20)]);
    assert.deepEqual(seen(frames[1].snapshot), { x: '&a.idade' });
    assert.equal(frames[2].explanation[0], '*x recebeu 20.');
  });

  const ARVORE = 'typedef struct no {\n  int valor;\n  struct no *esq, *dir;\n} No;\nvoid insere(No **raiz, int v) {\n  if (*raiz == NULL) {\n    *raiz = cria(v);\n    return;\n  }\n  if (v < (*raiz)->valor)\n    insere(&(*raiz)->esq, v);\n  else\n    insere(&(*raiz)->dir, v);\n}\nint main(void) {\n  No *raiz = monta();\n  insere(&raiz, 7);\n  return 0;\n}\n';
  const galho = (valor: number, esq = '0x0', dir = '0x0'): Fields => ({ valor: ['int', String(valor)], esq: ['struct no *', esq], dir: ['struct no *', dir] });
  const RAIZ = 0x5ffe58;
  /** As chamadas de insere, a de cima primeiro: o endereço que cada uma recebeu e a linha em que está. */
  const arvore = (calls: [at: number, line: number][], heap: Memory['heap'], others: Memory = {}): Stop => [
    [...calls.map(([at, line]): Call => ({ fn: 'insere', line, vars: { raiz: ['No **', hex(at)], v: ['int', '7'] } })), { fn: 'main', line: 17, vars: { raiz: ['No *', hex(N[0]), RAIZ] } }],
    { heap, sizes: { No: 24 }, ...others },
  ];

  it('na recursão, cada chamada mostra o caminho desde a raiz', async () => {
    // 10, com 5 à esquerda: o 7 vai para a direita do 5.
    const before = { [N[0]]: galho(10, hex(N[1])), [N[1]]: galho(5) };
    const after = { [N[0]]: galho(10, hex(N[1])), [N[1]]: galho(5, '0x0', hex(N[2])), [N[2]]: galho(7) };
    const [first, second, third]: [number, number][] = [[RAIZ, 11], [N[0] + 8, 13], [N[1] + 16, 6]];
    const { frames } = await walk(ARVORE, [
      arvore([[RAIZ, 6]], before),
      arvore([[N[0] + 8, 6], first], before),
      arvore([third, second, first], before),
      arvore([[third[0], 8], second, first], after),
    ]);
    assert.equal(seen(frames[0].snapshot).raiz, '&raiz (main)');
    assert.equal(seen(frames[1].snapshot).raiz, '&raiz->esq (main)');
    assert.equal(seen(frames[2].snapshot).raiz, '&raiz->esq->dir (main)');
    assert.equal(seen(frames[2].snapshot)['*raiz'], null);
    assert.equal(frames[3].explanation[0], 'Um objeto No novo foi criado, e *raiz aponta para ele.');
  });

  it('num breakpoint lá no fundo da recursão, sem passo anterior, o caminho é o mesmo', async () => {
    const heap = { [N[0]]: galho(10, hex(N[1])), [N[1]]: galho(5) };
    // No CodeLLDB, a expressão que ele dá para os campos de *raiz não vale, e a pergunta é feita pelo endereço.
    for (const oddPaths of [undefined, true] as const) {
      const { snapshots } = await walk(ARVORE, [arvore([[N[1] + 16, 6], [N[0] + 8, 13], [RAIZ, 11]], heap, { oddPaths })]);
      assert.equal(seen(snapshots[0]).raiz, '&raiz->esq->dir (main)');
    }
  });

  it('struct sem typedef: struct no *, com a palavra struct também na pergunta', async () => {
    const c = 'struct no {\n  int valor;\n  struct no *prox;\n};\nvoid insere(struct no **l, int valor) {\n  struct no *novo = cria(valor);\n  *l = novo;\n}\nint main(void) {\n  struct no *lista = monta();\n  insere(&lista->prox, 1);\n  return 0;\n}\n';
    const stop: Stop = [
      [{ fn: 'insere', line: 6, vars: { l: ['struct no **', hex(N[0] + 8)], valor: ['int', '1'] } }, { fn: 'main', line: 11, vars: { lista: ['struct no *', hex(N[0]), 0x5ffe58] } }],
      { heap: { [N[0]]: ['struct no', no(5)] }, sizes: { 'struct no': 16 }, oddPaths: true },
    ];
    const { snapshots, evaluated } = await walk(c, [stop]);
    assert.equal(seen(snapshots[0]).l, '&lista->prox', evaluated[0].join(' | '));
  });

  it('o laço que anda pelos campos (fim = &(*fim)->prox) conta por onde passou', async () => {
    const c = `${LISTA}void poe(No **fim, No *novo) {\n  while (*fim != NULL)\n    fim = &(*fim)->prox;\n  *fim = novo;\n}\nint main(void) {\n  No *lista = monta();\n  poe(&lista, cria(3));\n  return 0;\n}\n`;
    const LOCAL = 0x5ffe48;
    const poe = (line: number, fim: number, heap: Memory['heap']): Stop => [[{ fn: 'poe', line, vars: { fim: ['No **', hex(fim)], novo: ['No *', hex(N[2])] } }, { fn: 'main', line: 12, vars: { lista: ['No *', hex(N[0]), LOCAL] } }], { heap, sizes }];
    const two = { ...nodes(1, 2), [N[2]]: no(3) };
    const { frames } = await walk(c, [poe(7, LOCAL, two), poe(6, N[0] + 8, two), poe(7, N[0] + 8, two), poe(6, N[1] + 8, two), poe(8, N[1] + 8, two), poe(9, N[1] + 8, nodes(1, 2, 3))]);
    assert.deepEqual(frames.map((f) => seen(f.snapshot).fim), ['&lista', '&lista->prox', '&lista->prox', '&lista->prox->prox', '&lista->prox->prox', '&lista->prox->prox']);
    assert.match(frames[1].explanation[0], /^fim mudou de &lista para &lista->prox\./);
    assert.match(frames[3].explanation[0], /^fim mudou de &lista->prox para &lista->prox->prox\./);
    assert.equal(frames[5].explanation[0], '*fim aponta para o mesmo objeto que novo: não é uma cópia. Mudar o objeto por um muda para o outro.');
  });

  it('troca(&aux->valor, &aux->prox->valor), da ordenação de uma lista ligada', async () => {
    const c = `${LISTA}void troca(int *a, int *b) {\n  int t = *a;\n  *a = *b;\n  *b = t;\n}\nvoid ordena(No *lista) {\n  No *aux = lista;\n  troca(&aux->valor, &aux->prox->valor);\n}\nint main(void) {\n  No *lista = monta();\n  ordena(lista);\n  return 0;\n}\n`;
    const stop = (line: number, a: number, b: number, heap: Memory['heap']): Stop => [
      [
        { fn: 'troca', line, vars: { a: ['int *', hex(a)], b: ['int *', hex(b)], t: ['int', '9'] } },
        { fn: 'ordena', line: 12, vars: { lista: ['No *', hex(N[0])], aux: ['No *', hex(N[0])] } },
        { fn: 'main', line: 16, vars: { lista: ['No *', hex(N[0]), 0x5ffe58] } },
      ],
      { heap, sizes },
    ];
    const lines = await story(c, [[stop(6, 0, 0, nodes(9, 2))[0].slice(1), { heap: nodes(9, 2), sizes }], stop(6, N[0], N[1], nodes(9, 2)), stop(7, N[0], N[1], nodes(9, 2)), stop(8, N[0], N[1], nodes(2, 2)), stop(9, N[0], N[1], nodes(2, 9))]);
    assert.match(lines[0], /^O programa entrou na função troca, com a = &aux->valor, b = &aux->prox->valor\./);
    assert.deepEqual(lines.slice(2), ['*a mudou de 9 para 2.', '*b mudou de 2 para 9.']);
  });

  it('o ponteiro que não mudou não muda na história quando o struct ganha outro nome', async () => {
    const c = `${LISTA}int main(void) {\n  No *lista = monta();\n  No *atual = lista;\n  int *valor = &atual->valor;\n  atual = atual->prox;\n  *valor = 100;\n  return 0;\n}\n`;
    const at = (line: number, atual: number, valor: string, first: number): Stop => [[{ fn: 'main', line, vars: { lista: ['No *', hex(N[0])], atual: ['No *', hex(atual)], valor: ['int *', valor] } }], { heap: nodes(first, 2), sizes }];
    const { frames } = await walk(c, [at(8, N[0], '0x1', 1), at(9, N[0], hex(N[0]), 1), at(10, N[1], hex(N[0]), 1), at(11, N[1], hex(N[0]), 100)]);
    assert.equal(frames[1].explanation[0], 'valor foi criada valendo &atual->valor.');
    assert.deepEqual(frames[2].explanation, ['atual agora aponta para o nó 2.']);
    assert.ok(!frames[2].explanation.join(' ').includes('valor mudou'));
    assert.match(frames[3].explanation.join(' '), /lista\.valor mudou de 1 para 100/);
  });

  it('o nó a que só um campo leva (p.topo) também dá nome ao lugar, e a mudança é contada uma vez', async () => {
    const c = `${LISTA}typedef struct {\n  No *topo;\n  int tamanho;\n} Pilha;\nint main(void) {\n  Pilha p = monta();\n  No *atual = p.topo;\n  int *valor = &atual->valor;\n  atual = atual->prox;\n  *valor = 100;\n  valor = &atual->prox->valor;\n  return 0;\n}\n`;
    const at = (line: number, atual: number, valor: string, first: number): Stop => [
      [{ fn: 'main', line, vars: { p: ['Pilha', { topo: ['No *', hex(N[0])], tamanho: ['int', '3'] }, 0x5ffe40], atual: ['No *', hex(atual)], valor: ['int *', valor] } }],
      { heap: nodes(first, 2, 3), sizes },
    ];
    const { frames, evaluated } = await walk(c, [at(12, N[0], '0x1', 1), at(13, N[0], hex(N[0]), 1), at(14, N[1], hex(N[0]), 1), at(15, N[1], hex(N[0]), 100), at(16, N[1], hex(N[2]), 100)]);
    assert.equal(frames[1].explanation[0], 'valor foi criada valendo &atual->valor.');
    assert.deepEqual(frames[2].explanation, ['atual agora aponta para o nó 2.']);
    assert.equal(seen(frames[2].snapshot).valor, '&p.topo->valor');
    assert.match(frames[3].explanation.join(' '), /^p\.topo\.valor mudou de 1 para 100/);
    assert.ok(!frames[3].explanation.join(' ').includes('*valor mudou'), frames[3].explanation.join(' '));
    assert.equal(seen(frames[4].snapshot).valor, '&atual->prox->valor', evaluated[4].join(' | '));
  });

  it('troca(p.itens, 0, 2): o array que mora no struct aparece inteiro', async () => {
    const c = 'typedef struct {\n  int tamanho;\n  int itens[4];\n} Vetor;\nvoid troca(int v[], int i, int j) {\n  int t = v[i];\n  v[i] = v[j];\n  v[j] = t;\n}\nint main(void) {\n  Vetor p = {3, {1, 2, 3}};\n  troca(p.itens, 0, 2);\n  return 0;\n}\n';
    const P = 0x5ffdc0;
    const stop = (line: number, itens: string): Stop => [[{ fn: 'troca', line, vars: { v: ['int *', hex(P + 4)], i: ['int', '0'], j: ['int', '2'], t: ['int', '1'] } }, { fn: 'main', line: 12, vars: { p: ['Vetor', { tamanho: ['int', '3'], itens: ['int [4]', itens] }, P] } }], { sizes: { Vetor: 20 } }];
    const { frames } = await walk(c, [stop(6, '1,2,3,0'), stop(7, '1,2,3,0'), stop(8, '3,2,3,0'), stop(9, '3,2,1,0')]);
    assert.deepEqual(seen(frames[0].snapshot).v, ['1', '2', '3', '0']);
    assert.equal(frames[2].explanation[0], 'v[0] mudou de 1 para 3.');
    assert.match(frames[3].explanation[0], /^v\[0\] e v\[2\] terminaram de trocar de lugar\./);
  });

  it('Ponto *centro = &c.centro: o objeto é o de dentro do c, e não um novo', async () => {
    const c = 'typedef struct {\n  float x, y;\n} Ponto;\ntypedef struct {\n  float raio;\n  Ponto centro;\n} Circulo;\nint main(void) {\n  Circulo c = {3, {1, 2}};\n  Ponto *centro = &c.centro;\n  centro->y = 9;\n  return 0;\n}\n';
    const C = 0x5ffdd0;
    const at = (line: number, y: string, centro: string): Stop => [[{ fn: 'main', line, vars: { c: ['Circulo', { raio: ['float', '3'], centro: ['Ponto', { x: ['float', '1'], y: ['float', y] }] }, C], centro: ['Ponto *', centro] } }], { sizes }];
    const { frames, snapshots } = await walk(c, [at(10, '2', '0x1'), at(11, '2', hex(C + 4)), at(12, '9', hex(C + 4))]);
    assert.equal(snapshots[1].heap?.length, 2, JSON.stringify(snapshots[1].heap));
    assert.equal(frames[1].explanation[0], 'centro agora aponta para c.centro.');
    assert.equal(frames[2].explanation[0], 'c.centro.y mudou de 2 para 9, porque *centro é c.centro.');
  });

  it('sem nome para o lugar, o endereço, e ainda assim o que há nele', async () => {
    const c = `${LISTA}void poe(No **l, No *novo) {\n  *l = novo;\n}\nint main(void) {\n  poe(acha(), cria(1));\n  return 0;\n}\n`;
    const poe = (line: number, dentro: string): Stop => [[{ fn: 'poe', line, vars: { l: ['No **', '0x700000'], novo: ['No *', hex(N[0])] } }, { fn: 'main', line: 9, vars: {} }], { heap: { ...nodes(1), 0x700000: ['No *', dentro] }, sizes }];
    const { frames } = await walk(c, [poe(6, '0x0'), poe(7, hex(N[0]))]);
    assert.deepEqual(seen(frames[0].snapshot), { l: '0x700000', '*l': null, novo: { No: { valor: '1', prox: '0x0' } } });
    assert.equal(frames[1].explanation[0], '*l aponta para o mesmo objeto que novo: não é uma cópia. Mudar o objeto por um muda para o outro.');
  });

  it('o lixo de um ponteiro que ainda não recebeu valor não dá nome a nada', async () => {
    const c = `${LISTA}void soma(int *x) {\n  *x += 1;\n}\nint main(void) {\n  int *n = malloc(sizeof(int));\n  soma(n);\n  No *depois = cria(1);\n  return 0;\n}\n`;
    const soma: Stop = [[{ fn: 'soma', line: 6, vars: { x: ['int *', hex(N[0])] } }, { fn: 'main', line: 10, vars: { n: ['int *', hex(N[0])], depois: ['No *', hex(N[0])] } }], { heap: { [N[0]]: ['int', '5'] }, sizes }];
    const { snapshots } = await walk(c, [soma]);
    assert.equal(seen(snapshots[0]).x, hex(N[0]));
  });
});
