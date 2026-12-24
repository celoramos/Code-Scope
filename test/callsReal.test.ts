import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { buildCallTree } from '../src/model/callTree';
import { makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';

/*
 * Pilhas como o js-debug, o debugpy e o Java Debugger mandam: o quadro do topo primeiro, com
 * totalFrames, e só os níveis pedidos.
 */

type Var = { name: string; value: string; type?: string; variablesReference?: number };
type Stop = { frames: { name: string; line: number; vars?: Var[]; scope?: string; file?: string }[]; paging?: boolean; total?: boolean };

const num = (name: string, value: number): Var => ({ name, value: String(value), type: 'int' });

async function run(file: string, code: string, stops: Stop[]): Promise<{ frame: Frame; past: Snapshot[]; asked: number }> {
  const history = new History();
  const past: Snapshot[] = [];
  let asked = 0;
  for (const stop of stops) {
    const all = stop.frames.map((f, i) => ({ id: i + 1, name: f.name, line: f.line, source: { path: f.file ?? file } }));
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
    const debugType = file.endsWith('.py') ? 'debugpy' : file.endsWith('.js') ? 'pwa-node' : 'java';
    const step = await collectStep(session, 1, { debugType, limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code), previous: history.last() });
    history.push(step!.snapshot);
    past.push(step!.snapshot);
  }
  return { frame: makeFrame(history.current()!), past, asked };
}
const phrases = async (file: string, code: string, stops: Stop[]) => (await run(file, code, stops)).frame.explanation;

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
    const other = deep(21, 3);
    other.frames[0].vars = [num('n', 19)];
    assert.ok((await phrases('/f.py', fat, [deep(21), other])).includes('n recuou de 20 para 19.'));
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
    assert.deepEqual(await phrases('/a.py', py, [{ frames: [{ name: 'busca', line: 2 }, { name: '<module>', line: 9 }] }, { frames: [{ name: '<module>', line: 9 }] }]), [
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

describe('o que a função devolveu', () => {
  it('undefined e None de quem não tem return ficam de fora; o return None escrito, não', async () => {
    const code = (body: string) => `def acha(x):\n    ${body}\n\nacha(1)\n`;
    const back: Stop = { frames: [{ name: '<module>', line: 4, vars: [{ name: '(return) acha', value: 'None', type: 'NoneType' }] }] };
    const inside: Stop = { frames: [{ name: 'acha', line: 2 }, { name: '<module>', line: 4 }] };
    assert.deepEqual(await phrases('/a.py', code('print(x)'), [inside, back]), ['acha terminou. Quem chamou continua de onde parou.']);
    assert.deepEqual(await phrases('/a.py', code('return None'), [inside, back]), ['acha terminou e devolveu None. Quem chamou continua de onde parou.']);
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
