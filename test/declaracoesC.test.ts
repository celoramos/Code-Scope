import * as assert from 'node:assert/strict';
import { typedefs } from '../src/model/cTypes';
import { notYetDeclared } from '../src/model/declared';

/*
 * O gdb lista a variável desde a primeira linha do bloco, com o lixo que estava na memória. Ela só vale
 * depois que a declaração roda; a declarada sem valor (int temp;), depois que a primeira linha que a usa roda.
 */

const hidden = (source: string, line: number, names: string[], before: { line?: number; names?: string[] } = {}) =>
  [...notYetDeclared(source, line, names, before)].sort();

describe('C e C++: variável que ainda guarda lixo', () => {
  it('todos os nomes da declaração, e não só o primeiro', () => {
    const c = 'int main(void) {\n  int x = 7, y = dobro(x), *p = &x;\n  int v[3] = {1, 2, 3}, n = 3;\n  return 0;\n}\n';
    assert.deepEqual(hidden(c, 2, ['x', 'y', 'p', 'v', 'n']), ['n', 'p', 'v', 'x', 'y']);
    assert.deepEqual(hidden(c, 3, ['x', 'y', 'p', 'v', 'n']), ['n', 'v']);
    assert.deepEqual(hidden(c, 4, ['x', 'y', 'p', 'v', 'n']), []);
  });

  it('tipos do C++: templates, auto, construtor, chaves e desestruturação', () => {
    const cpp = [
      'int main() {',
      '  std::vector<std::pair<int, int>> pares = {{1, 2}};',
      '  map<string, vector<int>> grupos;',
      '  Gato g("Mia");',
      '  Ponto p1{1, 2}, p2;',
      '  auto [d, u] = pares[0];',
      '  const auto &[a, b] = pares[0];',
      '  unsigned long long total = 0;',
      '  unsigned x = 5;',
      '  int (*op)(int, int) = soma;',
      '  auto dobro = [&](int k) { return k * 2; };',
      '  int grande = 1\'000;',
      '  return 0;',
      '}',
    ].join('\n');
    const names = ['pares', 'grupos', 'g', 'p1', 'p2', 'd', 'u', 'a', 'b', 'total', 'x', 'op', 'dobro', 'grande'];
    assert.deepEqual(hidden(cpp, 2, names), [...names].sort());
    assert.deepEqual(hidden(cpp, 6, names), ['a', 'b', 'd', 'dobro', 'grande', 'op', 'total', 'u', 'x']);
    assert.deepEqual(hidden(cpp, 9, names), ['dobro', 'grande', 'op', 'x']);
    assert.deepEqual(hidden(cpp, 13, names), []);
  });

  it('o mesmo nome em dois blocos: vale o do bloco em que o programa está', () => {
    const c = 'void f(int n) {\n  if (n) {\n    int t = 1;\n    g(t);\n  } else {\n    h(n);\n    int t = 2;\n    g(t);\n  }\n}\n';
    assert.deepEqual(hidden(c, 4, ['n', 't']), []);
    assert.deepEqual(hidden(c, 6, ['n', 't']), ['t']);
    assert.deepEqual(hidden(c, 8, ['n', 't']), []);
  });

  it('new int[3]{...} e int z[3]{...} não são o começo de uma lambda', () => {
    const cpp = 'int main() {\n  int *w = new int[3]{1, 2, 3};\n  int z[3]{4, 5, 6};\n  int soma = 0;\n  int fim = 1;\n  return 0;\n}\n';
    assert.deepEqual(hidden(cpp, 2, ['w', 'z', 'soma', 'fim']), ['fim', 'soma', 'w', 'z']);
    assert.deepEqual(hidden(cpp, 3, ['w', 'z', 'soma', 'fim']), ['fim', 'soma', 'z']);
    assert.deepEqual(hidden(cpp, 4, ['w', 'z', 'soma', 'fim']), ['fim', 'soma']);
  });

  it('a lambda que o return devolve e a que recebe os números continuam sendo funções de dentro', () => {
    const cpp = 'auto conta(int n) {\n  return [=]() mutable {\n    int k = n;\n    return k;\n  };\n}\nint main() {\n  auto f = [](int a) {\n    int b = a;\n    return b;\n  };\n  return f(1);\n}\n';
    assert.deepEqual(hidden(cpp, 3, ['k']), ['k']);
    assert.deepEqual(hidden(cpp, 4, ['k']), []);
    assert.deepEqual(hidden(cpp, 9, ['b', 'f']), ['b']);
  });

  it('ponteiro para um método da classe', () => {
    const cpp = 'struct Pilha { void empilha(int x); };\nint main() {\n  void (Pilha::*metodo)(int) = &Pilha::empilha;\n  int n = 1;\n  return n;\n}\n';
    assert.deepEqual(hidden(cpp, 3, ['metodo', 'n']), ['metodo', 'n']);
    assert.deepEqual(hidden(cpp, 4, ['metodo', 'n']), ['n']);
  });

  it('no laço, a declarada no corpo some até a linha dela rodar de novo', () => {
    const c = 'void f(int n) {\n  while (n > 0) {\n    int d = n % 10;\n    n /= 10;\n  }\n}\n';
    assert.deepEqual(hidden(c, 3, ['n', 'd']), ['d']);
    assert.deepEqual(hidden(c, 4, ['n', 'd']), []);
  });

  it('método dentro da classe e função dentro de namespace', () => {
    const cpp = 'namespace x {\nclass Pilha {\n  int topo = 0;\n public:\n  int tira() {\n    if (topo == 0) return -1;\n    int v = itens[topo];\n    return v;\n  }\n};\n}\n';
    assert.deepEqual(hidden(cpp, 6, ['v', 'topo']), ['v']);
    assert.deepEqual(hidden(cpp, 8, ['v', 'topo']), []);
  });

  it('declarada sem valor: aparece depois que a primeira linha que a usa roda', () => {
    const c = 'void ordena(int v[], int n) {\n  int i, temp;\n  for (i = 0; i < n; i++) {\n    if (v[i] > v[i + 1]) {\n      temp = v[i];\n      v[i] = v[i + 1];\n    }\n  }\n}\n';
    const names = ['v', 'n', 'i', 'temp'];
    assert.deepEqual(hidden(c, 3, names, { line: 1, names: ['v', 'n'] }), ['i', 'temp']);
    assert.deepEqual(hidden(c, 4, names, { line: 3, names: ['v', 'n'] }), ['temp']);
    assert.deepEqual(hidden(c, 5, names, { line: 4, names: ['v', 'n', 'i'] }), ['temp']);
    assert.deepEqual(hidden(c, 6, names, { line: 5, names: ['v', 'n', 'i'] }), []);
    // De volta ao começo do laço, ela já tem valor.
    assert.deepEqual(hidden(c, 3, names, { line: 6, names: ['v', 'n', 'i', 'temp'] }), []);
    // A linha do laço acabou de rodar pela primeira vez, e o programa continua nela.
    assert.deepEqual(hidden(c, 3, names, { line: 3, names: ['v', 'n'] }), ['temp']);
  });

  it('declarada sem valor: scanf, array, struct e ponteiro também esperam', () => {
    const c = 'typedef struct { int a; } Par;\nint main(void) {\n  int n, v[5];\n  Par p;\n  struct No *atual;\n  scanf("%d", &n);\n  v[0] = n;\n  p.a = 1;\n  atual = NULL;\n  return 0;\n}\n';
    const names = ['n', 'v', 'p', 'atual'];
    assert.deepEqual(hidden(c, 6, names), ['atual', 'n', 'p', 'v']);
    assert.deepEqual(hidden(c, 8, names), ['atual', 'p']);
    assert.deepEqual(hidden(c, 10, names), []);
  });

  it('declarada sem valor com um tipo do typedef: ponteiro, número, texto e o struct que veio do .h', () => {
    const c = '#include "fila.h"\ntypedef struct no { int v; struct no *prox; } No, *Lista;\ntypedef int Elemento;\ntypedef char Nome[20];\nint main(void) {\n  Lista l;\n  Elemento e;\n  Nome nome;\n  Fila f;\n  l = NULL;\n  e = 1;\n  nome[0] = 0;\n  f.n = 2;\n  return 0;\n}\n';
    const names = ['l', 'e', 'nome', 'f'];
    const types = new Map([...typedefs('typedef struct { int n; } Fila;\n'), ...typedefs(c)]);
    assert.deepEqual([...notYetDeclared(c, 10, names, {}, types)].sort(), ['e', 'f', 'l', 'nome']);
    assert.deepEqual([...notYetDeclared(c, 12, names, {}, types)].sort(), ['f', 'nome']);
    assert.deepEqual([...notYetDeclared(c, 14, names, {}, types)], []);
    // Sem ler o .h, o struct dele pode ser uma classe com construtor.
    assert.deepEqual(hidden(c, 10, names), ['e', 'l', 'nome']);
  });

  it('typedef de uma classe da biblioteca continua nascendo pronto', () => {
    const cpp = 'typedef std::vector<int> Vetor;\nusing Texto = std::string;\nint main() {\n  Vetor v;\n  Texto t;\n  v.push_back(1);\n  t = "a";\n}\n';
    assert.deepEqual(hidden(cpp, 6, ['v', 't']), []);
  });

  it('objeto do C++ sem valor escrito já nasce pronto: o construtor roda na declaração', () => {
    const cpp = 'int main() {\n  vector<int> v;\n  string s;\n  v.push_back(1);\n  s = "a";\n}\n';
    assert.deepEqual(hidden(cpp, 4, ['v', 's']), []);
  });

  it('o que não é declaração não esconde nada', () => {
    const c = 'int g(int a, int b) {\n  return a;\n}\nint f(int a, int b) {\n  a = b;\n  g(a, b);\n  if (a) goto fim;\n  // int a = 3;\n  char *s = "int b = 2;";\nfim:\n  return b;\n}\n';
    for (const line of [5, 6, 7, 9, 11]) assert.deepEqual(hidden(c, line, ['a', 'b']), [], `linha ${line}`);
  });
});
