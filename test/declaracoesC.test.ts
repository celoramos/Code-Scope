import * as assert from 'node:assert/strict';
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

  it('objeto do C++ sem valor escrito já nasce pronto: o construtor roda na declaração', () => {
    const cpp = 'int main() {\n  vector<int> v;\n  string s;\n  v.push_back(1);\n  s = "a";\n}\n';
    assert.deepEqual(hidden(cpp, 4, ['v', 's']), []);
  });

  it('o que não é declaração não esconde nada', () => {
    const c = 'int g(int a, int b) {\n  return a;\n}\nint f(int a, int b) {\n  a = b;\n  g(a, b);\n  if (a) goto fim;\n  // int a = 3;\n  char *s = "int b = 2;";\nfim:\n  return b;\n}\n';
    for (const line of [5, 6, 7, 9, 11]) assert.deepEqual(hidden(c, line, ['a', 'b']), [], `linha ${line}`);
  });
});
