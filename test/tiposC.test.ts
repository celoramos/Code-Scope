import * as assert from 'node:assert/strict';
import { className, resolveType, typedefs } from '../src/model/cTypes';

/*
 * O debugger escreve o tipo como o código o escreveu: "Lista", e não "No *". Quem lê precisa do tipo de verdade,
 * para saber que Lista é um ponteiro, e que "struct no" e "No" são o mesmo struct.
 */

const real = (source: string, type: string) => resolveType(type, typedefs(source));

describe('typedef do C: o tipo de verdade', () => {
  it('struct com a etiqueta e o nome diferentes é um tipo só', () => {
    const c = 'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\n';
    assert.equal(real(c, 'struct no *'), 'No *');
    assert.equal(real(c, 'const struct no *'), 'const No *');
    assert.equal(real(c, 'struct no'), 'No');
    assert.equal(real(c, 'No *'), 'No *');
    assert.equal(real(c, 'no *'), 'No *', 'em arquivo C++ o gdb não escreve "struct"');
    assert.equal(real('typedef struct fila Fila;\nstruct fila { int n; };\n', 'struct fila *'), 'Fila *');
  });

  it('nome para um ponteiro: Lista é No *', () => {
    const c = 'typedef struct no {\n  int valor;\n  struct no *prox;\n} No;\ntypedef No *Lista;\n';
    assert.equal(real(c, 'Lista'), 'No *');
    assert.equal(real(c, 'Lista *'), 'No **');
    assert.equal(real(c, 'const Lista'), 'const No *');
    assert.equal(real(c, 'Lista [5]'), 'No *[5]');
    assert.equal(real('typedef struct celula *Ponteiro;\ntypedef struct celula {\n  Ponteiro prox;\n} Celula;\n', 'Ponteiro'), 'Celula *');
    assert.equal(real('typedef struct no *Lista;\nstruct no { int v; };\n', 'Lista'), 'struct no *', 'sem outro nome, continua struct: é assim que ele se escreve numa conta');
  });

  it('mais de um nome no mesmo typedef', () => {
    const c = 'typedef struct no {\n  int v;\n} No, *Lista, **Lugar;\n';
    assert.equal(real(c, 'Lista'), 'No *');
    assert.equal(real(c, 'Lugar'), 'No **');
    assert.equal(real(c, 'struct no'), 'No');
    assert.equal(real('typedef struct {\n  int topo;\n} Pilha, *PPilha;\n', 'PPilha'), 'Pilha *');
  });

  it('tipos simples, textos e matrizes com nome', () => {
    const c = '#define TAM 20\ntypedef int Elemento;\ntypedef float Nota;\ntypedef unsigned char byte;\ntypedef char Nome[TAM];\ntypedef int Matriz[3][4];\ntypedef long long ll;\ntypedef unsigned uint;\n';
    assert.equal(real(c, 'Elemento'), 'int');
    assert.equal(real(c, 'Elemento *'), 'int *');
    assert.equal(real(c, 'Elemento [5]'), 'int [5]');
    assert.equal(real(c, 'const Nota'), 'const float');
    assert.equal(real(c, 'byte'), 'unsigned char');
    assert.equal(real(c, 'Nome'), 'char [20]');
    assert.equal(real(c, 'Nome [3]'), 'char [3][20]');
    assert.equal(real(c, 'Matriz'), 'int [3][4]');
    assert.equal(real(c, 'll'), 'long long');
    assert.equal(real(c, 'uint'), 'unsigned int');
    assert.equal(real(c, 'Nome *'), 'Nome *', 'ponteiro para o array inteiro');
  });

  it('ponteiro para função, enum e o using do C++', () => {
    assert.equal(real('typedef int (*Operacao)(int, int);\n', 'Operacao'), 'int (*)(int, int)');
    assert.equal(real('typedef enum { AZUL, VERDE } Cor;\n', 'Cor'), 'Cor');
    assert.equal(real('typedef enum cor { AZUL, VERDE } Cor;\n', 'enum cor'), 'Cor');
    assert.equal(real('struct No { int v; };\nusing Lista = No *;\nusing Idades = std::map<std::string, int>;\n', 'Lista'), 'No *');
    assert.equal(real('using Idades = std::map<std::string, int>;\n', 'Idades'), 'std::map<std::string, int>');
    assert.equal(real('typedef std::vector<int> Vetor;\n', 'Vetor'), 'std::vector<int>');
  });

  it('o que não é typedef fica como está, e um nome dentro de outro também', () => {
    const c = 'typedef struct no { int v; } No;\ntypedef No *Lista;\n// typedef int Falso;\nconst char *texto = "typedef int Outro;";\n';
    for (const type of ['int', 'Falso', 'Outro', 'std::vector<int, std::allocator<int> >', 'Lista::No *', 'int (*)(Lista)', 'Listas', 'unsigned int', '']) assert.equal(real(c, type), type);
  });

  it('typedef que dá voltas não trava', () => {
    assert.equal(typeof real('typedef struct a B;\ntypedef struct B a;\n', 'struct a *'), 'string');
  });
});

describe('Classe do C++: o nome curto', () => {
  it('a de dentro de outra, a de um namespace e a de um template', () => {
    assert.equal(className('No'), 'No');
    assert.equal(className('Lista::No'), 'No');
    assert.equal(className('escola::Aluno'), 'Aluno');
    assert.equal(className('Pilha<int>'), 'Pilha');
    assert.equal(className('Pilha<int>::No'), 'No');
    assert.equal(className('Pilha<std::vector<int, std::allocator<int> > >::No'), 'No');
    assert.equal(className('(anonymous namespace)::No'), 'No');
  });

  it('a da biblioteca, o número e o que não é uma classe ficam de fora', () => {
    for (const type of ['std::string', 'std::pair<int, int>', '__gnu_cxx::__normal_iterator<int *>', 'int', 'unsigned int', 'double', 'char', 'bool', 'void', 'int [3]', 'No *', 'int (*)(int)', '']) assert.equal(className(type), undefined, type);
  });
});
