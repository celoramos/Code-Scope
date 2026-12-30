import * as assert from 'node:assert/strict';
import { filePauses, functionAt } from '../src/model/functionAt';

/*
 * Onde uma função pode pausar, visto da linha em que ela está. "»" marca a linha: before é o que já passou, here é o
 * comando dela, maybe é o que pode ter pausado, ou não, antes dela, e ahead é o que ainda pode vir.
 */

type Seen = Partial<Record<'before' | 'here' | 'maybe' | 'ahead', string>>;

function look(marked: string, python: boolean, name = 'f'): Seen | undefined {
  const line = marked.split('\n').findIndex((l) => l.includes('»')) + 1;
  return functionAt(marked.replace('»', ''), line, name, python)?.pauses;
}
const py = (body: string) => look(`async def f(ids):\n${body.replace(/^/gm, '    ')}\n`, true);
const js = (body: string) => look(`async function f(ids) {\n${body.replace(/^/gm, '  ')}\n}\n`, false);

describe('onde a função pode pausar', () => {
  it('antes da linha, nela e depois dela', () => {
    for (const read of [py, js]) {
      assert.deepEqual(read('»a()\nawait b()\nc()'), { ahead: 'await' });
      assert.deepEqual(read('a()\n»await b()\nc()'), { here: 'await', ahead: 'await' });
      assert.deepEqual(read('a()\nawait b()\n»c()'), { before: 'await' });
      assert.deepEqual(read('»a()\nc()'), {});
    }
    assert.deepEqual(js('yield 1;\n»a();\nawait b();'), { before: 'yield', ahead: 'await' });
  });

  it('o laço em que a linha está ainda tem voltas; o que já fechou, não', () => {
    const inside = { maybe: 'await', ahead: 'await' };
    assert.deepEqual(py('for i in ids:\n    »a(i)\n    if i:\n        await b(i)\nc()'), inside);
    assert.deepEqual(py('while True:\n    if a():\n        »c()\n    await b()'), inside);
    assert.deepEqual(py('»for i in ids:\n    await b(i)'), inside);
    assert.deepEqual(py('for i in ids:\n    await b(i)\n»c()'), { before: 'await' });
    assert.deepEqual(py('for i in ids:\n    »a(i)\nawait b()'), { ahead: 'await' });
    assert.deepEqual(js('for (const i of ids) {\n  »a(i);\n  if (i) {\n    await b(i);\n  }\n}\nc();'), inside);
    assert.deepEqual(js('for (const i of ids)\n{\n  »a(i);\n  await b(i);\n}'), inside);
    assert.deepEqual(js('do {\n  await b();\n  »a();\n} while (c());'), { before: 'await', ahead: 'await' });
    assert.deepEqual(js('for (const i of ids)\n  »await b(i);\nc();'), { here: 'await', ...inside });
    assert.deepEqual(js('for (const i of ids) {\n  await b(i);\n}\n»c();'), { before: 'await' });
    assert.deepEqual(js('for (const i of ids) {\n  »a(i);\n}\nawait b();'), { ahead: 'await' });
  });

  it('quem repassa os valores de outra pode nem ter pausado', () => {
    const plain = (body: string) => look(`def f(ids):\n${body.replace(/^/gm, '    ')}\n`, true);
    assert.deepEqual(plain('yield from g()\n»a()'), { maybe: 'yield' });
    assert.deepEqual(plain('yield from g()\nyield 1\n»a()'), { before: 'yield' });
    assert.deepEqual(js('yield* g();\n»a();\nyield 1;'), { maybe: 'yield', ahead: 'yield' });
  });

  it('C#: o yield break acaba com a função, e não pausa', () => {
    assert.deepEqual(js('if (a)\n{\n    »yield break;\n}\nyield return 1;'), { ahead: 'yield' });
    assert.deepEqual(js('»yield break;'), {});
    assert.deepEqual(js('yield return 1;\n»yield break;'), { before: 'yield' });
  });

  it('o comando que ocupa várias linhas é um só', () => {
    const whole = { here: 'await', ahead: 'await' };
    assert.deepEqual(js('const r = await Promise.all([\n  »b(1),\n  b(2),\n]);\nc();'), whole);
    assert.deepEqual(js('»const r = [\n  await b(1),\n];\nc();'), whole);
    assert.deepEqual(py('r = await gather(\n    b(1),\n    »b(2),\n)\nc()'), whole);
    assert.deepEqual(py('await b(\n    1,\n)\n»c()'), { before: 'await' });
  });

  it('a palavra num texto, num comentário ou numa função de dentro não pausa esta', () => {
    assert.deepEqual(js("»console.log('await');\nc(); // await\nd(`um await`);"), {});
    assert.deepEqual(js('»ids.forEach(async (id) => await b(id));\nids.map(async (id) => {\n  await b(id);\n});\nc();'), {});
    assert.deepEqual(js('async function g() {\n  await b();\n}\n»g();'), {});
    assert.deepEqual(js('»ids.map((id) => c(id), await b());'), { here: 'await', ahead: 'await' });
    assert.deepEqual(py('"""Espera com await."""\n»print("await")  # await\nc()'), {});
    assert.deepEqual(py('"""\nEspera com\nawait busca(1)\n"""\n»c()'), {});
    assert.deepEqual(py('async def g():\n    await b()\n\n    await c()\n»g()'), {});
  });

  it('o await dentro de um texto com contas pausa', () => {
    const here = { here: 'await', ahead: 'await' };
    assert.deepEqual(js('»console.log(`total: ${await b(1)}`);'), here);
    assert.deepEqual(js("»print('total: ${await b(1)}');"), here);
    assert.deepEqual(js('»Console.WriteLine($"total: {await B(1)}");'), here);
    assert.deepEqual(py('»print(f"total: {await b(1)}")'), here);
  });

  it('o async for e o async with do Python esperam sem escrever await', () => {
    assert.deepEqual(py('»async with trava:\n    a()'), { here: 'await', ahead: 'await' });
    assert.deepEqual(py('async for i in g():\n    »a(i)'), { before: 'await', ahead: 'await' });
  });

  it('C#: .Result, .Wait() e Join() prendem a linha, sem pausar a função', () => {
    const cs = (body: string) => look(`static void f(int n)\n{\n${body.replace(/^/gm, '    ')}\n}\n`, false);
    for (const line of ['int r = Soma(1).Result;', 'if (t.Result == 3) c();', 'Soma(1).Wait();', 'Task.WaitAll(a, b);', 'Soma(1).GetAwaiter().GetResult();', 'thread.Join();', 'Task.WaitAll(\n    Soma(1));'])
      assert.deepEqual(cs(`a();\n»${line}\nb();`), { holds: true }, line);
    for (const line of ['string.Join(", ", v);', 'r.Result = 3;', 'r.Results();', 'Result(1);', 'c("t.Result");', 'v.ForEach(t => c(t.Result));', 'b(); // t.Wait()'])
      assert.deepEqual(cs(`»${line}\nt.Wait();`), {}, line);
    assert.deepEqual(cs('await b();\n»t.Wait();'), { before: 'await', holds: true });
  });

  it('fora das funções só conta o que está fora delas', () => {
    const source = "async function f() {\n  await a();\n}\nf();\nconst r = await f();\nconsole.log(r);\n";
    assert.deepEqual(filePauses(source, 4), { ahead: 'await' });
    assert.deepEqual(filePauses(source, 5), { here: 'await', ahead: 'await' });
    assert.deepEqual(filePauses(source, 6), { before: 'await' });
    assert.deepEqual(filePauses('async function f() {\n  await a();\n}\nf();\n', 4), {});
  });
});
