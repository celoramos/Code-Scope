import * as assert from 'node:assert/strict';
import type { DapStackFrame } from '../src/debug/dap';
import { buildCallTree } from '../src/model/callTree';
import { makeFrame } from '../src/model/frame';
import { DEFAULT_FRAME_OPTIONS } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import { stepOf, type Raw } from './debuggerFalso';

/*
 * Quem chamou, quando ninguém chamou: a função que pausa num await sai da pilha com quem espera por ela, e volta
 * sozinha; a do setTimeout e a do then rodam quando chega a vez delas. As pilhas foram copiadas dos debuggers reais.
 */

type Values = Record<string, number | string>;
/** Um quadro, do jeito que o debugger manda, e as variáveis dele. */
type Level = Partial<DapStackFrame> & { name: string; vars?: Values; module?: true };
interface Program {
  type: string;
  file: string;
  scope: string;
  source: string;
}
interface Stop {
  frames: Level[];
  /** Por que parou: "breakpoint" é o F5. */
  reason?: string;
}

async function walk({ type, file, scope, source }: Program, stops: Stop[]): Promise<{ history: History; past: Snapshot[] }> {
  const history = new History();
  const past: Snapshot[] = [];
  const number = type === 'pwa-node' ? 'number' : 'int';
  const scopeOf = ({ vars = {}, module }: Level) => ({ [module ? 'Module' : scope]: Object.entries(vars).map(([name, value]): Raw => ({ name, value: String(value), type: typeof value === 'number' ? number : 'string' })) });
  for (const { frames, reason = 'step' } of stops) {
    const [top, ...below] = frames.map(scopeOf);
    const { snapshot } = await stepOf({ type, file, source, line: frames[0].line ?? 1, frames: frames.map(({ vars: _vars, module: _module, ...f }) => f), scopes: top, below, past, reason });
    history.push(snapshot);
    past.push(snapshot);
  }
  return { history, past };
}
const said = async (program: Program, stops: Stop[], language: 'pt' | 'en' = 'pt') => makeFrame((await walk(program, stops)).history.current()!, { ...DEFAULT_FRAME_OPTIONS, language }).explanation;

const at = (...frames: Level[]): Stop => ({ frames });
/** A mesma parada, depois de um F5. */
const jump = (...frames: Level[]): Stop => ({ frames, reason: 'breakpoint' });

const inNode = (name: string): Level => ({ name, line: 514, source: { path: '<node_internals>/timers', presentationHint: 'deemphasize' } });
/** O que o js-debug e o Dart-Code põem entre a função e quem a marcou para depois. */
const gap = (name: string): Level => ({ name, line: 0, source: undefined, presentationHint: 'label' });
const external: Level = { name: '[External Code]', line: 0, source: undefined, presentationHint: 'subtle' };

const pausou = (name: string) => `${name} chegou a um await e pausou: ela continua dali quando a espera acabar, e enquanto isso o resto do programa anda.`;
const DEPOIS = 'Ela tinha ficado marcada para rodar depois, e a vez dela chegou agora.';

const js = (source: string, file = '/pedidos.js'): Program => ({ type: 'pwa-node', file, scope: 'Local', source });
const python = (source: string): Program => ({ type: 'debugpy', file: '/pedidos.py', scope: 'Locals', source });
const csharp = (source: string): Program => ({ type: 'coreclr', file: '/Program.cs', scope: 'Locals', source });
const dart = (source: string): Program => ({ type: 'dart', file: '/pedidos.dart', scope: 'Locals', source });

const CHAIN = js(`const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function busca(id) {
  console.log('buscando', id);
  await espera(20);
  return id * 2;
}
async function principal() {
  const r = await busca(21);
  console.log(r);
}
principal();
console.log('fim');
`);
const module = (line: number): Level => ({ name: '<anonymous>', line, module: true });
const principal = (line: number, vars: Values = {}): Level => ({ name: 'global.principal', line, vars });
const busca = (line: number): Level => ({ name: 'global.busca', line, vars: { id: 21 } });
const starting = (line: number): Level[] => [busca(line), principal(8), module(11), inNode('wrapModuleLoad')];
const resumed: Level[] = [busca(5), gap('await'), { name: 'principal', line: 8 }, module(11), inNode('wrapModuleLoad')];

describe('await: quem sai da pilha pode só ter pausado', () => {
  it('JavaScript: quem esperava num await pausa junto, e não termina', async () => {
    const story = [pausou('busca'), 'principal esperava por ela num await e pausou junto.', 'busca voltou a rodar de onde tinha pausado, com id = 21.'];
    assert.deepEqual(await said(CHAIN, [at(...starting(4)), at(...resumed)]), story);
    // Com o F5, a linha de antes não tem await: quem conta que ela pausou é ela voltar.
    assert.deepEqual(await said(CHAIN, [at(...starting(3)), jump(...resumed)]), story);
    assert.deepEqual(await said(CHAIN, [at(...starting(4)), at(...resumed)], 'en'), [
      'busca reached an await and paused: it continues from there when the wait is over, and meanwhile the rest of the program runs.',
      'principal was waiting for it in an await and paused too.',
      'busca is running again from where it had paused, with id = 21.',
    ]);
  });

  it('no Node, a fila que chama a função de volta às vezes aparece embaixo dela, e não é quem esperava', async () => {
    const queue = (name: string, file: string): Level => ({ name, line: 104, source: { path: `<node_internals>/internal/${file}`, presentationHint: 'deemphasize' } });
    const microtask = [queue('process.processTicksAndRejections', 'process/task_queues')];
    const timer = [queue('runNextTicks', 'process/task_queues'), queue('process.processTimers', 'timers')];
    for (const by of [microtask, timer])
      assert.deepEqual(await said(CHAIN, [at(...starting(4)), jump(resumed[0], ...by, ...resumed.slice(1))]), [pausou('busca'), 'principal esperava por ela num await e pausou junto.', 'busca voltou a rodar de onde tinha pausado, com id = 21.']);
  });

  it('a que voltou termina sem devolver nada a quem chamou: quem esperava volta a rodar', async () => {
    const back: Level[] = [principal(9, { r: 42 }), gap('await'), module(11), inNode('wrapModuleLoad')];
    assert.deepEqual(await said(CHAIN, [at(...resumed), at(...back)]), ['busca terminou.', 'principal voltou a rodar de onde tinha pausado, com r = 42.']);
    const ending = [{ ...busca(5), vars: { id: 21, 'Return value': 'Promise' } }, ...resumed.slice(1)];
    assert.deepEqual(await said(CHAIN, [at(...resumed), at(...ending)]), ['busca chegou ao fim. Quem estiver esperando por ela num await já pode continuar.']);
    assert.deepEqual(await said(CHAIN, [at(...ending), at(...back)]), ['busca terminou.', 'principal voltou a rodar de onde tinha pausado, com r = 42.']);
  });

  it('quem guardou a promessa para esperar depois não entra na conta; quem não tem await terminou', async () => {
    const later = js(CHAIN.source.replace('const r = await busca(21);', 'const p = busca(21); const r = await p;').replace('const r = await p;\n', '\n  const r = await p;\n'));
    assert.deepEqual(await said(later, [at(...starting(4)), at(...resumed)]), [pausou('busca'), 'busca voltou a rodar de onde tinha pausado, com id = 21.']);
    const sync = js(CHAIN.source.replace('async function principal() {\n  const r = await busca(21);', 'function principal() {\n  const r = busca(21);'));
    assert.deepEqual(await said(sync, [at(...starting(4)), at(...resumed)]), [pausou('busca'), 'principal terminou.', 'busca voltou a rodar de onde tinha pausado, com id = 21.']);
  });

  it('return await: a linha é a mesma, e ela voltou para devolver', async () => {
    const program = js('async function busca(id) {\n  return await espera(id);\n}\nasync function principal() {\n  const r = await busca(21);\n  console.log(r);\n}\nprincipal();\n');
    const waiting: Level = { name: 'principal', line: 5 };
    const back: Level[] = [{ ...busca(2), vars: { id: 21, 'Return value': 21 } }, gap('await'), waiting, module(8)];
    assert.deepEqual(await said(program, [at(busca(2), waiting, module(8)), at(...back)]), [pausou('busca'), 'principal esperava por ela num await e pausou junto.', 'busca voltou a rodar de onde tinha pausado, com id = 21.']);
    assert.deepEqual(await said(program, [at(...back), at({ name: 'principal', line: 6, vars: { r: 21 } }, gap('await'), module(8))]), ['busca terminou.', 'principal voltou a rodar de onde tinha pausado, com r = 21.']);
  });

  it('na recursão, conta quantas esperavam, e quem anda depois é outra chamada', async () => {
    const program = js('async function desce(n) {\n  if (n > 0) await desce(n - 1);\n  else await espera(1);\n  console.log(n);\n}\ndesce(2);\n');
    const desce = (n: number, line: number): Level => ({ name: 'desce', line, vars: { n } });
    const back = at(desce(0, 4), gap('await'), desce(1, 2), gap('await'), desce(2, 2), gap('await'), module(6));
    assert.deepEqual(await said(program, [at(desce(0, 3), desce(1, 2), desce(2, 2), module(6)), back]), [pausou('desce'), '2 chamadas esperavam por ela num await e pausaram junto.', 'desce voltou a rodar de onde tinha pausado, com n = 0.']);
    assert.deepEqual(await said(program, [back, at(desce(1, 4), gap('await'), desce(2, 2), gap('await'), module(6))]), ['desce terminou.', 'Agora anda outra chamada de desce, com n = 1.']);
  });

  it('muitas de uma vez: conta as que terminaram, e só elas', async () => {
    const inside: Level[] = [{ name: '<anonymous>', line: 1, vars: { ok: 'ƒ' } }, { name: 'espera', line: 1, vars: { ms: 20 } }, ...starting(4)];
    assert.deepEqual(await said(CHAIN, [at(...inside), jump(...resumed)]), [
      '2 chamadas terminaram de uma vez.',
      pausou('busca'),
      'principal esperava por ela num await e pausou junto.',
      'busca voltou a rodar de onde tinha pausado, com id = 21.',
    ]);
  });

  it('num laço, a mesma linha com o F5 é a volta seguinte, depois de uma pausa', async () => {
    const c = csharp('class Program {\n    static async Task Tarefa(string nome) {\n        for (int i = 0; i < 2; i++) {\n            Console.WriteLine(i);\n            await Task.Delay(5);\n        }\n    }\n    static async Task Main() {\n        await Tarefa("a");\n    }\n}\n');
    const tarefa = (i: number): Level => ({ name: 'P.dll!Program.Tarefa(string nome) Line 4', line: 4, vars: { nome: '"a"', i } });
    const main: Level = { name: 'P.dll!Program.Main() Line 9', line: 9 };
    assert.deepEqual(await said(c, [jump(tarefa(0), main, external), jump(tarefa(1), { ...external, name: '[Async Call Stack]' }, { ...main, name: `[Async] ${main.name}` })]), [
      pausou('Tarefa'),
      'Main esperava por ela num await e pausou junto.',
      'Tarefa voltou a rodar de onde tinha pausado, com i = 1, nome = "a".',
    ]);
  });

  it('Dart e C#: o mesmo, com os rótulos deles', async () => {
    const d = dart('Future<int> busca(int id) async {\n  print(id);\n  await Future.delayed(Duration(milliseconds: 20));\n  return id * 2;\n}\n\nvoid main() async {\n  final r = await busca(21);\n  print(r);\n}\n');
    const story = [pausou('busca'), 'main esperava por ela num await e pausou junto.', 'busca voltou a rodar de onde tinha pausado, com id = 21.'];
    const dartBusca = (line: number): Level => ({ name: 'busca', line, vars: { id: 21 } });
    assert.deepEqual(await said(d, [at(dartBusca(2), { name: 'main', line: 8 }), jump(dartBusca(4), gap('<asynchronous gap>'), { name: 'main', line: 8 }, gap('<asynchronous gap>'))]), story);
    assert.deepEqual(await said(d, [at(dartBusca(4), gap('<asynchronous gap>'), { name: 'main', line: 8 }), at({ name: 'main', line: 9, vars: { r: 42 } }, gap('<asynchronous gap>'))]), ['busca terminou.', 'main voltou a rodar de onde tinha pausado, com r = 42.']);

    const c = csharp('class Programa\n{\n    static async Task Main()\n    {\n        var r = await Busca(21);\n        Console.WriteLine(r);\n    }\n    static async Task<int> Busca(int id)\n    {\n        Console.WriteLine(id);\n        await Task.Delay(20);\n        return id * 2;\n    }\n}\n');
    const net = (name: string, line: number, vars?: Values): Level => ({ name: `Espera.dll!Programa.${name} Line ${line}`, line, vars });
    const below: Level[] = [{ ...external, name: '[Pilha de Chamadas Assíncrona]' }, { name: '[Assíncrona] Espera.dll!Programa.Main() Line 5', line: 5 }];
    assert.deepEqual(await said(c, [at(net('Busca(int id)', 10, { id: 21 }), net('Main()', 5), external), jump(net('Busca(int id)', 12, { id: 21 }), ...below)]), [
      pausou('Busca'),
      'Main esperava por ela num await e pausou junto.',
      'Busca voltou a rodar de onde tinha pausado, com id = 21.',
    ]);
    // O vsdbg não mostra o valor devolvido: quem diz que a função acabou é o return que rodou.
    assert.deepEqual(await said(c, [at(net('Busca(int id)', 12, { id: 21 }), ...below), at(net('Busca(int id)', 13, { id: 21 }), ...below)]), ['Busca chegou ao fim. Quem estiver esperando por ela num await já pode continuar.']);
  });
});

describe('C#: quem espera sem await fica preso na linha', () => {
  const net = (name: string, line: number, vars?: Values): Level => ({ name: `Espera.dll!Programa.${name} Line ${line}`, line, vars });
  const soma = (line: number) => net('Soma(int a, int b)', line, { a: 1, b: 2 });
  const SOMA = '    static async Task<int> Soma(int a, int b)\n    {\n        await Task.Delay(5);\n        return a + b;\n    }\n}\n';
  const presa = (name: string, line: number) => `${name} ficou esperando a tarefa terminar, parada na linha ${line}.`;
  const VOLTOU = 'Soma voltou a rodar de onde tinha pausado, com a = 1, b = 2.';

  it('.Result, .Wait() e GetResult(): quem chamou não terminou, e volta quando a tarefa acaba', async () => {
    for (const wait of ['int r = Soma(1, 2).Result;', 'Soma(1, 2).Wait();', 'int r = Soma(1, 2).GetAwaiter().GetResult();', 'Task.WaitAll(Soma(1, 2));']) {
      const c = csharp(`class Programa\n{\n    static void Main()\n    {\n        ${wait}\n        Console.WriteLine(1);\n    }\n${SOMA}`);
      const main = (line: number) => net('Main()', line);
      assert.deepEqual(await said(c, [at(main(5)), jump(soma(11), external)]), [presa('Main', 5), VOLTOU]);
      assert.deepEqual(await said(c, [at(soma(10), main(5)), at(soma(11), external)]), [pausou('Soma'), presa('Main', 5), VOLTOU]);
      // O vsdbg volta para a mesma linha, com os mesmos valores, e não é outra chamada.
      for (const line of [5, 6]) assert.deepEqual(await said(c, [at(main(5)), jump(soma(11), external), at(soma(12)), at(main(line))]), ['Soma terminou.', 'Main voltou a rodar de onde tinha pausado.']);
    }
  });

  it('nos dois idiomas, e no arquivo sem Main', async () => {
    const c = csharp('int r = Soma(1, 2).Result;\nConsole.WriteLine(r);\n\nasync Task<int> Soma(int a, int b)\n{\n    await Task.Delay(5);\n    return a + b;\n}\n');
    const top = (line: number): Level => ({ name: `Espera.dll!Program.<Main>$(string[] args) Line ${line}`, line });
    const inner: Level = { name: 'Espera.dll!Program.<Main>$.__Soma|0_0(int a, int b) Line 7', line: 7, vars: { a: 1, b: 2 } };
    assert.deepEqual(await said(c, [at(top(1)), jump(inner, external)]), ['O arquivo Program.cs ficou esperando a tarefa terminar, parado na linha 1.', VOLTOU]);
    assert.deepEqual(await said(c, [at(top(1)), jump(inner, external)], 'en'), ['The file Program.cs is waiting for the task to finish, stopped at line 1.', 'Soma is running again from where it had paused, with a = 1, b = 2.']);
    assert.deepEqual(await said(c, [at(top(1)), jump(inner, external), at(top(2))]), ['Soma terminou.', 'O arquivo Program.cs voltou a rodar de onde tinha pausado.']);
  });

  it('quem está embaixo dela na pilha também espera', async () => {
    const c = csharp(`class Programa\n{\n    static void Main()\n    {\n        Mostra();\n    }\n    static void Mostra()\n    {\n        Soma(1, 2).Wait();\n    }\n${SOMA}`);
    const [mostra, main] = [(line: number) => net('Mostra()', line), net('Main()', 5)];
    assert.deepEqual(await said(c, [at(mostra(9), main), jump(soma(14), external)]), [presa('Mostra', 9), VOLTOU]);
    assert.deepEqual(await said(c, [at(mostra(9), main), jump(soma(14), external), at(mostra(10), main)]), ['Soma terminou.', 'Mostra voltou a rodar de onde tinha pausado.']);
  });

  it('Join() espera a thread; string.Join não espera ninguém', async () => {
    const source = (line: string) => csharp(`class Programa\n{\n    static void Main()\n    {\n        ${line}\n    }\n    static void Conta()\n    {\n        Console.WriteLine(1);\n    }\n}\n`);
    const [main, conta] = [net('Main()', 5), net('Conta()', 9)];
    assert.equal((await said(source('t.Join();'), [at(main), jump(conta, external)]))[0], presa('Main', 5));
    assert.equal((await said(source('string.Join(", ", v);'), [at(main), jump(conta, external)]))[0], 'Main terminou.');
  });

  it('a que terminou no caminho de um F5 não ficou presa', async () => {
    const c = csharp(`class Programa\n{\n    static void Main()\n    {\n        Mostra();\n        Outra();\n    }\n    static void Mostra()\n    {\n        Soma(1, 2).Wait();\n    }\n    static void Outra()\n    {\n        Console.WriteLine(2);\n    }\n${SOMA}`);
    assert.deepEqual(await said(c, [at(net('Mostra()', 10), net('Main()', 5)), jump(net('Outra()', 14), net('Main()', 6))]), ['Mostra terminou. A chamada de Main continua de onde parou.', 'O programa entrou na função Outra. Quem chamou fica esperando ela terminar.']);
  });
});

describe('await no topo do arquivo', () => {
  const TOP = js(`const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function busca(id) {
  await espera(20);
  return id * 2;
}
const r = await busca(21);
console.log(r);
`, '/pedidos.mjs');
  const loader = [inNode('ModuleJob.run'), gap('await'), inNode('import')];
  const inside = (line: number): Level => ({ name: 'busca', line, vars: { id: 21 } });

  it('o arquivo pausa e volta, e ninguém o importou', async () => {
    const start = at(module(6), ...loader);
    const back = jump(inside(4), gap('await'), module(6), ...loader);
    const end = at({ ...module(7), vars: { r: 42 } }, gap('await'), ...loader);
    assert.deepEqual(await said(TOP, [start, back]), [
      'O arquivo pedidos.mjs chegou a um await e pausou: ele continua dali quando a espera acabar, e enquanto isso o resto do programa anda.',
      'busca voltou a rodar de onde tinha pausado, com id = 21.',
    ]);
    assert.deepEqual(await said(TOP, [start, back, end]), ['busca terminou.', 'O arquivo pedidos.mjs voltou a rodar de onde tinha pausado.']);
    assert.deepEqual(await said(TOP, [at(inside(3), module(6), ...loader), jump(inside(4), gap('await'), module(6), ...loader)]), [pausou('busca'), 'busca voltou a rodar de onde tinha pausado, com id = 21.']);
  });

  it('o arquivo acabou, e o debugger ainda anda pela biblioteca', async () => {
    const program = js('console.log(1);\n');
    const library: Level = { name: 'executeUserEntryPoint', line: 170, source: { path: '<node_internals>/internal/modules/run_main', presentationHint: 'deemphasize' } };
    assert.deepEqual(await said(program, [at(module(1), library), at(library, gap('Timeout'))]), ['O arquivo pedidos.js terminou de rodar.']);
  });

  it('C# sem Main', async () => {
    const c = csharp('async Task<int> Busca(int id)\n{\n    await Task.Delay(20);\n    return id * 2;\n}\n\nvar r = await Busca(21);\nConsole.WriteLine(r);\n');
    const top = (line: number): Level => ({ name: `Espera.dll!Program.<Main>$(string[] args) Line ${line}`, line });
    const inner = (line: number, ...below: Level[]): Level[] => [{ name: `Espera.dll!Program.<Main>$.__Busca|0_0(int id) Line ${line}`, line, vars: { id: 21 } }, ...below];
    const resumedHere = inner(4, { ...external, name: '[Async Call Stack]' }, { name: '[Async] Espera.dll!Program.<Main>$(string[] args) Line 7', line: 7 });
    assert.deepEqual(await said(c, [at(top(7), external), at(...inner(3, top(7), external)), at(...resumedHere)]), [pausou('Busca'), 'Busca voltou a rodar de onde tinha pausado, com id = 21.']);
    assert.deepEqual(await said(c, [at(top(7), external), at(...resumedHere), at(top(8), external)]), ['Busca terminou.', 'O arquivo Program.cs voltou a rodar de onde tinha pausado.']);
  });
});

describe('a função que ninguém do programa chamou', () => {
  const TIMER = js(`setTimeout(() => {
  mostra(1);
}, 10);
function tique() {
  n = n + 1;
}
setInterval(tique, 20);
Promise.resolve(2).then((v) => {
  return v * 2;
});
`);
  const timer = [inNode('listOnTimeout'), gap('Timeout'), inNode('setTimeout'), module(1), inNode('wrapModuleLoad')];

  it('setTimeout, setInterval e then: chegou a vez dela', async () => {
    const arrow: Level = { name: '<anonymous>', line: 2, vars: {} };
    assert.deepEqual(await said(TIMER, [at(module(10), inNode('wrapModuleLoad')), jump(arrow, ...timer)]), [`O programa entrou numa função sem nome. ${DEPOIS}`]);
    assert.deepEqual(await said(TIMER, [at(arrow, ...timer), jump({ name: 'tique', line: 5 }, ...timer)]), ['A função sem nome terminou.', `O programa entrou na função tique. ${DEPOIS}`]);
    assert.deepEqual(await said(TIMER, [at(module(10), inNode('wrapModuleLoad')), jump(arrow, ...timer)], 'en'), ['The program entered an unnamed function. It had been scheduled to run later, and its turn has come.']);
  });

  it('o valor que ela devolve não vai para quem chamou', async () => {
    const then: Level[] = [{ name: '<anonymous>', line: 9, vars: { v: 2 } }, gap('Promise.then'), module(8), inNode('wrapModuleLoad')];
    const ending: Level[] = [{ ...then[0], vars: { v: 2, 'Return value': 4 } }, ...then.slice(1)];
    assert.deepEqual(await said(TIMER, [at(...then), at(...ending)]), ['A função sem nome chegou ao return: vai devolver 4.']);
    assert.deepEqual(await said(TIMER, [at(...ending), jump({ name: 'tique', line: 5 }, ...timer)]), ['A função sem nome terminou e devolveu 4.', `O programa entrou na função tique. ${DEPOIS}`]);
  });

  it('Dart: o main terminou, e o Future chegou depois', async () => {
    const program = dart('void main() {\n  Future.delayed(Duration(milliseconds: 20), () {\n    print(1);\n  });\n}\n');
    assert.deepEqual(await said(program, [at({ name: 'main', line: 5 }), at({ name: 'main.<anonymous closure>', line: 3 }, gap('<asynchronous gap>'))]), ['main terminou.', `O programa entrou numa função sem nome. ${DEPOIS}`]);
  });

  it('asyncio: a tarefa que o gather marcou não foi chamada pela que pausou', async () => {
    const program = python(`import asyncio


async def busca(id):
    print(id)
    await asyncio.sleep(0.02)
    return id * 2


async def main():
    print('oi')
    a, b = await asyncio.gather(busca(1), busca(2))
    print(a, b)


asyncio.run(main())
`);
    const top: Level = { name: '<module>', line: 16 };
    const main = (line: number): Level[] => [{ name: 'main', line }, top];
    const task = (line: number, id: number): Level[] => [{ name: 'busca', line, vars: { id } }, top];
    assert.deepEqual(await said(program, [at(...main(12)), at(...task(5, 1))]), [pausou('main'), `O programa entrou na função busca, com id = 1. ${DEPOIS}`]);
    // Com o F5 não dá para saber o que houve no caminho, e o painel diz isso.
    assert.deepEqual(await said(program, [at(...main(11)), jump(...task(5, 1))]), ['main terminou ou pausou num await.', `O programa entrou na função busca, com id = 1. ${DEPOIS}`]);
    assert.deepEqual(await said(program, [at(...task(5, 1)), jump(...task(5, 2))]), ['Agora anda outra chamada de busca, com id = 2.']);
    // O return é o fim dela; a outra já tinha começado.
    assert.deepEqual(await said(program, [at(...task(7, 1)), at(...task(6, 2))]), ['busca terminou.', 'Agora anda outra chamada de busca, com id = 2.']);
    assert.deepEqual(await said(program, [at(...task(7, 2)), at(...[{ name: 'main', line: 13, vars: { a: 2 } }, top])]), ['busca terminou.', 'main voltou a rodar de onde tinha pausado, com a = 2.']);
  });

  it('a parte static do Java roda antes do main, e um módulo do JavaScript, antes do outro', async () => {
    const java: Program = { type: 'java', file: '/Notas.java', scope: 'Local', source: 'class Notas {\n  static int total = soma(1);\n  static void main() {\n    mostra(total);\n  }\n}\n' };
    assert.deepEqual(await said(java, [at({ name: 'Notas.<clinit>()', line: 2 }), at({ name: 'Notas.main()', line: 4 })]), ['A parte static de Notas ficou pronta.', 'O programa entrou na função main.']);
    const other: Level = { ...module(1), source: { path: '/conta.mjs' } };
    assert.deepEqual(await said(js("import { dobro } from './conta.mjs';\nconsole.log(dobro(4));\n", '/main.mjs'), [at(other, inNode('ModuleJob.run')), at(module(2), inNode('ModuleJob.run'))]), ['Agora roda o arquivo main.mjs.']);
  });
});

describe('yield: com o F5, a função pode ter pausado mais adiante', () => {
  const program = python('def conta():\n    for i in range(3):\n        x = i\n        yield x\n    print("fim")\n\ndef fora():\n    yield from conta()\n\nfor n in fora():\n    print(n)\n');
  const top = (line: number): Level => ({ name: '<module>', line });

  it('terminou ou pausou', async () => {
    assert.deepEqual(await said(program, [at({ name: 'conta', line: 3 }, top(10)), jump(top(11))]), ['conta terminou ou pausou num yield. Quem chamou continua de onde parou.']);
    // Um passo que sai da última linha, sem yield nela, é o fim.
    assert.deepEqual(await said(program, [at({ name: 'conta', line: 5 }, top(10)), at(top(10))]), ['conta terminou. Quem chamou continua de onde parou.']);
  });

  it('de volta ao laço do gerador, é a mesma chamada; depois que ele termina, é outra', async () => {
    const source = 'function* conta(n) {\n  for (let i = 0; i < n; i++) {\n    yield i;\n  }\n}\nfor (const x of conta(2)) {\n  console.log(x);\n}\n';
    const file: Level = { name: '<anonymous>', line: 6, module: true };
    const inside = (i: number, line = 3): Level[] => [{ name: 'conta', line, vars: { i, n: 2 } }, file];
    const back = ['conta voltou a rodar de onde tinha pausado, com i = 1, n = 2.'];
    assert.deepEqual(await said(js(source), [jump(...inside(0)), jump({ ...file, line: 7 }), jump(...inside(1))]), back);
    assert.deepEqual(await said(js(source), [jump(...inside(0)), at({ ...file, line: 7 }), at(file), jump(...inside(1))]), back);
    assert.deepEqual(await said(js(source), [jump(...inside(2, 5)), at({ ...file, line: 8 }), jump(...inside(0))]), ['O programa entrou na função conta, com n = 2. Quem chamou fica esperando ela terminar.']);
    const again: Level[] = [{ name: 'conta', line: 4, vars: { i: 1, x: 1 } }, top(10)];
    const loop = python(program.source.replace('        x = i\n        yield x\n', '        x = i\n        x += 0; yield x\n'));
    assert.deepEqual(await said(loop, [jump({ name: 'conta', line: 4, vars: { i: 0, x: 0 } }, top(10)), jump(top(11)), jump(...again)]), ['conta voltou a rodar de onde tinha pausado, com i = 1, x = 1.']);
  });

  it('com um breakpoint só, no yield, quem anda é a mesma chamada', async () => {
    const inside = (n: number): Stop => jump({ name: 'conta', line: 4, vars: { i: n, x: n } }, top(10));
    const ran = 'O programa correu até o breakpoint da linha 4. O que aparece abaixo é tudo que mudou desde a parada anterior, de uma vez.';
    assert.deepEqual(await said(program, [inside(0), inside(1)]), ['i avançou de 0 para 1.', 'x avançou de 0 para 1.', ran]);
    assert.deepEqual(await said(program, [inside(0), jump(top(11)), inside(1), inside(2)]), ['i avançou de 1 para 2.', 'x avançou de 1 para 2.', ran]);
  });

  it('quem repassa os valores de outra pausa junto, e não termina', async () => {
    assert.deepEqual(await said(program, [at({ name: 'conta', line: 4, vars: { x: 0 } }, { name: 'fora', line: 8 }, top(10)), at(top(11))]), ['conta entregou um valor com yield e pausou: ela continua dali quando pedirem o próximo.']);
  });
});

describe('quem espera na pilha volta junto', () => {
  it('Python: a cadeia de awaits é uma só, e quem voltou a rodar é a de cima', async () => {
    const program = python(`import asyncio


async def busca(id):
    await asyncio.sleep(0.02)
    return id * 2


async def dobra(id):
    return await busca(id) + 1


async def outra():
    print('oi')


async def main():
    tarefa = asyncio.create_task(outra())
    await dobra(21)


asyncio.run(main())
`);
    const top: Level = { name: '<module>', line: 22 };
    const chain = (line: number): Level[] => [{ name: 'busca', line, vars: { id: 21 } }, { name: 'dobra', line: 10, vars: { id: 21 } }, { name: 'main', line: 19 }, top];
    const other: Level[] = [{ name: 'outra', line: 14 }, top];
    assert.deepEqual(await said(program, [at(...chain(5)), at(...other)]), [pausou('busca'), 'dobra e main esperavam por ela num await e pausaram junto.', `O programa entrou na função outra. ${DEPOIS}`]);
    assert.deepEqual(await said(program, [at(...other), at(...chain(6))]), ['outra terminou.', 'busca voltou a rodar de onde tinha pausado, com id = 21.']);
  });

  it('Python: quem ligou o laço de eventos só anda depois que a async termina', async () => {
    const program = python('import asyncio\n\nasync def main():\n    await asyncio.sleep(1)\n    print(1)\n\nasyncio.run(main())\nprint(2)\n');
    const [inside, ended] = [at({ name: 'main', line: 4 }, { name: '<module>', line: 7 }), ['main terminou. Quem chamou continua de onde parou.']];
    assert.deepEqual(await said(program, [inside, at({ name: '<module>', line: 7 })]), ended);
    assert.deepEqual(await said(program, [inside, jump({ name: '<module>', line: 8 })]), ended);
  });

  const WALK = python(`def percorre(no, nivel):
    if no is None:
        return
    yield from percorre(no.esq, nivel + 1)
    yield no.valor
    yield from percorre(no.dir, nivel + 1)


for x in percorre(raiz, 0):
    print(x)
`);
  const top = (line: number): Level => ({ name: '<module>', line });
  const level = (nivel: number, line: number): Level => ({ name: 'percorre', line, vars: { nivel } });
  const deep = (line: number): Level[] => [level(3, line), level(2, 4), level(1, 4), level(0, 4), top(9)];

  it('o gerador recursivo volta inteiro, sem começar nada de novo', async () => {
    // O yield from de cima da linha pode não ter entregado nada: na primeira vez, ele começou agora.
    assert.deepEqual(await said(WALK, [at(top(9)), jump(...deep(5))]), ['4 chamadas começaram desde a última parada. A que está rodando é percorre, com nivel = 3.']);
    assert.deepEqual(await said(WALK, [at(...deep(5)), at(top(10))]), ['percorre entregou um valor com yield e pausou: ela continua dali quando pedirem o próximo.']);
    assert.deepEqual(await said(WALK, [at(...deep(5)), at(top(10)), at(top(9)), at(...deep(6))]), ['percorre voltou a rodar de onde tinha pausado, com nivel = 3.']);
  });

  it('e a árvore não repete as chamadas dele', async () => {
    const two = (line: number): Level[] => [level(1, line), level(0, 4), top(9)];
    const right: Level[] = [level(1, 2), level(0, 6), top(9)];
    const { past } = await walk(WALK, [at(top(9)), at(level(0, 2), top(9)), at(level(1, 2), level(0, 4), top(9)), at(...two(5)), at(top(10)), at(top(9)), at(...two(6)), at(level(0, 5), top(9)), at(top(10)), at(top(9)), at(level(0, 6), top(9)), at(...right)]);
    const tree = buildCallTree(past);
    assert.equal(tree?.calls, 3);
    assert.deepEqual(tree.root.children.map((n) => [n.label, n.children.map((c) => c.label)]), [['percorre(0)', ['percorre(1)', 'percorre(1)']]]);
  });

  it('a mesma função em outra chamada: é a outra que anda', async () => {
    const program = js(`async function tarefa(nome) {
  for (let i = 0; i < 2; i++) {
    console.log(nome, i);
    await espera(10);
  }
}
async function principal() {
  await Promise.all([tarefa('a'), tarefa('b')]);
}
principal();
`);
    const file: Level = { name: '<anonymous>', line: 10, module: true };
    const task = (nome: string, line: number, i: number): Level => ({ name: 'tarefa', line, vars: { nome, i } });
    const stops = (line: number) => [at(task("'b'", line, 0), { name: 'principal', line: 8 }, file), jump(task("'a'", 3, 1), gap('await'), { name: 'principal', line: 8 }, file)];
    assert.deepEqual(await said(program, stops(4)), [pausou('tarefa'), 'principal esperava por ela num await e pausou junto.', "Agora anda outra chamada de tarefa, com i = 1, nome = 'a'."]);
    assert.deepEqual(await said(program, stops(3)), ['tarefa terminou ou pausou num await.', "Agora anda outra chamada de tarefa, com i = 1, nome = 'a'."]);
  });
});

describe('sair da função sem ver o resto dela', () => {
  const NEXT = js(`async function busca(id) {
  let dobro = id * 2;
  await espera(20);
  console.log(dobro);
}
function soma(a, b) {
  return a + b;
}
busca(1);
console.log(soma(1, 2));
`);
  const file = (line: number): Level => ({ name: '<anonymous>', line, module: true });
  const inside = (line: number): Level[] => [{ name: 'busca', line, vars: { id: 1 } }, file(9)];
  const sum: Level[] = [{ name: 'soma', line: 7, vars: { a: 1, b: 2 } }, file(10)];
  const calls = 'O programa entrou na função soma, com a = 1, b = 2. Quem chamou fica esperando ela terminar.';

  it('no JavaScript, quem chamou uma async segue assim que ela pausa, e pode chamar outra', async () => {
    assert.deepEqual(await said(NEXT, [at(...inside(3)), at(file(10))]), [pausou('busca')]);
    assert.deepEqual(await said(NEXT, [at(...inside(3)), jump(...sum)]), [pausou('busca'), calls]);
    assert.deepEqual(await said(NEXT, [at(...inside(2)), jump(...sum)]), ['busca terminou ou pausou num await.', calls]);
    assert.deepEqual(await said(NEXT, [at(...inside(2)), jump(file(10))]), ['busca terminou ou pausou num await. Quem chamou continua de onde parou.']);
    assert.deepEqual(await said(NEXT, [at(...inside(2)), jump(file(10))], 'en'), ['busca finished or paused at an await. The caller continues where it stopped.']);
  });

  it('Shift+F11 não passa pelas linhas que faltavam', async () => {
    const out = async (line: number) => {
      const { snapshot: previous } = await stepOf({ ...NEXT, line, frames: inside(line), scopes: { Local: [{ name: 'id', value: '1', type: 'number' }] }, below: [{ Module: [] }], reason: 'step', stepped: true });
      const { snapshot } = await stepOf({ ...NEXT, line: 10, frames: [file(10)], scopes: { Module: [] }, previous, reason: 'step', stepped: false });
      const history = new History();
      for (const s of [previous, snapshot]) history.push(s);
      return makeFrame(history.current()!, DEFAULT_FRAME_OPTIONS).explanation;
    };
    assert.deepEqual(await out(2), ['busca terminou ou pausou num await. Quem chamou continua de onde parou.']);
    assert.deepEqual(await out(4), ['busca terminou. Quem chamou continua de onde parou.']);
  });
});

describe('nem todo yield é uma pausa, e nem todo await é da função', () => {
  const ended = (name: string, to: string) => [`${name} terminou. A chamada de ${to} continua de onde parou.`];
  /** Uma função que sai da pilha por um passo dado na linha line dela. */
  const left = (type: string, file: string, scope: string, source: string, names: [string, string], line: number, caller: number) =>
    said({ type, file, scope, source }, [at({ name: names[0], line }, { name: names[1], line: caller }), at({ name: names[1], line: caller })]);

  it('no Java ele dá o valor do switch, no Go e no C++ é uma função, e no Ruby ele chama o bloco', async () => {
    assert.deepEqual(await left('java', '/Dia.java', 'Local', 'class Dia {\n  static int horas(int d) {\n    return switch (d) {\n      default: yield 8;\n    };\n  }\n  static void main() {\n    horas(1);\n  }\n}\n', ['Dia.horas(int)', 'Dia.main()'], 4, 8), ended('horas', 'main'));
    assert.deepEqual(await left('go', '/a.go', 'Locals', 'package main\n\nfunc pares(yield func(int) bool) {\n\tyield(2)\n}\n\nfunc main() {\n\tpares(mostra)\n}\n', ['main.pares', 'main.main'], 4, 8), ended('pares', 'main'));
    assert.deepEqual(await left('rdbg', '/a.rb', 'Local variables', 'def cada(v)\n  yield v\nend\n\ndef roda\n  cada(3) { |n| puts n }\nend\n', ['Object#cada', 'Object#roda'], 2, 6), ended('cada', 'roda'));
    assert.deepEqual(await left('cppdbg', '/a.cpp', 'Locals', 'void espera() {\n  std::this_thread::yield();\n}\nint main() {\n  espera();\n}\n', ['espera()', 'main()'], 2, 5), ended('espera', 'main'));
  });

  it('num texto ou numa função de dentro, ele não é da função', async () => {
    const run = (line: string) => left('pwa-node', '/a.js', 'Local', `function f(ids) {\n  ${line}\n}\nfunction g() {\n  f([1]);\n}\ng();\n`, ['f', 'g'], 2, 5);
    assert.deepEqual(await run("console.log('no await');"), ended('f', 'g'));
    assert.deepEqual(await run('ids.forEach(async (id) => await busca(id));'), ended('f', 'g'));
  });

  it('chamada por outra função, ela começou agora: passar por cima de um if com await não é voltar', async () => {
    const program = js('async function f(x) {\n  if (x > 5) await espera(1);\n  console.log(x);\n}\nf(1);\n');
    const file: Level = { name: '<anonymous>', line: 5, module: true };
    assert.deepEqual(await said(program, [at(file), jump({ name: 'f', line: 3, vars: { x: 1 } }, file)]), ['O programa entrou na função f, com x = 1. Quem chamou fica esperando ela terminar.']);
  });

  it('Dart: a que o Timer chama começa agora; a que está num laço com await voltou', async () => {
    const source = (loop: string) => dart(`Future<void> tique(int n) async {\n  ${loop}\n    print(n);\n    await espera();\n  }\n}\nvoid main() {\n  Timer(d, tique);\n}\n`);
    const stops = [at({ name: 'main', line: 9 }), jump({ name: 'tique', line: 3, vars: { n: 1 } }, gap('<asynchronous gap>'))];
    assert.deepEqual(await said(source('{'), stops), ['main terminou.', `O programa entrou na função tique, com n = 1. ${DEPOIS}`]);
    assert.deepEqual(await said(source('while (true) {'), stops), ['main terminou.', 'tique voltou a rodar de onde tinha pausado, com n = 1.']);
  });

  it('o return encerra a função mesmo sem ninguém embaixo', async () => {
    const c: Program = { type: 'cppdbg', file: '/a.c', scope: 'Locals', source: 'int main(void) {\n  return 0;\n}\n' };
    assert.deepEqual(await said(c, [at({ name: 'main()', line: 2 }), at({ name: 'main()', line: 3 })]), ['O return encerra a função aqui.']);
  });
});

describe('árvore de recursão com chamadas que ninguém esperava', () => {
  const fib = js(`function fib(n) {
  if (n < 2) return n;
  return fib(n - 1) + fib(n - 2);
}
setTimeout(() => {
  console.log(fib(3));
}, 0);
`);
  it('a recursão que o setTimeout chama também vira árvore', async () => {
    const later: Level[] = [{ name: '<anonymous>', line: 6 }, inNode('listOnTimeout'), gap('Timeout'), module(5)];
    const call = (n: number): Level => ({ name: 'fib', line: 2, vars: { n } });
    const { past } = await walk(fib, [[module(5)], later, [call(3), ...later], [call(2), call(3), ...later], [call(3), ...later], [call(1), call(3), ...later]].map((frames) => at(...frames)));
    assert.equal(buildCallTree(past)?.calls, 3);
  });

  it('a chamada que pausou volta para o lugar dela, e não para o de quem esperava', async () => {
    const program = js(`async function fib(n) {
  if (n < 2) return n;
  const a = await fib(n - 1);
  const b = await fib(n - 2);
  return a + b;
}
fib(3);
`);
    const call = (n: number, line: number, vars: Values = {}): Level => ({ name: 'fib', line, vars: { n, ...vars } });
    const chain = (...frames: Level[]) => at(...frames);
    const { past } = await walk(program, [
      chain(module(7)),
      chain(call(3, 2), module(7)),
      chain(call(2, 2), call(3, 3), module(7)),
      chain(call(1, 2), call(2, 3), call(3, 3), module(7)),
      chain(call(2, 4, { a: 1 }), gap('await'), call(3, 3), module(7)),
      chain(call(0, 2), call(2, 4, { a: 1 }), gap('await'), call(3, 3), module(7)),
      chain(call(3, 4, { a: 1 }), gap('await'), module(7)),
      chain(call(1, 2), call(3, 4, { a: 1 }), gap('await'), module(7)),
    ]);
    const tree = buildCallTree(past);
    const shape = (n: NonNullable<typeof tree>['root']): unknown => [n.label, n.children.map(shape)];
    assert.deepEqual(tree && shape(tree.root), ['…', [['fib(3)', [['fib(2)', [['fib(1)', []], ['fib(0)', []]]], ['fib(1)', []]]]]]);
  });
});
