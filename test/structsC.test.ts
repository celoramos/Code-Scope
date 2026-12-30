import * as assert from 'node:assert/strict';
import { seen } from './debuggerFalso';
import { hex, last, story, walk, type Call, type Fields, type Memory, type Stop } from './gdbMemoria';

/*
 * Struct e classe do C e do C++. O gdb escreve o tipo como o código: "Lista" para o typedef de um ponteiro, "struct no *"
 * no campo de um No, "Lista::No *" para a struct de dentro da classe e "Pilha * const" para o this. Os formatos são do
 * cppdbg real com o gdb do w64devkit.
 */

const A = 0xb37340;
const B = 0xb37380;
const LIXO = '-1163005939';
const SOLTO = '0xbaadf00dbaadf00d';

describe('C: o struct com typedef', () => {
  const LISTA = `#include <stdlib.h>
typedef struct no {
  int valor;
  struct no *prox;
} No;
int main(void) {
  No *inicio = malloc(sizeof(No));
  inicio->valor = 1;
  inicio->prox = malloc(sizeof(No));
  inicio->prox->valor = 2;
  inicio->prox->prox = NULL;
  return 0;
}
`;
  const no = (valor: string, prox: string): Fields => ({ valor: ['int', valor], prox: ['struct no *', prox] });
  const at = (line: number, inicio: string, heap: Memory['heap'] = {}): Stop => [[{ fn: 'main', line, vars: { inicio: ['No *', inicio] } }], { heap }];

  it('a lista ligada do typedef struct no {...} No é uma lista só', async () => {
    const { frames, snapshots } = await walk(LISTA, [
      at(7, '0x10'),
      at(8, hex(A), { [A]: no(LIXO, SOLTO) }),
      at(9, hex(A), { [A]: no('1', SOLTO) }),
      at(10, hex(A), { [A]: no('1', hex(B)), [B]: no(LIXO, SOLTO) }),
      at(11, hex(A), { [A]: no('1', hex(B)), [B]: no('2', SOLTO) }),
      at(12, hex(A), { [A]: no('1', hex(B)), [B]: no('2', '0x0') }),
    ]);
    assert.deepEqual(snapshots.at(-1)?.heap?.map((o) => o.type), ['No', 'No']);
    assert.deepEqual(frames.at(-1)?.heap.lists.map((l) => l.nodes.map((n) => n.value)), [['1', '2']]);
    assert.match(frames[2].explanation[0], /^inicio\.valor mudou de -1163005939 para 1\.$/);
    assert.deepEqual(frames[5].explanation, ['inicio.prox.prox mudou de 0xbaadf00dbaadf00d para NULL.']);
  });

  const TIPOS = `typedef struct no {
  int valor;
  struct no *prox;
} No;
typedef No *Lista;
typedef int Elemento;
typedef char Nome[8];
void insere(Lista *l, Elemento e) {
  Lista novo = malloc(sizeof(No));
  novo->valor = e;
  novo->prox = *l;
  *l = novo;
}
int main(void) {
  Lista lista = NULL;
  Elemento e = 5;
  Nome nome = "Bia";
  insere(&lista, e);
  insere(&lista, 6);
  lista = NULL;
  return 0;
}
`;
  const types = { Lista: 'No *', Elemento: 'int', Nome: 'char [8]' };
  const LISTA_EM = 0x5ffe58;
  const texto = "66 'B',105 'i',97 'a',0 '\\000',0 '\\000',0 '\\000',0 '\\000',0 '\\000'";

  it('o typedef de um ponteiro, de um número e de um texto aparece como o que ele é', async () => {
    const main = (line: number, lista: string, e = LIXO, heap: Memory['heap'] = {}): Stop => [[{ fn: 'main', line, vars: { lista: ['Lista', lista, LISTA_EM], e: ['Elemento', e], nome: ['Nome', texto] } }], { heap, types }];
    const { frames, snapshots } = await walk(TIPOS, [main(15, '0x10'), main(16, '0x0'), main(17, '0x0', '5'), main(18, '0x0', '5'), main(20, hex(A), '5', { [A]: no('6', '0x0') }), main(21, '0x0', '5')]);
    assert.deepEqual(frames[1].explanation, ['lista foi criada valendo NULL.']);
    assert.deepEqual(frames[2].explanation, ['e foi criada valendo 5.']);
    // Igual ao char nome[8].
    assert.deepEqual(frames[3].explanation, ['O array nome foi criado com 8 posições.']);
    assert.deepEqual(seen(snapshots[4]), { lista: { No: { valor: '6', prox: '0x0' } }, e: 5, nome: ["'B'", "'i'", "'a'", ...Array<string>(5).fill("'\\0'")] });
    assert.deepEqual(frames[5].explanation, ['lista agora não aponta para nenhum objeto.']);
  });

  it('Lista *l é um ponteiro para a lista de quem chamou', async () => {
    const calls = (line: number, novo: string, lista = '0x0'): Call[] => [
      { fn: 'insere', line, vars: { l: ['Lista *', hex(LISTA_EM)], e: ['Elemento', '5'], novo: ['Lista', novo] } },
      { fn: 'main', line: 18, vars: { lista: ['Lista', lista, LISTA_EM], e: ['Elemento', '5'], nome: ['Nome', texto] } },
    ];
    const lines = await story(TIPOS, [
      [calls(9, '0x10'), { types }],
      [calls(10, hex(A)), { types, heap: { [A]: no(LIXO, SOLTO) } }],
      [calls(11, hex(A)), { types, heap: { [A]: no('5', SOLTO) } }],
      [calls(12, hex(A)), { types, heap: { [A]: no('5', '0x0') } }],
      [calls(13, hex(A), hex(A)), { types, heap: { [A]: no('5', '0x0') } }],
    ]);
    assert.deepEqual(lines, [
      'Um objeto No novo foi criado, e novo aponta para ele.',
      'novo.valor mudou de -1163005939 para 5.',
      'novo.prox mudou de 0xbaadf00dbaadf00d para NULL.',
      '*l aponta para o mesmo objeto que novo: não é uma cópia. Mudar o objeto por um muda para o outro.',
    ]);
  });

  it('o typedef que está no .h, e no .h que ele inclui', async () => {
    const main = '#include <stdio.h>\n#include "lista.h"\nint main(void) {\n  Lista lista = cria();\n  Elemento e = 3;\n  return 0;\n}\n';
    const others = { '/c/lista.h': '#include "../base/tipos.h"\ntypedef struct no {\n  Elemento valor;\n  struct no *prox;\n} No;\ntypedef No *Lista;\n', '/base/tipos.h': 'typedef int Elemento;\n' };
    const { snapshots } = await walk(main, [[[{ fn: 'main', line: 6, vars: { lista: ['Lista', hex(A)], e: ['Elemento', '3'] } }], { types, heap: { [A]: { valor: ['Elemento', '7'], prox: ['struct no *', '0x0'] } } }]], { others });
    assert.deepEqual(seen(snapshots[0]), { lista: { No: { valor: '7', prox: '0x0' } }, e: 3 });
  });

  it('typedef struct {...} Pilha, *PPilha: os dois nomes são o mesmo struct', async () => {
    const c = 'typedef struct {\n  int topo;\n} Pilha, *PPilha;\nvoid zera(PPilha p) {\n  p->topo = 0;\n}\n';
    const frame = await last(c, [[[{ fn: 'zera', line: 6, vars: { p: ['PPilha', hex(A)] } }], { types: { PPilha: 'Pilha *' }, heap: { [A]: { topo: ['int', '0'] } } }]]);
    assert.deepEqual(seen(frame.snapshot), { p: { Pilha: { topo: '0' } } });
  });
});

describe('C++: classes', () => {
  const LISTA = `#include <string>
class Lista {
  struct No {
    int valor;
    No *prox;
  };
  No *inicio = nullptr;
  int tamanho = 0;
 public:
  void insere(int v) {
    No *novo = new No;
    novo->valor = v;
    novo->prox = inicio;
    inicio = novo;
    tamanho++;
  }
  bool contem(int v) const {
    for (const No *p = inicio; p; p = p->prox)
      if (p->valor == v) return true;
    return false;
  }
};
int main() {
  Lista lista;
  lista.insere(1);
  lista.insere(2);
  return 0;
}
`;
  const L = 0x5ffdb0;
  const no = (valor: string, prox: string): Fields => ({ valor: ['int', valor], prox: ['Lista::No *', prox] });

  it('dentro do método, o this e a struct de dentro da classe são desenhados', async () => {
    const calls = (line: number, novo: string, inicio = '0x0', tamanho = '0'): Call[] => {
      const campos: Fields = { inicio: ['Lista::No *', inicio], tamanho: ['int', tamanho] };
      return [
        { fn: 'Lista::insere(Lista * const this, int v)', line, vars: { this: ['Lista * const', hex(L)], v: ['int', '1'], novo: ['Lista::No *', novo] } },
        { fn: 'main', line: 25, vars: { lista: ['Lista', campos, L] } },
      ];
    };
    const { frames, snapshots } = await walk(
      LISTA,
      [
        [calls(11, '0x10')],
        [calls(12, hex(A)), { heap: { [A]: no(LIXO, SOLTO) } }],
        [calls(13, hex(A)), { heap: { [A]: no('1', SOLTO) } }],
        [calls(14, hex(A)), { heap: { [A]: no('1', '0x0') } }],
        [calls(15, hex(A), hex(A)), { heap: { [A]: no('1', '0x0') } }],
        [calls(16, hex(A), hex(A), '1'), { heap: { [A]: no('1', '0x0') } }],
      ],
      { file: '/c/a.cpp' },
    );
    assert.deepEqual(
      frames.slice(1).map((f) => f.explanation.join(' ')),
      [
        'Um objeto No novo foi criado, e novo aponta para ele.',
        'novo.valor mudou de -1163005939 para 1.',
        'novo.prox mudou de 0xbaadf00dbaadf00d para nullptr.',
        'this.inicio agora aponta para o objeto No (1).',
        'this.tamanho mudou de 0 para 1.',
      ],
    );
    assert.deepEqual(seen(snapshots[5]), { this: { Lista: { inicio: 'No', tamanho: '1' } }, v: 1, novo: { No: { valor: '1', prox: '0x0' } } });
  });

  it('const Lista::No *p anda na lista, que continua sendo uma só', async () => {
    const heap = { [A]: no('2', hex(B)), [B]: no('1', '0x0') };
    const calls = (line: number, p: string): Call[] => [{ fn: 'Lista::contem(const Lista * const this, int v)', line, vars: { this: ['const Lista * const', hex(L)], v: ['int', '1'], p: ['const Lista::No *', p] } }];
    const { frames } = await walk(LISTA, [[calls(19, hex(A)), { heap: { ...heap, [L]: { inicio: ['Lista::No *', hex(A)], tamanho: ['int', '2'] } } }], [calls(19, hex(B)), { heap: { ...heap, [L]: { inicio: ['Lista::No *', hex(A)], tamanho: ['int', '2'] } } }]], { file: '/c/a.cpp' });
    assert.equal(frames[1].explanation[0], 'p agora aponta para o nó 1.');
    assert.deepEqual(frames[1].heap.lists.map((l) => l.nodes.map((n) => n.value)), [['2', '1']]);
  });

  it('a classe de um namespace e a de um template', async () => {
    const cpp = 'namespace escola {\nstruct Aluno {\n  int nota;\n};\n}\ntemplate <typename T>\nclass Pilha {\n  struct No {\n    T valor;\n    No *prox;\n  };\n  No *topo = nullptr;\n};\nint main() {\n  escola::Aluno ana;\n  escola::Aluno *pa = &ana;\n  Pilha<int> p;\n  return 0;\n}\n';
    const frame = await last(cpp, [[[{ fn: 'main', line: 18, vars: { ana: ['escola::Aluno', { nota: ['int', '10'] }, 0x5ffd80], pa: ['escola::Aluno *', '0x5ffd80'], p: ['Pilha<int>', { topo: ['Pilha<int>::No *', hex(A)] }, 0x5ffd70] } }], { heap: { [A]: { valor: ['int', '3'], prox: ['Pilha<int>::No *', '0x0'] } } }]], '/c/a.cpp');
    assert.deepEqual(seen(frame.snapshot), { ana: { Aluno: { nota: '10' } }, pa: { Aluno: { nota: '10' } }, p: { Pilha: { topo: 'No' } } });
  });

  it('o objeto da biblioteca continua fora do desenho', async () => {
    const cpp = 'struct pair {\n  int a;\n};\nint main() {\n  std::pair<int, int> p(1, 2);\n  return 0;\n}\n';
    const frame = await last(cpp, [[[{ fn: 'main', line: 6, vars: { p: ['std::pair<int, int>', { first: ['int', '1'], second: ['int', '2'] }, 0x5ffd80] } }]]], '/c/a.cpp');
    assert.deepEqual(seen(frame.snapshot), {});
  });
});

describe('C++: herança', () => {
  const BICHOS = `class Animal {
 public:
  int idade = 1;
  virtual void fala() {}
};
class Cachorro : public Animal {
 public:
  int truques = 0;
  void ensina() { truques++; }
};
int main() {
  Cachorro *c = new Cachorro();
  Animal *a = c;
  c->idade = 2;
  c->ensina();
  return 0;
}
`;
  const bicho = (idade: string, truques: string): Fields => ({ 'Animal (base)': ['Animal', { idade: ['int', idade] }], truques: ['int', truques] });

  it('os campos da classe de cima são campos do objeto', async () => {
    const at = (line: number, c: string, heap: Memory['heap'] = {}): Stop => [[{ fn: 'main', line, vars: { c: ['Cachorro *', c], a: ['Animal *', '0x10'] } }], { heap }];
    const { snapshots, frames } = await walk(BICHOS, [at(12, '0x10'), at(13, hex(A), { [A]: bicho('1', '0') })], { file: '/c/a.cpp' });
    assert.deepEqual(seen(snapshots[1]), { c: { Cachorro: { idade: '1', truques: '0' } } });
    assert.deepEqual(frames[1].explanation, ['Um objeto Cachorro novo foi criado, e c aponta para ele.']);
  });

  it('o ponteiro para a classe de cima aponta para o mesmo objeto, com todos os campos, em qualquer ordem', async () => {
    // Pelo Animal *, o gdb só mostra os campos de Animal.
    const visto = (line: number, a: string, order: 'c' | 'a', idade = '1'): Stop => {
      const c = ['Cachorro *', hex(A)] as [string, string];
      const base = ['Animal *', a] as [string, string];
      return [[{ fn: 'main', line, vars: order === 'c' ? { c, a: base } : { a: base, c } }], { heap: { [A]: bicho(idade, '0') }, seenAs: { 'Animal *': { [A]: { idade: ['int', idade] } } } }];
    };
    for (const order of ['c', 'a'] as const) {
      const { snapshots, frames } = await walk(BICHOS, [visto(13, '0x10', order), visto(14, hex(A), order), visto(15, hex(A), order, '2')], { file: '/c/a.cpp' });
      assert.equal(snapshots[2].heap?.length, 1, order);
      assert.deepEqual(seen(snapshots[2]), { c: { Cachorro: { idade: '2', truques: '0' } }, a: { Cachorro: { idade: '2', truques: '0' } } }, order);
      assert.match(frames[1].explanation.join(' '), /^a aponta para o mesmo objeto que c: não é uma cópia\./, order);
      assert.equal(frames[2].explanation.length, 1, order);
    }
  });

  it('o objeto que aparece inteiro não ganhou campos', async () => {
    const cpp = BICHOS.replace('Cachorro *c = new Cachorro();\n  Animal *a = c;', 'Animal *a = new Cachorro();\n  Cachorro *c = static_cast<Cachorro *>(a);');
    const at = (line: number, c: string): Stop => [[{ fn: 'main', line, vars: { a: ['Animal *', hex(A)], c: ['Cachorro *', c] } }], { heap: { [A]: bicho('1', '0') }, seenAs: { 'Animal *': { [A]: { idade: ['int', '1'] } } } }];
    const { frames } = await walk(cpp, [at(13, '0x10'), at(14, hex(A))], { file: '/c/a.cpp' });
    assert.deepEqual(frames[1].explanation, ['c aponta para o mesmo objeto que a: não é uma cópia. Mudar o objeto por um muda para o outro.']);
  });

  it('pelo ponteiro da classe de cima, o painel mostra a classe que o new criou', async () => {
    const cpp = BICHOS.replace('Cachorro *c = new Cachorro();\n  Animal *a = c;', 'Animal *a = new Cachorro();\n  Animal *b = new Animal();');
    const animal: Fields = { idade: ['int', '1'] };
    const at = (line: number, a: string, b: string): Stop => [
      [{ fn: 'main', line, vars: { a: ['Animal *', a], b: ['Animal *', b] } }],
      {
        heap: { [A]: bicho('1', '0'), [B]: animal },
        seenAs: { 'Animal *': { [A]: animal } },
        ask: { '*(void **)a': ['void *', '0x7ff744329220 <vtable for Cachorro+16>'], '(Cachorro *)a': ['Cachorro *', hex(A)], '*(void **)b': ['void *', '0x7ff744329240 <vtable for Animal+16>'] },
      },
    ];
    const { frames, snapshots } = await walk(cpp, [at(12, '0x10', '0x10'), at(13, hex(A), '0x10'), at(14, hex(A), hex(B))], { file: '/c/a.cpp' });
    assert.deepEqual(frames[1].explanation, ['Um objeto Cachorro novo foi criado, e a aponta para ele.']);
    assert.deepEqual(frames[2].explanation, ['Um objeto Animal novo foi criado, e b aponta para ele.']);
    assert.deepEqual(seen(snapshots[2]), { a: { Cachorro: { idade: '1', truques: '0' } }, b: { Animal: { idade: '1' } } });
  });

  it('só a classe que tem filhas leva a pergunta', async () => {
    const { evaluated } = await walk(BICHOS, [[[{ fn: 'main', line: 14, vars: { c: ['Cachorro *', hex(A)] } }], { heap: { [A]: bicho('1', '0') } }]], { file: '/c/a.cpp' });
    assert.deepEqual(evaluated[0].filter((e) => e.startsWith('*(void')), []);
  });

  it('um struct e o primeiro campo dele moram no mesmo endereço, e são dois objetos', async () => {
    const c = 'typedef struct { int potencia; } Motor;\ntypedef struct { Motor motor; int ano; } Carro;\nvoid liga(Carro *carro, Motor *m) {\n  m->potencia = 1;\n}\n';
    const motor: Fields = { potencia: ['int', '90'] };
    const frame = await last(c, [[[{ fn: 'liga', line: 4, vars: { carro: ['Carro *', hex(A)], m: ['Motor *', hex(A)] } }], { heap: { [A]: { motor: ['Motor', motor], ano: ['int', '2020'] } }, seenAs: { 'Motor *': { [A]: motor } } }]]);
    assert.deepEqual(seen(frame.snapshot), { carro: { Carro: { motor: 'Motor', ano: '2020' } }, m: { Motor: { potencia: '90' } } });
  });
});

describe('C: struct guardado na própria variável', () => {
  const CX = 0x5ffd9c;
  const CAIXA = `typedef struct {
  int v;
} Caixa;
void aumenta(Caixa *c) {
  c->v++;
}
int main(void) {
  Caixa cx = {8};
  Caixa *p = &cx;
  p->v = 9;
  Caixa copia = *p;
  aumenta(&cx);
  return 0;
}
`;
  const caixa = (v: string): Fields => ({ v: ['int', v] });
  const main = (line: number, cx: string, p: string, copia = LIXO): Call => ({ fn: 'main', line, vars: { cx: ['Caixa', caixa(cx), CX], p: ['Caixa *', p], copia: ['Caixa', caixa(copia), CX - 16] } });

  it('o ponteiro para o struct aponta para ele, e não para outro objeto', async () => {
    const { frames, snapshots } = await walk(CAIXA, [[[main(8, LIXO, '0x10')]], [[main(9, '8', '0x10')]], [[main(10, '8', hex(CX))]], [[main(11, '9', hex(CX))]], [[main(12, '9', hex(CX), '9')]]]);
    assert.deepEqual(
      frames.slice(1).map((f) => f.explanation.join(' ')),
      ['Um objeto Caixa novo foi criado, e mora na própria variável cx.', 'p agora aponta para cx.', 'cx.v mudou de 8 para 9, porque *p é cx.', 'Um objeto Caixa novo foi criado, e mora na própria variável copia.'],
    );
    assert.equal(snapshots[4].heap?.length, 2);
  });

  it('na função que recebeu o endereço, é o mesmo objeto de quem chamou', async () => {
    const dentro = (line: number, v: string): Stop => [[{ fn: 'aumenta', line, vars: { c: ['Caixa *', hex(CX)] } }, main(12, v, hex(CX), '9')]];
    const { frames, snapshots } = await walk(CAIXA, [[[main(12, '9', hex(CX), '9')]], dentro(5, '9'), dentro(6, '10'), [[main(13, '10', hex(CX), '9')]]]);
    assert.deepEqual(frames[2].explanation, ['c.v mudou de 9 para 10.']);
    assert.equal(snapshots[2].heap?.[0].id, snapshots[3].refs?.find((r) => r.name === 'cx')?.ref);
    // O que mudou já foi contado lá dentro, como em toda linguagem.
    assert.deepEqual(frames[3].explanation, ['aumenta terminou. A chamada de main continua de onde parou.']);
  });

  it('a referência do C++ é outro nome da mesma variável', async () => {
    const cpp = 'struct Caixa {\n  int v;\n};\nint main() {\n  Caixa cx = {8};\n  Caixa &r = cx;\n  r.v = 9;\n  return 0;\n}\n';
    const at = (line: number, v: string): Stop => [[{ fn: 'main', line, vars: { cx: ['Caixa', caixa(v), CX], r: ['Caixa &', caixa(v), CX] } }]];
    const { frames, snapshots } = await walk(cpp, [at(6, '8'), at(7, '8'), at(8, '9')], { file: '/c/a.cpp' });
    assert.deepEqual(frames[1].explanation, ['r é outro nome de cx: não é uma cópia. O que muda em um muda no outro.']);
    assert.deepEqual(frames[2].explanation, ['cx.v mudou de 8 para 9, porque r é cx.']);
    assert.equal(snapshots[2].heap?.length, 1);
  });

  it('nós guardados em variáveis formam uma lista', async () => {
    const c = 'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\nint main(void) {\n  No b = {2, NULL};\n  No a = {1, &b};\n  return 0;\n}\n';
    const frame = await last(c, [[[{ fn: 'main', line: 8, vars: { a: ['No', { valor: ['int', '1'], prox: ['struct no *', '0x5ffd90'] }, 0x5ffd80], b: ['No', { valor: ['int', '2'], prox: ['struct no *', '0x0'] }, 0x5ffd90] } }]]]);
    assert.deepEqual(frame.heap.lists.map((l) => l.nodes.map((n) => n.value)), [['1', '2']]);
    assert.equal(frame.snapshot.heap?.length, 2);
  });

  const TURMA = `typedef struct {
  int nota;
} Aluno;
int main(void) {
  Aluno turma[2] = {{7}, {8}};
  Aluno *p;
  for (p = turma; p < turma + 2; p++)
    p->nota++;
  return 0;
}
`;
  const T = 0x5ffd00;
  const turma = (line: number, p: string, ...notas: string[]): Stop => [
    [{ fn: 'main', line, vars: { turma: ['Aluno [2]', '', T], p: ['Aluno *', p] } }],
    { sizes: { Aluno: 4 }, structs: { [T]: { type: 'Aluno', items: notas.map((n) => ({ nota: ['int', n] })) } } },
  ];

  it('o ponteiro que anda num array de structs diz a posição', async () => {
    const { frames, snapshots } = await walk(TURMA, [turma(7, '0x10', '7', '8'), turma(8, hex(T), '7', '8'), turma(7, hex(T), '8', '8'), turma(8, hex(T + 4), '8', '8'), turma(7, hex(T + 4), '8', '9'), turma(9, hex(T + 8), '8', '9')]);
    assert.equal(frames[1].explanation[0], 'p agora aponta para turma[0] (7).');
    assert.match(frames[2].explanation.join(' '), /^turma\[0\]\.nota mudou de 7 para 8, porque \*p é turma\[0\]\./);
    assert.equal(frames[3].explanation[0], 'p agora aponta para turma[1] (8).');
    // Logo depois do fim não mora aluno nenhum.
    assert.deepEqual(snapshots[5].refs, undefined);
    assert.equal(snapshots[5].scalars?.find((v) => v.name === 'p')?.value, '&turma[2]');
  });
});
