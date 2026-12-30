import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { DapStackFrame } from '../src/debug/dap';
import type { Session } from '../src/debug/dapCollector';
import { buildCallTree, type CallNode } from '../src/model/callTree';
import { makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';

/*
 * Pilhas como o js-debug, o debugpy e o Java Debugger mandam: o quadro do topo primeiro, com
 * totalFrames, e só os níveis pedidos.
 */

type Var = { name: string; value: string; type?: string; variablesReference?: number };
/** raw: o que o debugger manda diferente num quadro que não é do aluno. */
type FrameNow = { name: string; line: number; vars?: Var[]; scope?: string; file?: string; raw?: Partial<DapStackFrame> };
type Stop = { frames: FrameNow[]; paging?: boolean; total?: boolean };

const num = (name: string, value: number): Var => ({ name, value: String(value), type: 'int' });

const DEBUGGERS: Record<string, string> = { py: 'debugpy', js: 'pwa-node', java: 'java', cs: 'coreclr', dart: 'dart', go: 'go', c: 'cppdbg', cpp: 'cppdbg', lua: 'lua' };

async function run(file: string, code: string, stops: Stop[], debugType = DEBUGGERS[file.split('.').pop() as string]): Promise<{ frame: Frame; past: Snapshot[]; asked: number }> {
  const history = new History();
  const past: Snapshot[] = [];
  let asked = 0;
  for (const stop of stops) {
    const all = stop.frames.map((f, i) => ({ id: i + 1, name: f.name, line: f.line, source: { path: f.file ?? file }, ...f.raw }));
    const session: Session = {
      async customRequest(command: string, args?: any) {
        if (command === 'stackTrace') {
          asked++;
          const from = stop.paging === false ? 0 : (args.startFrame ?? 0);
          return { stackFrames: all.slice(from, args.levels && stop.paging !== false ? from + args.levels : undefined), ...(stop.total === false ? {} : { totalFrames: all.length }) };
        }
        if (command === 'scopes') return { scopes: [{ name: stop.frames[args.frameId - 1].scope ?? (file.endsWith('.py') ? 'Locals' : 'Local'), variablesReference: args.frameId }] };
        if (command === 'variables') return { variables: (stop.frames[args.variablesReference - 1]?.vars ?? []).map((v) => ({ variablesReference: 0, ...v })) };
        return { result: '' };
      },
    };
    const step = await collectStep(session, 1, { debugType, limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code), previous: history.last() });
    history.push(step!.snapshot);
    past.push(step!.snapshot);
  }
  return { frame: makeFrame(history.current()!), past, asked };
}
const phrases = async (file: string, code: string, stops: Stop[], debugType?: string) => (await run(file, code, stops, debugType)).frame.explanation;

const fat = 'def fat(n):\n    if n <= 1:\n        return 1\n    return n * fat(n - 1)\n\nprint(fat(40))\n';
/** fat(40) já com depth chamadas em andamento, parada na primeira linha da mais nova. */
const deep = (depth: number, line = 2): Stop => ({
  frames: [...Array.from({ length: depth }, (_, i) => ({ name: 'fat', line: i === 0 ? line : 4, vars: [num('n', 41 - depth + i)] })), { name: '<module>', line: 6 }],
});

describe('recursão mais funda que a pilha lida', () => {
  it('a chamada nova é uma chamada, e não o n mudando de valor', async () => {
    assert.deepEqual(await phrases('/f.py', fat, [deep(20, 4), deep(21)]), [
      'fat chamou fat de novo (recursão), agora com n = 20. Há 21 chamadas de fat na pilha, cada uma com as próprias variáveis.',
    ]);
  });

  it('a volta também, uma chamada por vez', async () => {
    assert.deepEqual(await phrases('/f.py', fat, [deep(21, 3), deep(20, 4)]), ['fat terminou. A chamada de fat continua de onde parou.']);
  });

  it('na mesma chamada, a variável que muda continua sendo contada', async () => {
    const desce = fat.replace('return 1', 'n -= 1');
    const other = deep(21, 4);
    other.frames[0].vars = [num('n', 19)];
    assert.ok((await phrases('/f.py', desce, [deep(21, 3), other])).includes('n recuou de 20 para 19.'));
  });

  it('debugger que ignora startFrame ou não diz o total', async () => {
    for (const quirk of [{ paging: false }, { total: false }]) {
      const said = await phrases('/f.py', fat, [{ ...deep(20, 4), ...quirk }, { ...deep(21), ...quirk }]);
      assert.match(said[0], /Há 21 chamadas de fat/);
    }
  });

  it('pilha curta não custa um pedido a mais', async () => {
    assert.equal((await run('/f.py', fat, [deep(3)])).asked, 1);
    assert.equal((await run('/f.py', fat, [deep(30)])).asked, 2);
  });

  it('a árvore de chamadas desempilha o mesmo tanto que empilhou', async () => {
    const { past } = await run('/f.py', fat, [...Array.from({ length: 30 }, (_, k) => deep(k + 1, 4)), deep(1, 4), deep(2, 4)]);
    const tree = buildCallTree(past);
    assert.equal(tree?.calls, 31);
  });

  it('muitas chamadas terminando juntas (um erro que sobe) viram uma frase só', async () => {
    assert.deepEqual(await phrases('/f.py', fat, [deep(30), { frames: [{ name: '<module>', line: 6 }] }]), ['30 chamadas terminaram de uma vez. Quem chamou continua de onde parou.']);
  });
});

describe('o que é recursão e o que só tem o mesmo nome', () => {
  it('Java: a versão com mais parâmetros é outra função', async () => {
    const java = 'class B {\n  static int busca(int[] v, int x) {\n    return busca(v, x, 0);\n  }\n  static int busca(int[] v, int x, int i) {\n    return i;\n  }\n}\n';
    const said = await phrases('/B.java', java, [
      { frames: [{ name: 'B.busca(int[],int)', line: 3 }] },
      { frames: [{ name: 'B.busca(int[],int,int)', line: 6, vars: [num('i', 0)] }, { name: 'B.busca(int[],int)', line: 3 }] },
    ]);
    assert.deepEqual(said, ['O programa entrou na função busca, com i = 0. Quem chamou fica esperando ela terminar.']);
  });

  it('Python: super().__init__() roda o __init__ da outra classe', async () => {
    const py = 'class Bicho:\n    def __init__(self, nome):\n        self.nome = nome\nclass Cao(Bicho):\n    def __init__(self, nome):\n        super().__init__(nome)\nCao("Rex")\n';
    const cao = { name: '__init__', line: 6 };
    const said = await phrases('/c.py', py, [{ frames: [cao, { name: '<module>', line: 7 }] }, { frames: [{ name: '__init__', line: 3 }, cao, { name: '<module>', line: 7 }] }]);
    assert.deepEqual(said, ['O programa entrou na função __init__. Quem chamou fica esperando ela terminar.']);
  });

  const module: Var[] = ['exports', 'require', 'module', '__filename', '__dirname'].map((name) => ({ name, value: 'ƒ', type: 'Function' }));
  const js = "const v = [3, 8];\nv.forEach((x) => mostra(x));\nv.sort((a, b) => a - b);\nmostra(v);\n";

  it('JavaScript: a arrow do forEach é uma função sem nome, não o arquivo de novo', async () => {
    const said = await phrases('/f.js', js, [
      { frames: [{ name: '<anonymous>', line: 2, vars: module }] },
      { frames: [{ name: '<anonymous>', line: 2, vars: [{ name: 'x', value: '3', type: 'number' }] }, { name: '<anonymous>', line: 2, vars: module }] },
    ]);
    assert.deepEqual(said, ['O programa entrou numa função sem nome, com x = 3. Quem chamou fica esperando ela terminar.']);
  });

  it('JavaScript: a função sem nome termina e o arquivo continua', async () => {
    const said = await phrases('/f.js', js, [
      { frames: [{ name: '<anonymous>', line: 2, vars: [{ name: 'x', value: '3', type: 'number' }] }, { name: '<anonymous>', line: 2, vars: module }] },
      { frames: [{ name: '<anonymous>', line: 3, vars: module }] },
    ]);
    assert.deepEqual(said, ['A função sem nome terminou. Quem chamou continua de onde parou.']);
  });

  it('JavaScript em módulo ES: o topo do arquivo, sem escopo Local, é o programa', async () => {
    const { past } = await run('/f.mjs', js, [{ frames: [{ name: '<anonymous>', line: 2, scope: 'Module' }] }]);
    assert.equal(past[0].calls?.[0].program, true);
  });
});

describe('valores na entrada da função', () => {
  it('na ordem dos parâmetros, sem as variáveis que ainda não nasceram', async () => {
    const c = 'void ordena(int *v, int lo, int hi) {\n  int p;\n  p = lo;\n}\nint main(void) {\n  ordena(v, 0, 3);\n}\n';
    const main = { name: 'main', line: 6 };
    assert.deepEqual(await phrases('/q.java', c, [{ frames: [main] }, { frames: [{ name: 'ordena', line: 3, vars: [num('hi', 3), num('lo', 0), num('p', 32767)] }, main] }]), [
      'O programa entrou na função ordena, com lo = 0, hi = 3. Quem chamou fica esperando ela terminar.',
    ]);
  });
});

describe('função que pausa', () => {
  const py = 'async def busca(i):\n    await espera(1)\n    return i\n\ndef conta():\n    for i in range(3):\n        yield i\n        i = 0\n';

  it('await e yield pausam: a função não terminou', async () => {
    const js = 'async function busca(i) {\n  await espera(1);\n  return i;\n}\nbusca(1);\n';
    const file = (line: number) => ({ name: '<anonymous>', line, scope: 'Module' });
    assert.deepEqual(await phrases('/a.mjs', js, [{ frames: [{ name: 'busca', line: 2 }, file(5)] }, { frames: [file(6)] }]), [
      'busca chegou a um await e pausou: ela continua dali quando a espera acabar, e enquanto isso o resto do programa anda.',
    ]);
    assert.deepEqual(await phrases('/a.py', py, [{ frames: [{ name: 'conta', line: 7 }, { name: '<module>', line: 9 }] }, { frames: [{ name: '<module>', line: 9 }] }]), [
      'conta entregou um valor com yield e pausou: ela continua dali quando pedirem o próximo.',
    ]);
  });

  it('voltar para o meio da função é continuar, não uma chamada nova', async () => {
    assert.deepEqual(await phrases('/a.py', py, [{ frames: [{ name: '<module>', line: 9 }] }, { frames: [{ name: 'conta', line: 8, vars: [num('i', 0)] }, { name: '<module>', line: 9 }] }]), [
      'conta voltou a rodar de onde tinha pausado, com i = 0.',
    ]);
    assert.match((await phrases('/a.py', py, [{ frames: [{ name: '<module>', line: 9 }] }, { frames: [{ name: 'conta', line: 6 }, { name: '<module>', line: 9 }] }]))[0], /^O programa entrou na função conta/);
  });
});

describe('a mesma pilha com outra chamada dentro', () => {
  const module: Var[] = ['exports', 'require', 'module'].map((name) => ({ name, value: 'ƒ', type: 'Function' }));

  it('JavaScript: o map passa de uma chamada da arrow para a seguinte', async () => {
    const at = (x: number, back?: string): Stop => ({
      frames: [{ name: '<anonymous>', line: 1, vars: [{ name: 'x', value: String(x), type: 'number' }, ...(back ? [{ name: 'Return value', value: back, type: 'number' }] : [])] }, { name: '<anonymous>', line: 1, vars: module }],
    });
    assert.deepEqual(await phrases('/m.js', 'v.map((x) => x * 2);\n', [at(3, '6'), at(9)]), ['A função sem nome terminou e devolveu 6. O programa entrou nela de novo, agora com x = 9.']);
  });

  it('Python: a key do sort passa de uma chamada para a seguinte', async () => {
    const py = 'def chave(p):\n    n = len(p)\n    return n\nv.sort(key=chave)\n';
    const at = (line: number, p: string): Stop => ({ frames: [{ name: 'chave', line, vars: [{ name: 'p', value: p, type: 'str' }] }, { name: '<module>', line: 4 }] });
    assert.deepEqual(await phrases('/s.py', py, [at(3, "'uva'"), at(2, "'caqui'")]), ["chave terminou. O programa entrou nela de novo, agora com p = 'caqui'."]);
  });

  it('async: no await, quem anda pode ser outra chamada da mesma função', async () => {
    const py = 'async def busca(i):\n    await espera(1)\n    return i\n';
    const at = (line: number, i: number): Stop => ({ frames: [{ name: 'busca', line, vars: [num('i', i)] }, { name: '<module>', line: 9 }] });
    assert.deepEqual(await phrases('/a.py', py, [at(2, 1), at(2, 2)]), ['busca chegou a um await e pausou. Agora anda outra chamada de busca, com i = 2.']);
    assert.deepEqual(await phrases('/a.py', py, [at(2, 1), at(3, 1)]), ['O await esperou espera(...) terminar, e nenhuma variável do painel mudou.']);
  });
});

describe('recursão que passa por outra função', () => {
  it('diz quem chamou', async () => {
    const py = 'def par(n):\n    return n == 0 or impar(n - 1)\ndef impar(n):\n    return n != 0 and par(n - 1)\npar(4)\n';
    const base = [{ name: 'impar', line: 4, vars: [num('n', 3)] }, { name: 'par', line: 2, vars: [num('n', 4)] }, { name: '<module>', line: 5 }];
    assert.deepEqual(await phrases('/p.py', py, [{ frames: base }, { frames: [{ name: 'par', line: 2, vars: [num('n', 2)] }, ...base] }]), [
      'impar chamou par, que já estava na pilha (recursão), agora com n = 2. Há 2 chamadas de par na pilha, cada uma com as próprias variáveis.',
    ]);
  });
});

describe('arquivo importado', () => {
  it('rodar o arquivo de um import não é entrar numa função', async () => {
    const main = { name: '<module>', line: 1 };
    const stops: Stop[] = [{ frames: [main] }, { frames: [{ name: '<module>', line: 3, file: '/no.py' }, main] }];
    assert.deepEqual(await phrases('/main.py', 'from no import No\n', stops), ['O programa começou a rodar o arquivo no.py, que foi importado.']);
    assert.deepEqual(await phrases('/main.py', 'from no import No\n', stops.reverse()), ['O arquivo no.py terminou de rodar. Quem importou continua de onde parou.']);
  });
});

/*
 * A função que o aluno passou para a biblioteca (forEach, sort, emit) roda em cima dos quadros dela. Cada debugger
 * mostra esses quadros do seu jeito: aqui estão como vieram, com o caminho encurtado.
 */
describe('biblioteca no meio da pilha', () => {
  const nodeVars: Var[] = ['exports', 'require', 'module', '__filename', '__dirname'].map((name) => ({ name, value: 'ƒ', type: 'Function' }));
  const inNode = (name: string): FrameNow => ({ name, line: 514, raw: { source: { path: '<node_internals>/events', presentationHint: 'deemphasize' } } });
  const loader = ['Module._compile', 'wrapModuleLoad'].map(inNode);
  const vsdbg = (name: string): FrameNow => ({ name, line: 0, raw: { source: undefined, presentationHint: 'subtle' } });
  const jdk = (name: string, line: number): FrameNow => ({ name, line, file: 'jdt://contents/java.base/java.util/ArrayList.java?=java' });
  /** A classe que a JVM cria para a lambda não tem arquivo nem linha. */
  const hidden: FrameNow = { name: '0x000002d239000a08.accept(Object)', line: 0, raw: { source: undefined, presentationHint: 'subtle' } };
  /** No IntelliJ ela aponta para o arquivo do aluno, mas continua sem linha. */
  const hiddenInIdea: FrameNow = { name: 'Notas$$Lambda/0x0000023d55002a08.accept(Object)', line: -1 };
  const inIdea: FrameNow = { name: 'ArrayList.forEach(Consumer)', line: 1596, file: 'C:/jdk/lib/src.zip!/java.base/java/util/ArrayList.java', raw: { presentationHint: 'subtle' } };
  const goroot = (name: string, line: number, file: string, raw?: Partial<DapStackFrame>): FrameNow => ({ name, line, file: `C:/Go/src/${file}`, raw });
  const goEnd = [goroot('runtime.main', 302, 'runtime/proc.go', { presentationHint: 'subtle' }), goroot('runtime.goexit', 1264, 'runtime/asm_amd64.s', { presentationHint: 'subtle' })];
  const sorting = [goroot('sort.insertionSort_func', 12, 'sort/zsortfunc.go'), goroot('sort.Slice', 29, 'sort/slice.go')];
  const stl = (name: string): FrameNow => ({ name, line: 1781, file: 'C:/w64devkit/lib/gcc/x86_64-w64-mingw32/16.2.0/include/c++/bits/stl_algo.h' });

  const java = 'class Notas {\n  static void main() {\n    notas.forEach(n -> {\n      mostra(n);\n    });\n  }\n}\n';
  const javaMain: FrameNow = { name: 'Notas.main(String[])', line: 3 };
  const javaLambda: FrameNow = { name: 'Notas.lambda$0(Integer)', line: 4, vars: [num('n', 7)] };
  const go = 'package main\n\nfunc main() {\n\tsort.Slice(notas, func(i, j int) bool {\n\t\treturn notas[i] < notas[j]\n\t})\n}\n';
  const goMain: FrameNow = { name: 'main.main', line: 4 };
  const goLambda: FrameNow = { name: 'main.main.func1', line: 5, vars: [num('i', 1), num('j', 0)] };

  const c = 'int compara(const void *a, const void *b) {\n  return *(int *)a - *(int *)b;\n}\nint main(void) {\n  qsort(notas, 3, sizeof(int), compara);\n}\n';
  /** O que o Windows roda antes do main, com o caminho da máquina em que a Microsoft compilou. */
  const crt: FrameNow = { name: '__scrt_common_main_seh', line: 288, file: 'D:\\a\\_work\\1\\s\\src\\vctools\\crt\\vcstartup\\src\\startup\\exe_common.inl' };

  const CASES: { name: string; file: string; debugType?: string; code: string; outside: FrameNow[]; inside: FrameNow[]; enters: string; returns: string }[] = [
    {
      name: 'JavaScript, emit',
      file: '/sino.js',
      code: "const sino = new EventEmitter();\nsino.on('toca', (vezes) => {\n  soma(vezes);\n});\nsino.emit('toca', 2);\n",
      outside: [{ name: '<anonymous>', line: 5, vars: nodeVars }, ...loader],
      inside: [{ name: '<anonymous>', line: 3, vars: [{ name: 'vezes', value: '2', type: 'number' }] }, inNode('EventEmitter.emit'), { name: '<anonymous>', line: 5, vars: nodeVars }, ...loader],
      enters: 'O programa entrou numa função sem nome, com vezes = 2. Quem chamou fica esperando ela terminar.',
      returns: 'A função sem nome terminou. Quem chamou continua de onde parou.',
    },
    {
      name: 'JavaScript, require',
      file: '/main.js',
      code: "const { dobro } = require('./conta');",
      outside: [{ name: '<anonymous>', line: 1, vars: nodeVars }, ...loader],
      inside: [{ name: '<anonymous>', line: 1, vars: nodeVars, file: '/conta.js' }, ...loader, { name: '<anonymous>', line: 1, vars: nodeVars }, ...loader],
      enters: 'O programa começou a rodar o arquivo conta.js, que foi importado.',
      returns: 'O arquivo conta.js terminou de rodar. Quem importou continua de onde parou.',
    },
    {
      name: 'Java no VS Code, forEach',
      file: '/Notas.java',
      code: java,
      outside: [javaMain],
      inside: [javaLambda, hidden, jdk('ArrayList.forEach(Consumer)', 1596), javaMain],
      enters: 'O programa entrou numa função sem nome, com n = 7. Quem chamou fica esperando ela terminar.',
      returns: 'A função sem nome terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'Java no IntelliJ, forEach',
      file: '/Notas.java',
      code: java,
      outside: [javaMain],
      inside: [javaLambda, hiddenInIdea, inIdea, javaMain],
      enters: 'O programa entrou numa função sem nome, com n = 7. Quem chamou fica esperando ela terminar.',
      returns: 'A função sem nome terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'C#, ForEach',
      file: '/Programa.cs',
      code: 'class Programa\n{\n    static void Main()\n    {\n        notas.ForEach(Mostra);\n    }\n    static void Mostra(int n)\n    {\n        Console.WriteLine(n);\n    }\n}\n',
      outside: [{ name: 'Notas.dll!Programa.Main() Line 5', line: 5 }, vsdbg('[Código Externo]')],
      inside: [{ name: 'Notas.dll!Programa.Mostra(int n) Line 9', line: 9, vars: [num('n', 7)] }, vsdbg('[Código Externo]'), { name: 'Notas.dll!Programa.Main() Line 5', line: 5 }, vsdbg('[Código Externo]')],
      enters: 'O programa entrou na função Mostra, com n = 7. Quem chamou fica esperando ela terminar.',
      returns: 'Mostra terminou. A chamada de Main continua de onde parou.',
    },
    {
      name: 'Dart, forEach',
      file: '/notas.dart',
      code: 'void main() {\n  notas.forEach((n) {\n    print(n);\n  });\n}\n',
      outside: [{ name: 'main', line: 2, scope: 'Locals' }],
      inside: [
        { name: 'main.<anonymous closure>', line: 3, scope: 'Locals', vars: [{ name: 'n', value: '7' }] },
        { name: 'List.forEach', line: 428, raw: { source: { name: 'dart:core-patch/growable_array.dart', presentationHint: 'deemphasize' } } },
        { name: 'main', line: 2, scope: 'Locals' },
      ],
      enters: 'O programa entrou numa função sem nome, com n = 7. Quem chamou fica esperando ela terminar.',
      returns: 'A função sem nome terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'Go, sort.Slice',
      file: '/notas/main.go',
      code: go,
      outside: [goMain, ...goEnd],
      inside: [goLambda, ...sorting, goMain, ...goEnd],
      enters: 'O programa entrou numa função sem nome, com i = 1, j = 0. Quem chamou fica esperando ela terminar.',
      returns: 'A função sem nome terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'C++, std::sort',
      file: '/notas.cpp',
      code: 'bool antes(int a, int b) {\n  return a < b;\n}\nint main() {\n  std::sort(v.begin(), v.end(), antes);\n}\n',
      outside: [{ name: 'main()', line: 5 }],
      inside: [{ name: 'antes(int a, int b)', line: 2, vars: [num('a', 3), num('b', 7)] }, stl('std::__insertion_sort<int*>(int*, int*)'), stl('std::sort<int*>(int*, int*)'), { name: 'main()', line: 5 }],
      enters: 'O programa entrou na função antes, com a = 3, b = 7. Quem chamou fica esperando ela terminar.',
      returns: 'antes terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'C, qsort no gdb',
      file: '/ordena.c',
      code: c,
      outside: [{ name: 'main()', line: 5 }],
      inside: [{ name: 'compara(const void * a, const void * b)', line: 2 }, { name: 'msvcrt.dll!qsort', line: 0, raw: { source: undefined } }, { name: 'main()', line: 5 }],
      enters: 'O programa entrou na função compara. Quem chamou fica esperando ela terminar.',
      returns: 'compara terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'C, qsort no Ubuntu, com os símbolos da glibc',
      file: '/ordena.c',
      code: c,
      outside: [{ name: 'main()', line: 5 }],
      inside: [{ name: 'compara(const void * a, const void * b)', line: 2 }, { name: 'msort_with_tmp(…)', line: 82, file: './stdlib/msort.c' }, { name: '__GI___qsort_r(…)', line: 297, file: './stdlib/msort.c' }, { name: 'main()', line: 5 }],
      enters: 'O programa entrou na função compara. Quem chamou fica esperando ela terminar.',
      returns: 'compara terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'C, qsort no CodeLLDB',
      file: '/ordena.c',
      debugType: 'lldb',
      code: c,
      outside: [{ name: 'main', line: 5 }, crt],
      inside: [{ name: 'compara', line: 2 }, { name: 'qsort', line: 15, raw: { source: { name: '@qsort' }, presentationHint: 'subtle' } }, { name: 'main', line: 5 }, crt],
      enters: 'O programa entrou na função compara. Quem chamou fica esperando ela terminar.',
      returns: 'compara terminou. A chamada de main continua de onde parou.',
    },
    {
      name: 'Lua, table.sort',
      file: '/notas.lua',
      code: 'table.sort(notas, function(a, b)\n  return a < b\nend)\n',
      outside: [{ name: '(main)', line: 1 }],
      inside: [{ name: '(called from C)', line: 2, vars: [num('a', 5), num('b', 7)] }, { name: 'table.sort', line: 0, raw: { source: undefined, presentationHint: 'label' } }, { name: '(main)', line: 1 }],
      enters: 'O programa entrou numa função sem nome, com a = 5, b = 7. Quem chamou fica esperando ela terminar.',
      returns: 'A função sem nome terminou. Quem chamou continua de onde parou.',
    },
  ];
  for (const { name, file, debugType, code, outside, inside, enters, returns } of CASES)
    it(`${name}: quem chamou continua esperando`, async () => {
      assert.deepEqual(await phrases(file, code, [{ frames: outside }, { frames: inside }], debugType), [enters]);
      assert.deepEqual(await phrases(file, code, [{ frames: inside }, { frames: outside }], debugType), [returns]);
    });

  it('Java: a pasta do aluno com "!" no nome não é um arquivo .jar', async () => {
    const { past } = await run('/home/ana/Java!/Notas.java', java, [{ frames: [javaLambda, inIdea, javaMain] }]);
    assert.deepEqual(past[0].calls?.map((x) => x.name), ['main', 'Notas.lambda$0(Integer)']);
  });

  it('C no Windows: o que o sistema roda embaixo do main não aparece na pilha', async () => {
    const { past } = await run('/ordena.c', c, [{ frames: [{ name: 'main', line: 5 }, crt] }], 'lldb');
    assert.deepEqual(past[0].calls?.map((x) => x.name), ['main']);
  });

  it('parado dentro da biblioteca: ela não terminou ao chamar a função do aluno, nem começou na volta', async () => {
    const inJdk: Stop = { frames: [jdk('ArrayList.forEach(Consumer)', 1595), javaMain] };
    const inLambda: Stop = { frames: [javaLambda, hidden, jdk('ArrayList.forEach(Consumer)', 1596), javaMain] };
    assert.deepEqual(await phrases('/Notas.java', java, [{ frames: [javaMain] }, inLambda, inJdk]), ['A função sem nome terminou. A chamada de forEach continua de onde parou.']);
    assert.deepEqual(await phrases('/Notas.java', java, [inLambda, inJdk, inLambda]), ['O programa entrou numa função sem nome, com n = 7. Quem chamou fica esperando ela terminar.']);
    assert.deepEqual(await phrases('/Notas.java', java, [inLambda, inJdk, { frames: [javaMain] }]), ['forEach terminou. A chamada de main continua de onde parou.']);
    const inSort: Stop = { frames: [...sorting, goMain, ...goEnd] };
    assert.deepEqual(await phrases('/notas/main.go', go, [{ frames: [goLambda, ...sorting, goMain, ...goEnd] }, inSort]), ['A função sem nome terminou. A chamada de insertionSort_func continua de onde parou.']);
  });

  it('quem marcou a função para depois, ou espera num await, não está rodando e fica fora da pilha', async () => {
    const later = await run('/timer.js', 'setTimeout(() => {\n  mostra(1);\n}, 10);\n', [
      { frames: [{ name: '<anonymous>', line: 2 }, inNode('listOnTimeout'), { name: 'Timeout', line: 0, raw: { source: undefined, presentationHint: 'label' } }, inNode('setTimeout'), { name: '<anonymous>', line: 1, vars: nodeVars }, ...loader] },
    ]);
    assert.deepEqual(later.past[0].calls?.map((c) => c.line), [2]);
    const awaited = await run('/Programa.cs', 'class Programa\n{\n}\n', [
      { frames: [{ name: 'Notas.dll!Programa.Soma(int a) Line 10', line: 10 }, vsdbg('[Pilha de Chamadas Assíncrona]'), { name: '[Assíncrona] Notas.dll!Programa.Main() Line 24', line: 24 }] },
    ]);
    assert.deepEqual(awaited.past[0].calls?.map((c) => c.name), ['Soma']);
  });
});

describe('o que a função devolveu', () => {
  it('undefined e None de quem não tem return ficam de fora; o return None escrito, não', async () => {
    const code = (body: string) => `def acha(x):\n    ${body}\n\nacha(1)\n`;
    const back: Stop = { frames: [{ name: '<module>', line: 4, vars: [{ name: '(return) acha', value: 'None', type: 'NoneType' }] }] };
    const inside: Stop = { frames: [{ name: 'acha', line: 2 }, { name: '<module>', line: 4 }] };
    assert.deepEqual(await phrases('/a.py', code('print(x)'), [inside, back]), ['acha terminou. Quem chamou continua de onde parou.']);
    assert.deepEqual(await phrases('/a.py', code('return None'), [inside, back]), ['acha terminou e devolveu None. Quem chamou continua de onde parou.']);
  });

  it('no Java do Windows e do macOS o valor vem como "⎯►soma()": é o que a função devolveu, e não uma variável', async () => {
    const java = 'class Volta {\n    static int soma(int a, int b) {\n        return a + b;\n    }\n    static void mostra(int n) {\n        int z = n;\n    }\n    public static void main(String[] args) {\n        int x = soma(1, 2);\n        lista.removeIf(n -> n > 2);\n        mostra(x);\n        int y = x;\n    }\n}\n';
    const main = (line: number, ...vars: Var[]): FrameNow => ({ name: 'Volta.main(String[])', line, vars });
    const gave = (name: string, value: string, type = 'int'): Var => ({ name: `${name}()`, value, type });
    const inSoma: Stop = { frames: [{ name: 'Volta.soma(int,int)', line: 3, vars: [num('a', 1), num('b', 2)] }, main(9)] };
    for (const arrow of ['⎯►', '->']) {
      const back: Stop = { frames: [main(9, gave(`${arrow}soma`, '3'))] };
      assert.deepEqual(await phrases('/Volta.java', java, [inSoma, back]), ['soma terminou e devolveu 3. A chamada de main continua de onde parou.']);
      assert.deepEqual(await phrases('/Volta.java', java, [inSoma, back, { frames: [main(10, num('x', 3))] }]), ['x foi criada valendo 3.']);
      // O que a biblioteca chamou por dentro, e o void, não interessam.
      assert.deepEqual(await phrases('/Volta.java', java, [{ frames: [main(10, num('x', 3))] }, { frames: [main(11, gave(`${arrow}test`, 'true', 'boolean'), num('x', 3))] }]), ['lista.removeIf(...) rodou inteira, e nenhuma variável do painel mudou.']);
      const inMostra: Stop = { frames: [{ name: 'Volta.mostra(int)', line: 7, vars: [num('n', 3)] }, main(11, num('x', 3))] };
      assert.deepEqual(await phrases('/Volta.java', java, [inMostra, { frames: [main(11, gave(`${arrow}mostra`, 'void', 'void'), num('x', 3))] }]), ['mostra terminou. A chamada de main continua de onde parou.']);
    }
  });

  /** Uma função do C# parada na chave que a fecha, e o passo seguinte, já em quem chamou. O vsdbg põe o que ela devolveu nas locais de lá. */
  const csharp = (lines: string[]) => `class Program\n{\n${lines.map((l) => `    ${l}\n`).join('')}}\n`;
  const net = (name: string, line: number, ...vars: Var[]): FrameNow => ({ name: `Volta.dll!Exemplos.Program.${name} Line ${line}`, line, vars, scope: 'Locals' });
  const came = (source: string, from: FrameNow, back: FrameNow) => phrases('/Program.cs', source, [{ frames: [from, { ...back, vars: [] }] }, { frames: [back] }]);

  it('C#: a função que parou na chave do fim diz o que devolveu', async () => {
    const source = csharp(['static int Fat(int n)', '{', '    return 6;', '}', 'static No Procura(int n)', '{', '    return null;', '}', 'static void Nada()', '{', '    int z = 1;', '}', 'static void Main()', '{', '    int f = Fat(3);', '    No no = Procura(1);', '    Nada();', '    int Local(int k)', '    {', '        return k + f;', '    }', '    int l = Local(1);', '    Func<int, int> dobro = n =>', '    {', '        return n * 2;', '    };', '    int d = dobro(4);', '}']);
    const gave = (name: string, value: string, type: string): Var => ({ name: `Exemplos.Program.${name} returned [${type}]`, value, type });
    const back = (from: FrameNow, line: number, ...vars: Var[]) => came(source, from, net('Main()', line, ...vars));
    assert.deepEqual(await back(net('Fat(int n)', 6, num('n [int]', 3)), 17, gave('Fat', '6', 'int')), ['Fat terminou e devolveu 6. A chamada de Main continua de onde parou.']);
    // Quem não devolve nada não aparece na lista: o null que vem é o do return.
    assert.deepEqual(await back(net('Procura(int n)', 10, num('n [int]', 1)), 18, gave('Procura', 'null', 'No')), ['Procura terminou e devolveu null. A chamada de Main continua de onde parou.']);
    assert.deepEqual(await back(net('Nada()', 14, num('z [int]', 1)), 19), ['Nada terminou. A chamada de Main continua de onde parou.']);
    assert.deepEqual(await back(net('Main.__Local|9_1(int k)', 23, num('k [int]', 1)), 24, gave('Main.__Local|9_1', '8', 'int')), ['Local terminou e devolveu 8. A chamada de Main continua de onde parou.']);
    assert.deepEqual(await back(net('Main.AnonymousMethod__9_0(int n)', 28, num('n [int]', 4)), 29, gave('Main.AnonymousMethod__9_0', '8', 'int')), ['A função sem nome terminou e devolveu 8. A chamada de Main continua de onde parou.']);
    // Um valor que não é de quem saiu da pilha não é contado.
    assert.deepEqual(await back(net('Nada()', 14, num('z [int]', 1)), 19, gave('Main.AnonymousMethod__9_0', '8', 'int')), ['Nada terminou. A chamada de Main continua de onde parou.']);
    assert.deepEqual(await back(net('Fat(int n)', 6, num('n [int]', 3)), 17, { name: 'int.ToString returned [string]', value: '"6"', type: 'string' }), ['Fat terminou. A chamada de Main continua de onde parou.']);
  });

  it('C#: a árvore de recursão mostra o que cada chamada devolveu', async () => {
    const source = csharp(['static int Fib(int n)', '{', '    if (n < 2) return n;', '    return Fib(n - 1) + Fib(n - 2);', '}', 'static void Main()', '{', '    int f = Fib(2);', '}']);
    const fib = (line: number, n: number, ...vars: Var[]) => net('Fib(int n)', line, ...vars, num('n [int]', n));
    const gave = (value: number): Var => ({ name: 'Exemplos.Program.Fib returned [int]', value: String(value), type: 'int' });
    const main = net('Main()', 10);
    const { past } = await run('/Program.cs', source, [
      { frames: [main] },
      { frames: [fib(4, 2), main] },
      { frames: [fib(4, 1), fib(6, 2), main] },
      { frames: [fib(7, 1), fib(6, 2), main] },
      { frames: [fib(6, 2, gave(1)), main] },
      { frames: [fib(4, 0), fib(6, 2), main] },
      { frames: [fib(7, 0), fib(6, 2), main] },
      { frames: [fib(6, 2, gave(0)), main] },
      { frames: [fib(7, 2), main] },
      { frames: [net('Main()', 10, gave(1))] },
    ]);
    const told = (n: CallNode): string[] => [`${n.label} = ${n.returned}`, ...n.children.flatMap(told)];
    assert.deepEqual(buildCallTree(past)?.root.children.flatMap(told), ['Fib(2) = 1', 'Fib(1) = 1', 'Fib(0) = 0']);
  });

  it('C#: o true e o false de um iterador são do debugger, e não o que a função devolveu', async () => {
    const source = csharp(['static IEnumerable<int> Conta(int ate)', '{', '    if (ate < 0)', '    {', '        yield break;', '    }', '    yield return ate;', '}', 'static IEnumerable<int> Uma() { yield return 1; }', 'static void Main()', '{', '    foreach (var x in Conta(2))', '    {', '        Console.WriteLine(x);', '    }', '}']);
    const step = (name: string, line: number, value: string) =>
      came(source, net(name, line, num('ate [int]', 2)), net('Main()', 14, { name: `Exemplos.Program.${name.replace(/\(.*/, '')} returned [bool]`, value, type: 'bool' }));
    assert.deepEqual(await step('Conta(int ate)', 9, 'true'), ['Conta entregou um valor com yield e pausou: ela continua dali quando pedirem o próximo.']);
    assert.deepEqual(await step('Conta(int ate)', 10, 'false'), ['Conta terminou. A chamada de Main continua de onde parou.']);
    // O yield break não entrega nada: ele acaba com a função.
    assert.deepEqual(await step('Conta(int ate)', 7, 'false'), ['Conta terminou. A chamada de Main continua de onde parou.']);
    // Numa linha só, o nome dela está na linha que rodou.
    assert.deepEqual(await step('Uma()', 11, 'true'), ['Uma entregou um valor com yield e pausou: ela continua dali quando pedirem o próximo.']);
  });

  it('função devolvida aparece sem o endereço de memória, e função interna da biblioteca não é contada', async () => {
    const code = 'def contador():\n    return mais\n\nc = contador()\n';
    const back = (name: string): Stop => ({ frames: [{ name: '<module>', line: 4, vars: [{ name: `(return) ${name}`, value: '<function contador.<locals>.mais at 0x000001BB9588B240>', type: 'function' }] }] });
    assert.deepEqual(await phrases('/a.py', code, [{ frames: [{ name: 'contador', line: 2 }, { name: '<module>', line: 4 }] }, back('contador')]), ['contador terminou e devolveu <function mais>. Quem chamou continua de onde parou.']);
    assert.deepEqual(await phrases('/a.py', code, [{ frames: [{ name: '<module>', line: 1 }] }, back('decorating_function')]), ['A função contador foi criada. O código dela só roda quando alguém a chamar.']);
  });
});

describe('corpo de uma classe no Python', () => {
  const py = 'class No:\n    total = 0\n    def __init__(self):\n        self.v = 1\nn = No()\n';

  it('montar a classe não é chamar uma função', async () => {
    const body: Stop = { frames: [{ name: 'No', line: 2 }, { name: '<module>', line: 1 }] };
    assert.deepEqual(await phrases('/n.py', py, [{ frames: [{ name: '<module>', line: 1 }] }, body]), [
      'O programa está montando a classe No: as linhas soltas dela rodam agora, e o código de cada método só roda quando ele for chamado.',
    ]);
    assert.deepEqual(await phrases('/n.py', py, [body, { frames: [{ name: '<module>', line: 1 }] }]), ['A classe No ficou pronta.']);
  });
});
