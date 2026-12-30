import * as assert from 'node:assert/strict';
import { seen } from './debuggerFalso';
import { hex, story, walk, type Call, type Fields, type Memory, type Stop, type Var } from './gdbMemoria';

/*
 * Depois do free e do delete, o ponteiro continua com o endereço, e o que está lá é lixo. O debugger mostra o lixo como se
 * fosse o valor: "lista.valor mudou de 10 para 12678336". O painel conta que a memória foi liberada, e não segue o ponteiro.
 */

const [A, B, C] = [0xb37340, 0xb37380, 0xb373c0];
const LIXO = '11034800';
const SOLTO = '0xfeeefeeefeeefeee';
const liberada = (name: string, ...others: string[]) =>
  others.length === 0
    ? `A memória para onde ${name} apontava foi liberada: ${name} ainda guarda o endereço, mas o que estava lá não vale mais.`
    : `A memória para onde ${[name, ...others.slice(0, -1)].join(', ')} e ${others.at(-1)} apontavam foi liberada: eles ainda guardam o endereço, mas o que estava lá não vale mais.`;

const no = (valor: string, prox: string): Fields => ({ valor: ['int', valor], prox: ['struct no *', prox] });
const lixo = no(LIXO, SOLTO);
/** A lista 10, 20, 30, e a mesma memória depois de liberada. */
const lista = { [A]: no('10', hex(B)), [B]: no('20', hex(C)), [C]: no('30', '0x0') };
const nada = { [A]: lixo, [B]: lixo, [C]: lixo };
const NO = 'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\n';

/** Uma parada no main, que vem depois de NO: line conta a partir da linha seguinte. */
const main = (line: number, vars: Record<string, Var>, memory: Memory = {}): Stop => [[{ fn: 'main', line: line + 4, vars }], memory];
const no1 = (address: number | string): Var => ['No *', typeof address === 'string' ? address : hex(address)];

describe('C: a memória liberada', () => {
  it('num ponteiro para um número, o valor some e o endereço fica', async () => {
    const c = 'int main(void) {\n  int *um = malloc(sizeof(int));\n  *um = 5;\n  free(um);\n  um = NULL;\n  return 0;\n}\n';
    const at = (line: number, um: string, valor: string): Stop => [[{ fn: 'main', line, vars: { um: ['int *', um] } }], { heap: { [A]: ['int', valor] } }];
    assert.deepEqual(await story(c, [at(3, hex(A), '-7'), at(4, hex(A), '5'), at(5, hex(A), LIXO), at(6, '0x0', LIXO)]), ['*um mudou de -7 para 5.', liberada('um'), `um mudou de ${hex(A)} para NULL.`]);
  });

  it('num array do malloc, os itens somem e o endereço fica', async () => {
    const c = 'int main(void) {\n  int n = 2;\n  int *v = malloc(n * sizeof(int));\n  v[0] = 1;\n  v[1] = 2;\n  free(v);\n  return 0;\n}\n';
    const at = (line: number, a: string, b: string): Stop => [[{ fn: 'main', line, vars: { n: ['int', '2'], v: ['int *', hex(A)] } }], { heap: { [A]: ['int', a], [A + 4]: ['int', b] } }];
    const { frames, snapshots } = await walk(c, [at(6, '1', '2'), at(7, LIXO, '0')]);
    assert.deepEqual(frames[1].explanation, [liberada('v')]);
    assert.deepEqual(seen(snapshots[1]), { n: 2, v: hex(A) });
  });

  it('num texto e no que um campo guarda', async () => {
    const c = 'typedef struct {\n  char *nome;\n  int *notas;\n} Aluno;\nint main(void) {\n  char *texto = strdup("oi");\n  Aluno *a = cria();\n  free(texto);\n  free(a->nome);\n  free(a->notas);\n  free(a);\n  return 0;\n}\n';
    const at = (line: number, texto: string, nome: string, nota: string): Stop => [
      [{ fn: 'main', line, vars: { texto: ['char *', `${hex(A)} "${texto}"`], a: ['Aluno *', hex(B)] } }],
      { heap: { [B]: { nome: ['char *', `${hex(C)} "${nome}"`], notas: ['int *', '0x9000'] }, 0x9000: ['int', nota] }, ask: { 'a->nome': ['char *', `${hex(C)} "${nome}"`], 'a->notas': ['int *', '0x9000'] } },
    ];
    const { frames, snapshots } = await walk(c, [at(8, 'oi', 'ana', '9'), at(9, '@\\020', 'ana', '9'), at(10, '@\\020', '@\\020', '9'), at(11, '@\\020', '@\\020', LIXO)]);
    assert.deepEqual(frames.slice(1).map((f) => f.explanation), [[liberada('texto')], [liberada('a.nome')], [liberada('a.notas')]]);
    assert.deepEqual(seen(snapshots[3]), { texto: hex(A), a: { Aluno: { nome: hex(C), notas: '0x9000' } } });
  });

  it('num objeto, num campo e numa posição de array', async () => {
    const c = `${NO}int main(void) {\n  No *inicio = cria();\n  free(inicio->prox);\n  No *v[2] = {outro(), inicio};\n  free(v[0]);\n  free(inicio);\n  return 0;\n}\n`;
    const um = no('10', hex(B));
    const v = (a: number): Var => ['No *[2]', `${hex(a)},${hex(A)}`, 0x5ffd00];
    const { frames, snapshots } = await walk(c, [
      main(3, { inicio: no1(A) }, { heap: { [A]: um, [B]: no('20', '0x0') } }),
      main(4, { inicio: no1(A) }, { heap: { [A]: um, [B]: lixo } }),
      main(5, { inicio: no1(A), v: v(C) }, { heap: { [A]: um, [B]: lixo, [C]: no('30', '0x0') } }),
      main(6, { inicio: no1(A), v: v(C) }, { heap: { [A]: um, [B]: lixo, [C]: lixo } }),
      main(7, { inicio: no1(A), v: v(C) }, { heap: { [A]: lixo, [B]: lixo, [C]: lixo } }),
    ]);
    assert.deepEqual(frames[1].explanation, [liberada('inicio.prox')]);
    assert.deepEqual(seen(snapshots[1]), { inicio: { No: { valor: '10', prox: hex(B) } } });
    assert.deepEqual(frames[3].explanation, [liberada('v[0]')]);
    assert.deepEqual(frames[4].explanation, [liberada('inicio', 'v[1]')]);
    assert.deepEqual(seen(snapshots[4]), { inicio: hex(A), v: [hex(C), hex(A)] });
  });

  it('delete e delete[] do C++, com o construtor antes', async () => {
    const cpp = 'struct Caixa {\n  int v;\n};\nint main() {\n  Caixa *c = new Caixa{1};\n  delete c;\n  c = new Caixa{2};\n  return 0;\n}\n';
    const at = (line: number, v: string): Stop => [[{ fn: 'main', line, vars: { c: ['Caixa *', hex(A)] } }], { heap: { [A]: { v: ['int', v] } } }];
    const { frames, snapshots } = await walk(cpp, [at(6, '1'), at(7, LIXO), at(8, '2')], { file: '/c/a.cpp' });
    assert.deepEqual(frames[1].explanation, [liberada('c')]);
    // O new pode dar a mesma memória de novo, e aí ela vale.
    assert.deepEqual(seen(snapshots[2]), { c: { Caixa: { v: '2' } } });
    assert.match(frames[2].explanation.join(' '), /^Um objeto Caixa novo foi criado, e c aponta para ele\.$/);
  });

  it('a frase em inglês', async () => {
    const c = 'int main(void) {\n  int *um = malloc(sizeof(int)), *dois = um;\n  free(um);\n  return 0;\n}\n';
    const at = (line: number, vars: Record<string, Var>): Stop => [[{ fn: 'main', line, vars }], { heap: { [A]: ['int', '5'] } }];
    const um: Record<string, Var> = { um: ['int *', hex(A)] };
    const says = async (vars: Record<string, Var>) => (await walk(c, [at(3, vars), at(4, vars)], { language: 'en' })).frames[1].explanation;
    assert.deepEqual(await says(um), ["The memory um pointed to was freed: um still holds the address, but what was there can't be used any more."]);
    assert.deepEqual(await says({ ...um, dois: um.um }), ["The memory um and dois pointed to was freed: they still hold the address, but what was there can't be used any more."]);
  });

  it('o free no mesmo comando do que o ponteiro recebeu', async () => {
    const c = `${NO}int main(void) {\n  No *p = cria(), *aux = p;\n  aux = p->prox; p->prox = aux->prox; free(aux);\n  return 0;\n}\n`;
    const { frames, snapshots } = await walk(c, [main(3, { p: no1(A), aux: no1(A) }, { heap: lista }), main(4, { p: no1(A), aux: no1(B) }, { heap: { [A]: no('10', hex(C)), [B]: lixo, [C]: lista[C] } })]);
    assert.deepEqual(seen(snapshots[1]), { p: { No: { valor: '10', prox: 'No' } }, aux: hex(B) });
    assert.deepEqual(frames[1].explanation, [liberada('aux'), 'p.prox agora aponta para o nó 30.']);
  });

  const LIBERA: Record<string, string> = {
    'um laço com o próximo guardado': 'void libera(No *lista) {\n  No *atual = lista;\n  while (atual != NULL) {\n    No *prox = atual->prox;\n    free(atual);\n    atual = prox;\n  }\n}\n',
    'o próprio parâmetro anda': 'void libera(No *lista) {\n  No *aux;\n  while (lista) {\n    aux = lista;\n    lista = lista->prox;\n    free(aux);\n  }\n}\n',
    'um for': 'void libera(No *lista) {\n  No *prox;\n  for (No *p = lista; p != NULL; p = prox) {\n    prox = p->prox;\n    free(p);\n  }\n}\n',
    recursão: 'void libera(No *lista) {\n  if (lista == NULL) return;\n  libera(lista->prox);\n  free(lista);\n}\n',
    'uma função que chama outra': 'void solta(No *n) {\n  if (n != NULL) {\n    solta(n->prox);\n    free(n);\n  }\n}\nvoid libera(No *lista) {\n  printf("liberando\\n");\n  solta(lista);\n}\n',
  };
  for (const [como, libera] of Object.entries(LIBERA)) {
    it(`a função que libera a lista inteira: ${como}`, async () => {
      const c = `${NO}${libera}int main(void) {\n  No *lista = cria();\n  No *meio = lista->prox;\n  libera(lista);\n  lista = NULL;\n  return 0;\n}\n`;
      const line = c.split('\n').indexOf('  libera(lista);') + 1;
      const at = (n: number, heap: Memory['heap'], l = hex(A)): Stop => [[{ fn: 'main', line: n, vars: { lista: ['No *', l], meio: no1(B) } }], { heap }];
      const { frames, snapshots } = await walk(c, [at(line, lista), at(line + 1, nada), at(line + 2, nada, '0x0')]);
      assert.deepEqual(frames[1].explanation, [liberada('lista', 'meio')]);
      assert.deepEqual(seen(snapshots[1]), { lista: hex(A), meio: hex(B) });
      assert.deepEqual(frames[2].explanation, [`lista mudou de ${hex(A)} para NULL.`]);
    });
  }

  it('a lista dentro de um struct, e a árvore', async () => {
    const c = `${NO}typedef struct {\n  No *inicio;\n  int tamanho;\n} Lista;\nvoid libera(Lista *l) {\n  No *atual = l->inicio;\n  while (atual) {\n    No *prox = atual->prox;\n    free(atual);\n    atual = prox;\n  }\n}\nint main(void) {\n  Lista l = {cria(), 3};\n  libera(&l);\n  return 0;\n}\n`;
    const at = (line: number, heap: Memory['heap']): Stop => [[{ fn: 'main', line, vars: { l: ['Lista', { inicio: ['No *', hex(A)], tamanho: ['int', '3'] }, 0x5ffd00] } }], { heap }];
    const { frames, snapshots } = await walk(c, [at(19, lista), at(20, nada)]);
    assert.deepEqual(frames[1].explanation, [liberada('l.inicio')]);
    assert.deepEqual(seen(snapshots[1]), { l: { Lista: { inicio: hex(A), tamanho: '3' } } });

    const arvore = 'typedef struct arv {\n  int v;\n  struct arv *esq, *dir;\n} Arv;\nvoid libera(Arv *raiz) {\n  if (raiz) {\n    libera(raiz->esq);\n    libera(raiz->dir);\n    free(raiz);\n  }\n}\nint main(void) {\n  Arv *raiz = cria();\n  Arv *folha = raiz->dir;\n  libera(raiz);\n  return 0;\n}\n';
    const arv = (v: string, esq = '0x0', dir = '0x0'): Fields => ({ v: ['int', v], esq: ['struct arv *', esq], dir: ['struct arv *', dir] });
    const em = (line: number, heap: Memory['heap']): Stop => [[{ fn: 'main', line, vars: { raiz: ['Arv *', hex(A)], folha: ['Arv *', hex(C)] } }], { heap }];
    const lines = await story(arvore, [em(15, { [A]: arv('2', hex(B), hex(C)), [B]: arv('1'), [C]: arv('3') }), em(16, { [A]: arv(LIXO, SOLTO, SOLTO), [B]: arv(LIXO, SOLTO, SOLTO), [C]: arv(LIXO, SOLTO, SOLTO) })]);
    assert.deepEqual(lines, [liberada('raiz', 'folha')]);
  });

  it('quem libera pelo endereço do ponteiro, e quem libera só o primeiro', async () => {
    const c = `${NO}int vazia(No *l) {\n  return l == NULL;\n}\nvoid tira(No **lista) {\n  if (vazia(*lista)) return;\n  No *aux = *lista;\n  *lista = aux->prox;\n  free(aux);\n}\nint main(void) {\n  No *lista = cria();\n  No *primeiro = lista;\n  tira(&lista);\n  return 0;\n}\n`;
    const line = c.split('\n').indexOf('  tira(&lista);') + 1;
    const at = (n: number, l: number, heap: Memory['heap']): Stop => [[{ fn: 'main', line: n, vars: { lista: no1(l), primeiro: no1(A) } }], { heap }];
    const { frames, snapshots } = await walk(c, [at(line, A, lista), at(line + 1, B, { ...lista, [A]: lixo })]);
    assert.deepEqual(frames[1].explanation, [liberada('primeiro'), 'lista agora aponta para o nó 20.']);
    assert.deepEqual(seen(snapshots[1]).primeiro, hex(A));
  });

  it('a função que procura e tira um nó: ninguém sabe qual, e os outros continuam valendo', async () => {
    const c = `${NO}void tira(No *lista, int v) {\n  No *ant = lista;\n  while (ant->prox && ant->prox->valor != v) ant = ant->prox;\n  if (ant->prox) {\n    No *aux = ant->prox;\n    ant->prox = aux->prox;\n    free(aux);\n  }\n}\nint main(void) {\n  No *lista = cria();\n  tira(lista, 20);\n  return 0;\n}\n`;
    const line = c.split('\n').indexOf('  tira(lista, 20);') + 1;
    const at = (n: number, heap: Memory['heap']): Stop => [[{ fn: 'main', line: n, vars: { lista: no1(A) } }], { heap }];
    const { frames, snapshots } = await walk(c, [at(line, lista), at(line + 1, { [A]: no('10', hex(C)), [B]: lixo, [C]: lista[C] })]);
    assert.deepEqual(frames[1].explanation, ['lista.prox agora aponta para o nó 30.']);
    assert.equal(snapshots[1].freed, undefined);
  });

  it('a função que libera e pede memória de novo pode ter recebido a mesma', async () => {
    const c = `${NO}void refaz(No *lista) {\n  free(lista->prox);\n  lista->prox = malloc(sizeof(No));\n  lista->prox->valor = 7;\n  lista->prox->prox = NULL;\n}\nint main(void) {\n  No *lista = cria();\n  refaz(lista);\n  return 0;\n}\n`;
    const line = c.split('\n').indexOf('  refaz(lista);') + 1;
    const at = (n: number, valor: string): Stop => [[{ fn: 'main', line: n, vars: { lista: no1(A) } }], { heap: { [A]: no('10', hex(B)), [B]: no(valor, '0x0') } }];
    assert.deepEqual(await story(c, [at(line, '20'), at(line + 1, '7')]), ['lista.prox.valor mudou de 20 para 7.']);
  });

  it('a função que só mostra a lista não faz esquecer o que foi liberado', async () => {
    const c = `${NO}void imprime(No *l) {\n  while (l) {\n    printf("%d ", l->valor);\n    l = l->prox;\n  }\n}\nint main(void) {\n  No *a = cria(), *b = cria();\n  free(a);\n  imprime(b);\n  return 0;\n}\n`;
    const line = c.split('\n').indexOf('  free(a);') + 1;
    const at = (n: number, a: Fields): Stop => [[{ fn: 'main', line: n, vars: { a: no1(A), b: no1(C) } }], { heap: { [A]: a, [C]: lista[C] } }];
    const { snapshots } = await walk(c, [at(line, no('10', '0x0')), at(line + 1, lixo), at(line + 2, lixo)]);
    assert.equal(seen(snapshots[2]).a, hex(A));
  });

  it('dentro da função que libera, passo a passo, e na volta', async () => {
    const c = `${NO}void libera(No *lista) {\n  while (lista) {\n    No *aux = lista;\n    lista = lista->prox;\n    free(aux);\n  }\n}\nint main(void) {\n  No *l = cria();\n  libera(l);\n  return 0;\n}\n`;
    const fora: Call = { fn: 'main', line: 14, vars: { l: no1(A) } };
    const dentro = (line: number, lista: string, aux: string, heap: Memory['heap']): Stop => [[{ fn: 'libera', line, vars: { lista: ['No *', lista], aux: no1(aux) } }, fora], { heap }];
    const um = { [A]: no('10', '0x0') };
    const { frames } = await walk(c, [
      [[fora], { heap: um }],
      dentro(6, hex(A), '0x10', um),
      dentro(8, hex(A), hex(A), um),
      dentro(9, '0x0', hex(A), um),
      dentro(6, '0x0', hex(A), { [A]: lixo }),
      dentro(11, '0x0', '0x10', { [A]: lixo }),
      [[{ ...fora, line: 15 }], { heap: { [A]: lixo } }],
    ]);
    // Na linha do while, o aux da volta que passou já não existe.
    assert.deepEqual(frames[4].explanation, ['A memória para onde aux apontava foi liberada.', 'Fim de uma volta do laço: o programa voltou para a linha 6.', 'A condição da linha 6 vai dar falso: o laço termina.']);
    assert.deepEqual(frames[6].explanation, ['libera terminou. A chamada de main continua de onde parou.', liberada('l')]);
  });
});

/*
 * O debugger não diz o que uma função liberou: o painel lê o código dela. Aqui, l aponta para a lista 10, 20, 30, e cada
 * caso diz quais nós a linha libera. Na dúvida, nenhum: dizer que um nó bom foi liberado seria pior do que calar.
 */
describe('C: o que uma linha libera', () => {
  const NOMES: Record<string, string> = { [hex(A)]: '10', [hex(B)]: '20', [hex(C)]: '30', [hex(0x9000)]: 'ana', [hex(0x9100)]: 'bia' };
  const PILHA = `${NO}typedef struct {\n  No *topo;\n  int tamanho;\n} Pilha;\n`;

  /** Os nós liberados depois de um F10 na linha do main. */
  async function solta(functions: string, line: string, { types = NO, vars = {}, memory = { heap: lista }, file = '/c/a.c', others = {} as Record<string, string> } = {}): Promise<string[]> {
    const source = `${types}${functions}int main(void) {\n  No *l = cria();\n  ${line}\n  return 0;\n}\n`;
    const at = source.split('\n').indexOf('int main(void) {') + 3;
    const all: Record<string, Var> = { l: no1(A), ...vars };
    const { snapshots } = await walk(source, [[[{ fn: 'main', line: at, vars: all }], memory], [[{ fn: 'main', line: at + 1, vars: all }], memory]], { file, others });
    return (snapshots[1].freed ?? []).map((a) => NOMES[a] ?? a).sort();
  }

  const tudo = ['10', '20', '30'];

  it('só o primeiro, quando a função libera um nó', async () => {
    const pop = 'int pop(Pilha *p) {\n  if (vazia(p)) {\n    printf("vazia");\n    return -1;\n  }\n  No *aux = p->topo;\n  int v = aux->valor;\n  p->topo = aux->prox;\n  p->tamanho--;\n  free(aux);\n  return v;\n}\n';
    const p: Record<string, Var> = { p: ['Pilha', { topo: no1(A), tamanho: ['int', '3'] }, 0x5ffd00] };
    const VAZIAS = ['return p->topo == NULL;', 'return (p->topo == NULL);', 'return !p->topo;', 'return p->topo == NULL ? 1 : 0;', 'if (p->topo == NULL) {\n    return 1;\n  }\n  return 0;', 'if (p->topo == NULL) return true; else return false;'];
    for (const body of VAZIAS) assert.deepEqual(await solta(`int vazia(Pilha *p) {\n  ${body}\n}\n${pop}`, 'int v = pop(&p);', { types: PILHA, vars: p }), ['10'], body);
    // Uma pilha que só diz o tamanho: ninguém sabe se havia o que tirar.
    assert.deepEqual(await solta(`int vazia(Pilha *p) {\n  return p->tamanho == 0;\n}\n${pop}`, 'int v = pop(&p);', { types: PILHA, vars: p }), []);
  });

  it('nenhum, quando depende de outra coisa', async () => {
    const CASOS: Record<string, string> = {
      'recursão até o último': 'void f(No *l) {\n  if (l->prox->prox == NULL) {\n    free(l->prox);\n    l->prox = NULL;\n  } else {\n    f(l->prox);\n  }\n}\n',
      'anda até o último': 'void f(No *l) {\n  while (l->prox != NULL) l = l->prox;\n  free(l);\n}\n',
      'pergunta pelo valor': 'void f(No *l) {\n  if (l != NULL) {\n    if (l->valor == 7) free(l);\n  }\n}\n',
      'pergunta por outro ponteiro': 'No *fim;\nvoid f(No *l) {\n  if (fim != NULL) free(l);\n}\n',
      'sai quando há lista': 'void f(No *l) {\n  if (l != NULL) return;\n  free(l);\n}\n',
      'sai por outra razão': 'void f(No *l) {\n  if (l->valor > 5) return;\n  free(l);\n}\n',
      'procura num laço': 'void f(No *l) {\n  while (l) {\n    if (l->valor == 7) {\n      free(l);\n      break;\n    }\n    l = l->prox;\n  }\n}\n',
      'escolhe o ponteiro': 'void f(No *l) {\n  No *aux = l;\n  if (l->valor > 5) aux = l->prox;\n  free(aux);\n}\n',
      'num switch': 'void f(No *l) {\n  switch (l->valor) {\n    case 7: free(l); break;\n  }\n}\n',
      'duas funções com o mesmo nome': 'void f(No *l) {\n  free(l);\n}\nvoid f(int n) {\n}\n',
    };
    for (const [como, f] of Object.entries(CASOS)) assert.deepEqual(await solta(f, 'f(l);'), [], como);
  });

  it('o laço que pode parar no meio libera com certeza só o primeiro', async () => {
    assert.deepEqual(await solta('void f(No *l) {\n  while (l) {\n    No *prox = l->prox;\n    free(l);\n    if (prox->valor == 7) break;\n    l = prox;\n  }\n}\n', 'f(l);'), ['10']);
  });

  it('a lista inteira, de outros jeitos', async () => {
    const CASOS: Record<string, string> = {
      'do...while': 'void f(No *l) {\n  do {\n    No *aux = l;\n    l = l->prox;\n    free(aux);\n  } while (l != NULL);\n}\n',
      'sai se está vazia': 'void f(No *l) {\n  if (l == NULL) return;\n  while (l != NULL) {\n    No *aux = l->prox;\n    free(l);\n    l = aux;\n  }\n  printf("pronto");\n}\n',
      'recursão com o próximo guardado': 'void f(No *l) {\n  if (l == NULL) {\n    return;\n  }\n  No *prox = l->prox;\n  free(l);\n  f(prox);\n}\n',
      'o else da vazia': 'void f(No *l) {\n  if (l == NULL) printf("vazia");\n  else {\n    f(l->prox);\n    free(l);\n  }\n}\n',
    };
    for (const [como, f] of Object.entries(CASOS)) assert.deepEqual(await solta(f, 'f(l);'), tudo, como);
    assert.deepEqual(await solta('', 'while (l) { No *aux = l; l = l->prox; free(aux); }'), tudo, 'numa linha só');
    assert.deepEqual(await solta('void f(No **l) {\n  No *atual = *l;\n  while (atual != NULL) {\n    No *prox = atual->prox;\n    free(atual);\n    atual = prox;\n  }\n  *l = NULL;\n}\n', 'f(&l);'), tudo, 'pelo endereço');
    assert.deepEqual(await solta('void f(Pilha *p) {\n  while (p->topo != NULL) {\n    No *aux = p->topo;\n    p->topo = aux->prox;\n    free(aux);\n  }\n}\n', 'f(&p);', { types: PILHA, vars: { p: ['Pilha', { topo: no1(A), tamanho: ['int', '3'] }, 0x5ffd00] } }), tudo, 'pelo campo');
  });

  it('o que o nó guarda só quando também é liberado', async () => {
    const types = 'typedef struct {\n  char nome[8];\n} Aluno;\ntypedef struct no {\n  Aluno *aluno;\n  struct no *prox;\n} No;\n';
    const aluno = (nome: string): Fields => ({ nome: ['char [8]', nome.padEnd(8, ' ').split('').map((c) => `${c.charCodeAt(0)} '${c}'`).join(',')] });
    const item = (a: number, prox: string): Fields => ({ aluno: ['Aluno *', hex(a)], prox: ['struct no *', prox] });
    const memory = { heap: { [A]: item(0x9000, hex(B)), [B]: item(0x9100, '0x0'), 0x9000: aluno('ana'), 0x9100: aluno('bia') } };
    assert.deepEqual(await solta('void f(No *l) {\n  while (l) {\n    No *aux = l;\n    printf("%s", l->aluno->nome);\n    l = l->prox;\n    free(aux);\n  }\n}\n', 'f(l);', { types, memory }), ['10', '20']);
    assert.deepEqual(await solta('void f(No *l) {\n  while (l) {\n    No *aux = l->prox;\n    free(l->aluno);\n    free(l);\n    l = aux;\n  }\n}\n', 'f(l);', { types, memory }), ['10', '20', 'ana', 'bia']);
  });

  it('o array de ponteiros', async () => {
    const vars: Record<string, Var> = { v: ['No *[2]', `${hex(A)},${hex(C)}`, 0x5ffd00], i: ['int', '0'] };
    const cpp = '/c/a.cpp';
    assert.deepEqual(await solta('', 'for (int i = 0; i < 2; i++) delete v[i];', { vars, file: cpp }), ['10', '30']);
    assert.deepEqual(await solta('', 'for (No *p : v) delete p;', { vars, file: cpp }), ['10', '30']);
    assert.deepEqual(await solta('', 'delete v[1];', { vars, file: cpp }), ['30']);
    assert.deepEqual(await solta('', 'free(v[i]);', { vars }), ['10']);
    assert.deepEqual(await solta('void f(No **v, int n) {\n  int i;\n  for (i = 0; i < n; i++) {\n    free(v[i]);\n  }\n}\n', 'f(v, 2);', { vars }), ['10', '30']);
    // Do segundo em diante, ou só até um certo ponto.
    assert.deepEqual(await solta('', 'for (int i = 1; i < 2; i++) delete v[i];', { vars, file: cpp }), []);
    assert.deepEqual(await solta('', 'for (int i = 0; i < 2 && v[i]->valor < 7; i++) delete v[i];', { vars, file: cpp }), []);
  });

  it('um método que libera os nós da lista', async () => {
    const lista1 = 'struct No {\n  int valor;\n  No *prox;\n};\nclass Lista {\n  No *inicio = nullptr;\n  void solta(No *n) {\n    if (n == nullptr) return;\n    solta(n->prox);\n    delete n;\n  }\npublic:\n  void limpa();\n  void tira() {\n    No *aux = inicio;\n    inicio = inicio->prox;\n    delete aux;\n  }\n};\nvoid Lista::limpa() {\n  solta(inicio);\n  inicio = nullptr;\n}\n';
    const nos = (valor: string, prox: string): Fields => ({ valor: ['int', valor], prox: ['No *', prox] });
    const em = {
      types: lista1,
      vars: { x: ['Lista', { inicio: no1(A) }, 0x5ffd00], px: ['Lista *', '0x5ffd00'] } as Record<string, Var>,
      memory: { heap: { [A]: nos('10', hex(B)), [B]: nos('20', hex(C)), [C]: nos('30', '0x0') } },
      file: '/c/a.cpp',
    };
    assert.deepEqual(await solta('', 'x.limpa();', em), tudo);
    assert.deepEqual(await solta('', 'px->limpa();', em), tudo);
    assert.deepEqual(await solta('', 'x.tira();', em), ['10']);
  });

  it('a função que mora no .c do .h incluído', async () => {
    const others = { '/c/lista.h': `${NO}void f(No *l);\n`, '/c/lista.c': '#include "lista.h"\nvoid f(No *l) {\n  if (l) {\n    f(l->prox);\n    free(l);\n  }\n}\n' };
    assert.deepEqual(await solta('', 'f(l);', { types: '#include "lista.h"\n', others }), tudo);
  });

  it('o realloc que mudou de lugar libera o de antes', async () => {
    const c = 'int main(void) {\n  int n = 2;\n  int *v = malloc(n * sizeof(int));\n  int *w = v;\n  v = realloc(v, 4 * sizeof(int));\n  return 0;\n}\n';
    const at = (line: number, v: number): Stop => [[{ fn: 'main', line, vars: { n: ['int', '2'], v: ['int *', hex(v)], w: ['int *', hex(A)] } }], { heap: { [A]: ['int', '1'], [B]: ['int', '1'] } }];
    assert.deepEqual((await walk(c, [at(5, A), at(6, B)])).snapshots[1].freed, [hex(A)]);
    assert.equal((await walk(c, [at(5, A), at(6, A)])).snapshots[1].freed, undefined);
  });

  it('a memória dada de novo para um campo ou para uma posição volta a valer', async () => {
    const c = `${NO}int main(void) {\n  No *l = cria();\n  free(l->prox);\n  l->prox = malloc(sizeof(No));\n  return 0;\n}\n`;
    const at = (line: number, valor: string): Stop => main(line, { l: no1(A) }, { heap: { [A]: no('10', hex(B)), [B]: no(valor, '0x0') } });
    const { snapshots } = await walk(c, [at(3, '20'), at(4, LIXO), at(5, '7')]);
    assert.deepEqual(snapshots[1].freed, [hex(B)]);
    assert.equal(snapshots[2].freed, undefined);
    assert.deepEqual(seen(snapshots[2]), { l: { No: { valor: '10', prox: 'No' } } });
  });
});
