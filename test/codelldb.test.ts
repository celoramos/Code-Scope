import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import { cAdapter } from '../src/debug/adapters/c';
import type { Session } from '../src/debug/dapCollector';
import { walk, type Call, type Stop } from './gdbMemoria';

/*
 * C e C++ pelo CodeLLDB, a extensão que muita gente usa no macOS. Formatos gravados do CodeLLDB 1.12.3 real:
 * o ponteiro mostra o valor apontado, com o endereço em memoryReference; pilha e fila vêm embrulhadas no
 * campo "c"; cada entrada do dicionário é um par. As expressões sem /nat passam por um tradutor para Python,
 * que lê "notas" como "not as".
 */

interface Var {
  name: string;
  type?: string;
  value: string;
  mem?: string;
  /** O nome para perguntar por ela, quando é outro. */
  path?: string;
  kids?: Var[] | (() => Var[]);
}

const raw = (type: string): Var => ({ name: '[raw]', value: type, kids: [] });
const items = (type: string, ...values: string[]): Var[] => values.map((value, i) => ({ name: `[${i}]`, type, value }));

function session(line: number, locals: Var[], evaluate: Record<string, Var> = {}, asked: string[] = [], opened: string[] = []): Session {
  const open = new Map<number, Var>();
  const send = (v: Var) => {
    if (v.kids) open.set(100 + open.size, v);
    return { name: v.name, type: v.type, value: v.value, evaluateName: v.path ?? v.name, ...(v.mem ? { memoryReference: v.mem } : {}), variablesReference: v.kids ? 99 + open.size : 0 };
  };
  return {
    async customRequest(command: string, args?: { variablesReference: number; expression: string }) {
      if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'main', line, column: 5, source: { path: '/c/a.cpp' } }], totalFrames: 1 };
      if (command === 'scopes') return { scopes: ['Local', 'Static', 'Global', 'Registers'].map((name, i) => ({ name, variablesReference: i + 1, expensive: false })) };
      if (command === 'evaluate') {
        asked.push(args!.expression);
        const v = evaluate[args!.expression];
        if (!v) throw new Error(`Syntax error: ${args!.expression}`);
        const { value, name: _name, ...rest } = send(v);
        return { ...rest, result: value };
      }
      if (args!.variablesReference >= 100) opened.push(open.get(args!.variablesReference)?.name ?? '?');
      const kids = args!.variablesReference === 1 ? locals : open.get(args!.variablesReference)?.kids;
      return { variables: (typeof kids === 'function' ? kids() : (kids ?? [])).map(send) };
    },
  };
}

async function read(source: string, line: number, locals: Var[], evaluate: Record<string, Var> = {}, asked: string[] = [], debugType = 'lldb', opened: string[] = []) {
  const step = await collectStep(session(line, locals, evaluate, asked, opened), 1, { debugType, limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(source), reason: 'step' });
  return step!.snapshot;
}

describe('C e C++ pelo CodeLLDB', () => {
  it('ponteiro para struct vira lista ligada, e dois ponteiros iguais apontam para o mesmo nó', async () => {
    const n2 = (): Var => ({ name: 'proximo', type: 'No *', value: '{valor:20, proximo:0x0000000000000000}', mem: '0x1D8CDC51720', kids: () => [{ name: 'valor', type: 'int', value: '20' }, { name: 'proximo', type: 'No *', value: '<null>', mem: '0x0', kids: [] }] });
    const n1 = (name: string): Var => ({ name, type: 'No *', value: '{valor:10, proximo:0x000001d8cdc51720}', mem: '0x1D8CDC516E0', kids: () => [{ name: 'valor', type: 'int', value: '10' }, n2()] });
    const s = await read('struct No {\n  int valor;\n  struct No *proximo;\n};\nint main() {\n  usa(inicio, atual, nada);\n}', 6, [n1('inicio'), n1('atual'), { name: 'nada', type: 'No *', value: '<null>', mem: '0x0', kids: [] }]);
    assert.equal(s.heap?.length, 2, JSON.stringify(s.heap));
    assert.deepEqual(s.heap?.map((o) => o.fields.map((f) => f.name)), [['valor', 'proximo'], ['valor', 'proximo']]);
    const ref = (name: string) => s.refs?.find((r) => r.name === name)?.ref;
    assert.ok(ref('inicio'));
    assert.equal(ref('inicio'), ref('atual'));
    assert.equal(ref('nada'), null);
    assert.equal(s.heap?.[1].fields[1].ref, null);
  });

  it('o int *dados do malloc aparece como array', async () => {
    const s = await read('int main() {\n  int n = 4;\n  int *dados = malloc(n * sizeof(int));\n  dados[0] = 7;\n  usa(dados);\n}', 5, [
      { name: 'n', type: 'int', value: '4' },
      { name: 'dados', type: 'int *', value: '7', mem: '0x234AF0816E0', kids: [{ name: '*dados', type: 'int', value: '7' }] },
    ], {
      '/nat n': { name: 'n', type: 'int', value: '4' },
      '/nat dados,[4]': { name: '', type: 'int[4]', value: '{7, 3, 9, 1}', kids: items('int', '7', '3', '9', '1') },
    });
    assert.deepEqual(s.arrays.map((a) => [a.name, a.values]), [['dados', ['7', '3', '9', '1']]]);
  });

  it('int **m é uma matriz: cada linha é pedida com o nome m[0], e não com o /nat m,[2][0] que ele dá', async () => {
    const c = 'int main() {\n  int **m = malloc(2 * sizeof(int *));\n  for (int i = 0; i < 2; i++) m[i] = malloc(3 * sizeof(int));\n  usa(m);\n}';
    const row = (i: number, first: string): Var => ({ name: `[${i}]`, path: `/nat m,[2][${i}]`, type: 'int *', value: first, mem: `0x13CFF8427${5 + i}0`, kids: [{ name: `*[${i}]`, type: 'int', value: first }] });
    const s = await read(c, 4, [{ name: 'm', type: 'int **', value: '{0x0000013cff842750}', mem: '0x13CFF8425A0', kids: [row(0, '1')] }], {
      '/nat m,[2]': { name: '', type: 'int *[2]', value: '{0x0000013cff842750, 0x0000013cff842760}', kids: [row(0, '1'), row(1, '4')] },
      '/nat m[0],[3]': { name: '', type: 'int[3]', value: '{1, 2, 3}', kids: items('int', '1', '2', '3') },
      '/nat m[1],[3]': { name: '', type: 'int[3]', value: '{4, 5, 6}', kids: items('int', '4', '5', '6') },
    });
    assert.deepEqual(s.arrays.map((a) => [a.name, a.rows?.map((r) => r.values.join())]), [['m', ['1,2,3', '4,5,6']]]);
  });

  it('std::stack, std::queue, std::priority_queue, std::set, std::vector<bool> e std::string', async () => {
    const s = await read('int main() {\n  usa(pratos, fila, pq, vistos, flags, nome);\n}', 2, [
      { name: 'pratos', type: 'std::stack<int>', value: '{c:size=2}', kids: [{ name: 'c', type: 'std::deque<int, std::allocator<int> >', value: 'size=2', kids: [...items('int', '1', '2'), raw('std::deque<int>')] }] },
      { name: 'fila', type: 'std::queue<std::basic_string<char> >', value: '{c:size=1}', kids: [{ name: 'c', type: 'std::deque<std::basic_string<char> >', value: 'size=1', kids: [...items('std::basic_string<char>', '"Caio"'), raw('std::deque<x>')] }] },
      { name: 'pq', type: 'std::priority_queue<int>', value: '{c:size=2}', kids: [{ name: 'c', type: 'std::vector<int>', value: 'size=2', kids: items('int', '8', '3') }, { name: 'comp', type: 'std::less<int>', value: '<not available>' }] },
      { name: 'vistos', type: 'std::set<int>', value: 'size=1', kids: [...items('int', '3'), raw('std::set<int>')] },
      { name: 'flags', type: 'std::vector<bool>', value: 'size=2', kids: [...items('bool', 'true', 'false'), raw('std::vector<bool>')] },
      { name: 'nome', type: 'std::string', value: '"Ana"', kids: [] },
    ]);
    assert.deepEqual(s.arrays.map((a) => [a.name, a.kind, a.values]), [
      ['pratos', 'stack', ['1', '2']],
      ['fila', 'queue', ['"Caio"']],
      ['pq', 'heap', ['8', '3']],
      ['vistos', 'set', ['3']],
      ['flags', 'list', ['true', 'false']],
    ]);
    assert.deepEqual(s.scalars, [{ name: 'nome', value: '"Ana"' }]);
  });

  it('std::map mostra chave e valor, sem a entrada [raw]', async () => {
    const pair = (i: number, key: Var, value: Var): Var => ({ name: `[${i}]`, type: 'std::pair<const std::basic_string<char>, int>', value: '{first:…, second:…}', kids: [{ ...key, name: 'first' }, { ...value, name: 'second' }] });
    const s = await read('int main() {\n  usa(idades, grafo);\n}', 2, [
      { name: 'idades', type: 'std::map<std::basic_string<char>, int>', value: 'size=2', kids: [pair(0, { name: '', type: 'const std::basic_string<char>', value: '"mar"' }, { name: '', type: 'int', value: '1' }), pair(1, { name: '', type: 'const std::basic_string<char>', value: '"sol"' }, { name: '', type: 'int', value: '2' }), raw('std::map<x>')] },
      { name: 'grafo', type: 'std::map<int, std::vector<int> >', value: 'size=1', kids: [pair(0, { name: '', type: 'const int', value: '1' }, { name: '', type: 'std::vector<int>', value: 'size=2', kids: items('int', '2', '3') })] },
    ]);
    assert.deepEqual(s.maps?.map((m) => [m.name, m.length, m.entries.map((e) => `${e.key}: ${e.value}`)]), [
      ['idades', 2, ['"mar": 1', '"sol": 2']],
      ['grafo', 1, ['1: [2, 3]']],
    ]);
  });

  it('o std::map que ainda não foi criado tem lixo dentro, e isso não derruba o passo', async () => {
    let opened = 0;
    const lixo = Array.from({ length: 5000 }, (_, i): Var => ({ name: `[${i}]`, type: 'std::pair<const int, int>', value: '<read memory from 0x9 failed (0 of 8 bytes read)>', kids: () => { opened++; throw new Error('Internal debugger error: Invalid variabes reference'); } }));
    const s = await read('int main() {\n  usa(m, n);\n}', 2, [{ name: 'm', type: 'std::map<int, int>', value: 'size=140698840034881', kids: lixo }, { name: 'n', type: 'int', value: '3' }]);
    assert.deepEqual(s.pointers, [{ name: 'n', value: 3 }]);
    assert.ok(opened <= 200, `abriu ${opened} entradas`);
  });

  it('coleção grande: o CodeLLDB lista tudo e leva 5 s, então o vector é lido pelo endereço, e o set não é aberto', async () => {
    const opened: string[] = [];
    const s = await read('int main() {\n  usa(v, s, lixo);\n}', 2, [
      { name: 'v', type: 'std::vector<int>', value: 'size=1000000', kids: [] },
      { name: 's', type: 'std::set<int>', value: 'size=20000', kids: [] },
      { name: 'lixo', type: 'std::vector<int>', value: 'size=140698840034881', kids: [] },
    ], { '/nat v.__begin_,[50]': { name: '', type: 'int[50]', value: '{…}', kids: items('int', ...Array.from({ length: 50 }, (_, i) => String(i))) } }, [], 'lldb', opened);
    assert.deepEqual(s.arrays.map((a) => [a.name, a.length, a.values[49]]), [['v', 1000000, '49'], ['s', 20000, '?']]);
    assert.deepEqual(opened, [''], 'só os itens lidos pelo endereço');
  });

  it('int t[][3] recebido pela função é matriz', async () => {
    const row = (i: number, ...values: string[]): Var => ({ name: `[${i}]`, type: 'int[3]', value: '{…}', kids: items('int', ...values) });
    const s = await read('void mostra(int t[][3], int linhas) {\n  usa(t);\n}', 2, [{ name: 't', type: 'int (*)[3]', value: '{1, 2, 3}', mem: '0xBFA09FFBA0', kids: items('int', '1', '2', '3') }, { name: 'linhas', type: 'int', value: '2' }], {
      '/nat linhas': { name: '', type: 'int', value: '2' },
      '/nat t,[2]': { name: '', type: 'int[2][3]', value: '{…}', kids: [row(0, '1', '2', '3'), row(1, '4', '5', '6')] },
    });
    assert.deepEqual(s.arrays.map((a) => a.rows?.map((r) => r.values)), [[['1', '2', '3'], ['4', '5', '6']]]);
  });

  it('const char *, char[], ponteiro ruim e referência', async () => {
    const s = await read('struct No { int valor; };\nint main() {\n  usa(texto, a, p, solto, lixo);\n}', 3, [
      { name: 'texto', type: 'const char *', value: '"oi"', mem: '0x7FF75D9E606C', kids: [] },
      { name: 'a', type: 'int &', value: '7', mem: '0x7FCA1FF940', kids: [{ name: '&a', type: 'int', value: '7' }] },
      { name: 'p', type: 'No *&', value: '{0x0000007fca1ffa30}', mem: '0x7FCA1FF958', kids: [{ name: '&p', type: 'No *', value: '{valor:1}', mem: '0x7FCA1FFA30', kids: [{ name: 'valor', type: 'int', value: '1' }] }] },
      { name: 'solto', type: 'No *', value: '<invalid address>', mem: '0x1', kids: [] },
      { name: 'lixo', type: 'No *', value: '<read memory from 0x9 failed (0 of 8 bytes read)>', mem: '0x0', kids: [] },
    ]);
    assert.deepEqual(s.pointers, [{ name: 'a', value: 7 }]);
    assert.deepEqual(s.scalars, [{ name: 'texto', value: '"oi"' }, { name: 'solto', value: '0x1' }]);
    assert.deepEqual(s.refs?.map((r) => r.name), ['p']);
    assert.deepEqual(s.heap?.map((o) => o.fields), [[{ name: 'valor', value: '1' }]]);
  });

  it('a condição com "nota" é perguntada em C, e o ponteiro sozinho vale como verdadeiro', async () => {
    const asked: string[] = [];
    const s = await read('int main() {\n  int nota = 8;\n  if (nota >= 7 && p) {\n  }\n}', 3, [{ name: 'nota', type: 'int', value: '8' }, { name: 'p', type: 'int *', value: '1', mem: '0x234AF0816E0', kids: [] }], {
      '/nat nota >= 7': { name: '', type: 'bool', value: 'true' },
      '/nat !!(p)': { name: '', type: 'bool', value: 'true' },
    }, asked);
    assert.equal(s.condition?.result, true, asked.join(' | '));
  });
});

describe('C e C++: matriz que não é quadrada, enum class e string num struct', () => {
  const grid = (name: string, cols: number, ...rows: string[][]): Var => ({ name, type: `int [${rows.length}][${cols}]`, value: `[${rows.length}]`, kids: rows.map((r, i) => ({ name: `[${i}]`, type: `int [${cols}]`, value: `[${cols}]`, kids: items('int', ...r) })) });

  it('int alto[3][2] tem três linhas, e int largo[2][3] tem duas', async () => {
    const s = await read('int main() {\n  usa(alto, largo);\n}', 2, [grid('alto', 2, ['1', '2'], ['3', '4'], ['5', '6']), grid('largo', 3, ['1', '2', '3'], ['4', '5', '6'])], {}, [], 'cppdbg');
    assert.deepEqual(s.arrays.map((a) => [a.name, a.rows?.map((r) => r.values)]), [
      ['alto', [['1', '2'], ['3', '4'], ['5', '6']]],
      ['largo', [['1', '2', '3'], ['4', '5', '6']]],
    ]);
  });

  it('int t[][3] recebido pela função é matriz também no gdb', async () => {
    const s = await read('void mostra(int t[][3], int linhas) {\n  usa(t);\n}', 2, [{ name: 't', type: 'int (*)[3]', value: '0x5ffdf0', kids: [{ name: '*t', type: 'int [3]', value: '', kids: [] }] }], { linhas: { name: '', type: 'int', value: '2' }, '*(int (*)[2][3])t': grid('', 3, ['1', '2', '3'], ['4', '5', '6']) }, [], 'cppdbg');
    assert.deepEqual(s.arrays.map((a) => a.rows?.map((r) => r.values)), [[['1', '2', '3'], ['4', '5', '6']]]);
  });

  it('enum class mostra a constante, e o nome num struct aparece sem os pretty-printers', async () => {
    const s = await read('enum class Dia { SEG, TER };\nstruct Aluno { std::string nome; int nota; };\nint main() {\n  usa(d, al);\n}', 4, [
      { name: 'd', type: 'Dia', value: 'Dia::TER' },
      { name: 'al', type: 'Aluno', value: '{...}', kids: [{ name: 'nome', type: 'std::__cxx11::basic_string<char, std::char_traits<char>, std::allocator<char> >', value: '{...}', kids: [] }, { name: 'nota', type: 'int', value: '9' }] },
    ], { 'nome._M_dataplus._M_p': { name: '', type: 'char *', value: '0x5ffb10 "Ana"' } }, [], 'cppdbg');
    assert.deepEqual(s.scalars, [{ name: 'd', value: 'Dia::TER' }]);
    assert.deepEqual(s.heap?.[0].fields.map((f) => [f.name, f.value]), [['nome', '"Ana"'], ['nota', '9']]);
  });
});

describe('C pelo cppdbg com o lldb do macOS', () => {
  it('char nome[10] termina no primeiro \\0, que o lldb escreve com um zero só', () => {
    const nome = (value: string) => cAdapter.fieldText?.({ name: 'nome', type: 'char[10]', value, variablesReference: 0 });
    assert.equal(nome('"ana\\0\\0\\0\\0\\0\\0\\0"'), '"ana"');
    assert.equal(nome('"ana\\000\\000"'), '"ana"');
    assert.equal(nome('"a\\033b"'), '"a\\033b"', 'outro caractere em octal não é o fim');
    assert.equal(nome('"c:\\\\0"'), '"c:\\\\0"', 'barra escrita no texto não é o fim');
  });

  it('char nome[10] que vem letra por letra também para no \\0 de um zero só', () => {
    const items = ["97 'a'", "110 'n'", "97 'a'", String.raw`0 '\0'`, String.raw`0 '\0'`].map((value, i) => ({ name: `[${i}]`, type: 'char', value, variablesReference: 0 }));
    assert.equal(cAdapter.fieldTextFromItems?.({ name: 'nome', type: 'char[10]', value: '[10]', variablesReference: 5 }, items), '"ana"');
  });

  it('o nome da struct que o lldb lista entre as variáveis fica de fora', () => {
    const vars = [{ name: 'No', value: 'unknown error', variablesReference: 0 }, { name: 'n', value: '4', type: 'int', variablesReference: 0 }];
    assert.deepEqual(cAdapter.normalize?.(vars).map((v) => v.name), ['n']);
  });
});

describe('C++: parâmetro por referência', () => {
  it('troca(int &a, int &b) mostra a e b no gdb', async () => {
    const s = await read('void troca(int &a, int &b) {\n  int t = a;\n}', 2, [{ name: 'a', type: 'int &', value: '7' }, { name: 'b', type: 'int &', value: '2' }, { name: 'media', type: 'const double &', value: '7.5' }], {}, [], 'cppdbg');
    assert.deepEqual(s.pointers, [{ name: 'a', value: 7 }, { name: 'b', value: 2 }]);
    assert.deepEqual(s.scalars, [{ name: 'media', value: '7.5' }]);
  });
});

describe('a segunda parada no } do main', () => {
  // Visto no CodeLLDB 1.12.3 no Windows: o F10 no } para nele de novo, já com o espaço das variáveis devolvido.
  const c = 'int main(void) {\n  int n = 7;\n  int v[2] = {1, 2};\n  return 0;\n}\n';
  const main = (line: number, n: string, v: string): Stop => [[{ fn: 'main', line, vars: { n: ['int', n, 0x5ffe00], v: ['int [2]', v, 0x5ffe10] } }]];

  it('o que se lê ali é lixo, e não uma mudança', async () => {
    const { frames, snapshots } = await walk(c, [main(4, '7', '1,2'), main(5, '7', '1,2'), main(5, '467203912', '0,32759')]);
    assert.deepEqual(frames[2].explanation, ['Nada mudou neste passo.']);
    assert.deepEqual(snapshots[2].pointers, [{ name: 'n', value: 7 }]);
    assert.deepEqual(snapshots[2].arrays[0].values, ['1', '2']);
  });

  it('na chave que fecha outra chamada da mesma função, as variáveis são as dela', async () => {
    const r = 'void f(int n) {\n  if (n > 0) f(n - 1);\n}\nint main(void) {\n  f(1);\n  return 0;\n}\n';
    const f = (line: number, n: string): Call => ({ fn: 'f', line, vars: { n: ['int', n, 0x5ffe00 + Number(n) * 64] } });
    const quem: Call = { fn: 'main', line: 5, vars: {} };
    const { snapshots } = await walk(r, [[[f(3, '0'), f(2, '1'), quem]], [[f(3, '1'), quem]]]);
    assert.deepEqual(snapshots[1].pointers, [{ name: 'n', value: 1 }]);
  });
});
