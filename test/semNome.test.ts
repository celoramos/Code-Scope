import * as assert from 'node:assert/strict';
import { functionName } from '../src/debug/dapCollector';
import { makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import { stepOf, type Raw } from './debuggerFalso';

/*
 * A função que o aluno não batizou: a lambda, a arrow, o bloco. Cada debugger inventa um nome para ela, e vários
 * usam o mesmo nome para todas. Os nomes daqui foram copiados dos debuggers reais.
 */

interface Call {
  name: string;
  line: number;
  vars?: Record<string, number | string>;
}
interface Stop {
  /** Do topo para baixo. */
  frames: Call[];
  /** Por que parou: "breakpoint" é o F5. */
  reason?: string;
}
interface Program {
  type: string;
  file: string;
  scope: string;
  source: string;
}

async function run({ type, file, scope, source }: Program, stops: Stop[]): Promise<{ frame: Frame; past: Snapshot[] }> {
  const history = new History();
  const past: Snapshot[] = [];
  const number = type === 'pwa-node' || type === 'lua' ? 'number' : 'int';
  const locals = (vars: Call['vars'] = {}) => ({ [scope]: Object.entries(vars).map(([name, value]): Raw => ({ name, value: String(value), type: typeof value === 'number' ? number : 'string' })) });
  for (const { frames, reason } of stops) {
    const [top, ...below] = frames.map((f) => locals(f.vars));
    const { snapshot } = await stepOf({ type, file, source, line: frames[0].line, frames: frames.map(({ name, line }) => ({ name, line })), scopes: top, below, previous: history.last(), reason });
    history.push(snapshot);
    past.push(snapshot);
  }
  return { frame: makeFrame(history.current()!), past };
}
const phrases = async (program: Program, ...stops: Stop[]) => (await run(program, stops)).frame.explanation;

const java = (source: string): Program => ({ type: 'java', file: '/Notas.java', scope: 'Local', source });
const csharp = (source: string): Program => ({ type: 'coreclr', file: '/Program.cs', scope: 'Locals', source });
const dart = (source: string): Program => ({ type: 'dart', file: '/notas.dart', scope: 'Locals', source });
const go = (source: string): Program => ({ type: 'go', file: '/main.go', scope: 'Locals', source });
const php = (source: string): Program => ({ type: 'php', file: '/notas.php', scope: 'Locals', source });
const lua = (source: string): Program => ({ type: 'lua', file: '/notas.lua', scope: 'Local', source });
const js = (source: string): Program => ({ type: 'pwa-node', file: '/notas.js', scope: 'Local', source });
const python = (source: string): Program => ({ type: 'debugpy', file: '/notas.py', scope: 'Locals', source });
const gdb = (source: string): Program => ({ type: 'cppdbg', file: '/notas.cpp', scope: 'Locals', source });
const lldb = (file: string, source: string): Program => ({ type: 'lldb', file, scope: 'Local', source });

const AGAIN = 'A função sem nome terminou. O programa entrou nela de novo, agora com n = 3.';

describe('função sem nome', () => {
  const LOCAL: [string, Program, string, string, number][] = [
    ['Lua', lua('percorre(notas, function(n)\n  local soma = n\n  soma = soma + 2\n  print(soma)\nend)\n'), '(called from C)', '(main)', 3],
    ['Dart', dart('void main() {\n  notas.forEach((n) {\n    var soma = n;\n    soma += 2;\n    print(soma);\n  });\n}\n'), 'main.<anonymous closure>', 'main', 4],
    ['PHP', php('<?php\narray_map(function ($n) {\n  $soma = $n;\n  $soma += 2;\n  return $soma;\n}, $notas);\n'), '{closure:/notas.php:2-6}', '{main}', 4],
    ['Rust', lldb('/notas.rs', 'fn main() {\n    notas.iter().for_each(|n| {\n        let mut soma = *n;\n        soma += 2;\n        println!("{}", soma);\n    });\n}\n'), 'notas::main::{closure#0}', 'notas::main', 4],
  ];
  for (const [language, program, name, caller, line] of LOCAL)
    it(`${language}: a variável dela que muda de valor não é outra chamada`, async () => {
      const sigil = language === 'PHP' ? '$' : '';
      const at = (now: number, soma: number): Stop => ({ frames: [{ name, line: now, vars: { [`${sigil}n`]: 5, [`${sigil}soma`]: soma } }, { name: caller, line: 2 }] });
      assert.deepEqual(await phrases(program, at(line, 5), at(line + 1, 7)), [`${sigil}soma mudou de 5 para 7.`]);
    });

  describe('a chamada seguinte, no mesmo lugar da pilha, é outra chamada', () => {
    const main = 'Notas.main(String[])';
    const lambda = 'Notas.lambda$main$0(Integer)';

    it('Java no IntelliJ, numa linha só', async () => {
      const program = java('class Notas {\n  static void main() {\n    notas.forEach(n -> System.out.println(n));\n  }\n}\n');
      const at = (n: number): Stop => ({ frames: [{ name: lambda, line: 3, vars: { n } }, { name: main, line: 3 }] });
      assert.deepEqual(await phrases(program, at(7), at(3)), [AGAIN]);
    });

    it('Java no IntelliJ, da chave que fecha para a primeira linha', async () => {
      const program = java('class Notas {\n  static void main() {\n    notas.forEach(n -> {\n      int dobro = n * 2;\n      System.out.println(dobro);\n    });\n  }\n}\n');
      const at = (line: number, vars: Call['vars']): Stop => ({ frames: [{ name: lambda, line, vars }, { name: main, line: 3 }] });
      assert.deepEqual(await phrases(program, at(6, { n: 7, dobro: 14 }), at(4, { n: 3 })), [AGAIN]);
      // Com o mesmo valor, quem diz é a chave.
      assert.deepEqual(await phrases(program, at(6, { n: 3, dobro: 6 }), at(4, { n: 3 })), [AGAIN]);
    });

    it('C#, numa linha só', async () => {
      const program = csharp('class Programa\n{\n    static void Main()\n    {\n        notas.ForEach(n => Console.WriteLine(n));\n    }\n}\n');
      const at = (n: number): Stop => ({ frames: [{ name: 'Linq.dll!Programa.Main.AnonymousMethod__1_0(int n) Line 5', line: 5, vars: { n } }, { name: 'Linq.dll!Programa.Main() Line 5', line: 5 }] });
      assert.deepEqual(await phrases(program, at(7), at(3)), [AGAIN]);
    });

    it('Go, do return de uma para o começo da outra', async () => {
      const program = go('package main\n\nfunc main() {\n\tsort.Slice(notas, func(i, j int) bool {\n\t\ta := notas[i]\n\t\treturn a < notas[j]\n\t})\n}\n');
      const at = (line: number, vars: Call['vars']): Stop => ({ frames: [{ name: 'main.main.func1', line, vars }, { name: 'main.main', line: 4 }], reason: 'breakpoint' });
      assert.deepEqual(await phrases(program, at(6, { i: 1, j: 0, a: 3 }), at(5, { i: 1, j: 0 })), ['A função sem nome terminou. O programa entrou nela de novo, agora com i = 1, j = 0.']);
    });

    it('Python, F5 de um breakpoint até ele de novo', async () => {
      const program = python('def soma(a, b):\n    total = a + b\n    return total\nfor i in range(3):\n    soma(i, 1)\n');
      const at = (a: number): Stop => ({ frames: [{ name: 'soma', line: 2, vars: { a, b: 1 } }, { name: '<module>', line: 5 }], reason: 'breakpoint' });
      assert.deepEqual(await phrases(program, at(0), at(1)), ['soma terminou. O programa entrou nela de novo, agora com a = 1, b = 1.']);
    });
  });

  describe('o parâmetro que a própria função muda continua na mesma chamada', () => {
    const CASES: [string, Program, string, string, [number, number]][] = [
      ['n = n - 1', lua('conta(function(n)\n  while n > 0 do\n    n = n - 1\n  end\nend)\n'), '(called from C)', '(main)', [3, 2]],
      ['n--, no cabeçalho do for', js('conta((n) => {\n  for (; n > 0; n--) {\n    soma(n);\n  }\n});\n'), '<anonymous>', 'principal', [3, 2]],
      ['n >>= 1', gdb('int bits(int n) {\n  int total = 0;\n  while (n > 0) {\n    total += n & 1;\n    n >>= 1;\n  }\n  return total;\n}\nint main() {\n  bits(6);\n}\n'), 'bits(int n)', 'main()', [5, 3]],
      ['outra função que o recebe por referência', gdb('void menos(int &x) { x--; }\nvoid conta(int n) {\n  while (n > 0) {\n    menos(n);\n  }\n}\nint main() {\n  conta(3);\n}\n'), 'conta(int n)', 'main()', [4, 3]],
      ['&n', go('package main\n\nfunc conta(n int) {\n\tfor n > 0 {\n\t\tmenos(&n)\n\t}\n}\n'), 'main.conta', 'main.main', [5, 4]],
    ];
    for (const [how, program, name, caller, [from, to]] of CASES)
      it(how, async () => {
        const at = (line: number, n: number): Stop => ({ frames: [{ name, line, vars: { n } }, { name: caller, line: 1 }] });
        const { frame } = await run(program, [at(from, 6), at(to, 3)]);
        assert.deepEqual(frame.calls, []);
        assert.match(frame.explanation.join(' '), /\bn (?:mudou|avançou|voltou)/);
      });
  });

  it('só os parâmetros dela são os dados da chamada, e não as variáveis de fora que ela usa', async () => {
    const program = java('class Notas {\n  static void main() {\n    xs.forEach(x -> {\n      ys.forEach(y -> {\n        soma(x, y);\n      });\n    });\n  }\n}\n');
    const { frame, past } = await run(program, [
      { frames: [{ name: 'Notas.lambda$main$1(Integer)', line: 4, vars: { x: 1 } }, { name: 'Notas.main(String[])', line: 3 }] },
      { frames: [{ name: 'Notas.lambda$main$0(Integer,Integer)', line: 5, vars: { x: 1, y: 2 } }, { name: 'Notas.lambda$main$1(Integer)', line: 4, vars: { x: 1 } }, { name: 'Notas.main(String[])', line: 3 }] },
    ]);
    assert.deepEqual(frame.explanation, ['O programa entrou numa função sem nome, com y = 2. Quem chamou fica esperando ela terminar.']);
    assert.deepEqual(past[1].calls?.map((c) => c.args ?? c.vars.map((v) => v.name)), [[], ['x'], ['y']]);
  });

  it('duas em lugares diferentes do código não são a mesma, nem quando o debugger dá o mesmo nome', async () => {
    const program = js('setTimeout(() => {\n  a();\n}, 1);\nsetTimeout(() => {\n  b();\n}, 2);\n');
    const at = (line: number): Stop => ({ frames: [{ name: '<anonymous>', line }] });
    assert.deepEqual((await run(program, [at(2), at(5)])).frame.calls.map((c) => c.kind), ['return', 'call']);
    assert.deepEqual((await run(program, [at(2), at(3)])).frame.calls, []);
  });

  it('o ramo do switch com seta não é uma função', async () => {
    const program = java('class Notas {\n  static void conta(int n) {\n    for (int i = 0; i < n; i++) {\n      switch (i) {\n        case 1 -> {\n          a();\n        }\n        default -> {\n          b();\n        }\n      }\n    }\n  }\n}\n');
    const { past } = await run(program, [{ frames: [{ name: 'Notas.conta(int)', line: 7, vars: { n: 3, i: 1 } }] }, { frames: [{ name: 'Notas.conta(int)', line: 10, vars: { n: 3, i: 2 } }] }]);
    assert.deepEqual(past.map((s) => s.ends), [undefined, undefined]);
  });
});

describe('o nome que o compilador inventou', () => {
  it('lambda do C#, do gdb e do CodeLLDB', async () => {
    const entered = 'O programa entrou numa função sem nome, com a = 3, b = 7. Quem chamou fica esperando ela terminar.';
    const cs = csharp('class Programa\n{\n    static void Main()\n    {\n        notas.Sort((a, b) =>\n        {\n            return a - b;\n        });\n    }\n}\n');
    const main = { name: 'Linq.dll!Programa.Main() Line 5', line: 5 };
    assert.deepEqual(await phrases(cs, { frames: [main] }, { frames: [{ name: 'Linq.dll!Programa.Main.AnonymousMethod__1_1(int a, int b) Line 7', line: 7, vars: { a: 3, b: 7 } }, main] }), [entered]);

    const source = 'int main() {\n  std::sort(v.begin(), v.end(), [](int a, int b) {\n    bool antes = a < b;\n    return antes;\n  });\n}\n';
    const vars = { a: 3, b: 7 };
    const inGdb = { name: 'operator()(const struct {...} * const __closure, int a, int b)', line: 3, vars };
    assert.deepEqual(await phrases(gdb(source), { frames: [{ name: 'main()', line: 2 }] }, { frames: [inGdb, { name: 'main()', line: 2 }] }), [entered]);
    assert.deepEqual(await phrases(lldb('/notas.cpp', source), { frames: [{ name: 'main', line: 2 }] }, { frames: [{ name: 'operator()', line: 3, vars }, { name: 'main', line: 2 }] }), [entered]);
  });

  it('a linha no fim do nome, do C# e do Visual C++, não faz dela outra função', async () => {
    const source = 'class Programa\n{\n    static void Main()\n    {\n        notas.ForEach(n =>\n        {\n            Console.WriteLine(n);\n            Console.WriteLine(n);\n        });\n    }\n}\n';
    const at = (line: number): Stop => ({ frames: [{ name: `Linq.dll!Programa.Main.AnonymousMethod__1_0(int n) Line ${line}`, line, vars: { n: 7 } }, { name: 'Linq.dll!Programa.Main() Line 5', line: 5 }] });
    assert.deepEqual((await run(csharp(source), [at(7), at(8)])).frame.calls, []);
    const visual = (line: number) => functionName(`notas.exe!main::__l2::<lambda_1>::operator()(int a, int b) Line ${line}`);
    assert.deepEqual(visual(8), visual(9));
    assert.equal(visual(8).kind, 'anonymous');
  });

  it('C# sem Main: o arquivo é o programa, e a função tem o nome que o aluno deu', async () => {
    const program = csharp('int total = Soma(1, 2);\nConsole.WriteLine(total);\n\nstatic int Soma(int a, int b)\n{\n    int total = a + b;\n    return total;\n}\n');
    const main = { name: 'Topo.dll!Program.<Main>$(string[] args) Line 1', line: 1 };
    // A que usa uma variável de fora vem com um número só: "|1".
    for (const id of ['|0_0', '|1']) {
      const soma = { name: `Topo.dll!Program.<Main>$.__Soma${id}(int a, int b) Line 5`, line: 5, vars: { a: 1, b: 2, total: 0 } };
      assert.deepEqual(await phrases(program, { frames: [main] }, { frames: [soma, main] }), ['O programa entrou na função Soma, com a = 1, b = 2. Quem chamou fica esperando ela terminar.']);
      assert.deepEqual(await phrases(program, { frames: [soma, main] }, { frames: [main] }), ['Soma terminou. Quem chamou continua de onde parou.']);
    }
    assert.deepEqual((await run(program, [{ frames: [main] }])).past[0].calls?.map((c) => c.program), [true]);
  });
});
