import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { DEFAULT_FRAME_OPTIONS, makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';

/*
 * No for (começo; condição; passo), a parada no cabeçalho acontece antes de o começo ou o passo
 * rodar: com i valendo 3 e i++ ainda por vir, "i < 4" vai dar falso. O js-debug e o vsdbg param em
 * cada pedaço e dizem a coluna; o Java, o gdb e o Delve param uma vez só na linha.
 */

interface Stop {
  line: number;
  vars?: Record<string, number>;
  column?: number;
  /** Chamadas embaixo e o nome da função do topo. */
  fn?: string;
  below?: { name: string; line: number }[];
  reason?: string;
  /** Onde está a função do topo, quando não é no arquivo do aluno. */
  file?: string;
  /** Houve paradas que o painel não leu antes desta. */
  missed?: boolean;
}

/** Responde evaluate com a conta feita de verdade, nas variáveis da parada. */
async function run(type: string, file: string, code: string, stops: Stop[], language: 'pt' | 'en' = 'pt'): Promise<{ frame: Frame; asked: string[] }> {
  const history = new History();
  const asked: string[] = [];
  for (const stop of stops) {
    const vars = Object.entries(stop.vars ?? {});
    const session: Session = {
      async customRequest(command: string, args?: any) {
        if (command === 'stackTrace') {
          const frames = [{ name: stop.fn ?? 'main', line: stop.line, column: stop.column, source: { path: stop.file ?? file } }, ...(stop.below ?? [])];
          return { stackFrames: frames.map((f, i) => ({ id: i + 1, source: { path: file }, ...f })) };
        }
        if (command === 'scopes') return { scopes: [{ name: 'Local', variablesReference: args.frameId === 1 ? 1 : 0 }] };
        if (command === 'evaluate') {
          asked.push(args.expression);
          // Em Java, C e Go, dividir inteiros joga fora a parte decimal.
          const text = args.expression.replace(/(\w+) \/ \((\w+)\)/g, 'Math.trunc($1 / $2)');
          return { result: String(new Function('v', 'len', ...vars.map(([n]) => n), `return (${text})`)([5, 1, 4, 2], (x: unknown[]) => x.length, ...vars.map(([, x]) => x))) };
        }
        return { variables: args.variablesReference === 1 ? vars.map(([name, value]) => ({ name, value: String(value), type: type === 'pwa-node' ? 'number' : 'int', variablesReference: 0 })) : [] };
      },
    };
    const step = await collectStep(session, 1, { debugType: type, limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code), previous: history.last(), reason: stop.reason, missed: stop.missed });
    history.push(step!.snapshot);
  }
  return { frame: makeFrame(history.current()!, { ...DEFAULT_FRAME_OPTIONS, language }), asked };
}

const condition = async (type: string, file: string, code: string, stops: Stop[]) => {
  const c = (await run(type, file, code, stops)).frame.snapshot.condition;
  return c && [c.parts.map((p) => p.values ?? p.text).join(' '), c.result];
};

const loop = 'x();\nfor (int i = 0; i < 4; i++) {\n  y();\n}\nz();\n';

describe('a condição do for é testada depois do começo e do passo', () => {
  it('Java: na volta, o i++ ainda vai rodar', async () => {
    assert.deepEqual(await condition('java', '/A.java', loop, [{ line: 3, vars: { i: 2 } }, { line: 2, vars: { i: 2 } }]), ['3 < 4', true]);
    assert.deepEqual(await condition('java', '/A.java', loop, [{ line: 3, vars: { i: 3 } }, { line: 2, vars: { i: 3 } }]), ['4 < 4', false]);
  });

  it('Java: na entrada, o i nem existe, e vale o começo', async () => {
    assert.deepEqual(await condition('java', '/A.java', loop, [{ line: 1 }, { line: 2 }]), ['0 < 4', true]);
  });

  it('Java: com breakpoint no cabeçalho, o i existir diz que é uma volta', async () => {
    assert.deepEqual(await condition('java', '/A.java', loop, [{ line: 2 }, { line: 2, vars: { i: 3 }, reason: 'breakpoint' }]), ['4 < 4', false]);
  });

  it('C: na entrada, o i guarda lixo ou o valor do laço de antes', async () => {
    const c = 'int main(void) {\n  int i;\n  for (i = 0; i < 4; i++) {\n    y();\n  }\n  for (i = 1; i < 3; i += 2) {\n    y();\n  }\n}\n';
    assert.deepEqual(await condition('cppdbg', '/a.c', c, [{ line: 2, vars: { i: 32767 } }, { line: 3, vars: { i: 32767 } }]), ['0 < 4', true]);
    assert.deepEqual(await condition('cppdbg', '/a.c', c, [{ line: 3, vars: { i: 3 } }, { line: 6, vars: { i: 4 } }]), ['1 < 3', true]);
    assert.deepEqual(await condition('cppdbg', '/a.c', c, [{ line: 7, vars: { i: 1 } }, { line: 6, vars: { i: 1 } }]), ['3 < 3', false]);
  });

  it('C: sem saber de onde veio, não arrisca', async () => {
    const c = 'int main(void) {\n  int i;\n  for (i = 0; i < 4; i++) {\n    y();\n  }\n}\n';
    assert.equal(await condition('cppdbg', '/a.c', c, [{ line: 4, vars: { i: 3 } }, { line: 3, vars: { i: 3 }, reason: 'breakpoint' }]), undefined);
  });

  it('volta de uma função chamada no corpo', async () => {
    const c = 'int main(void) {\n  int i;\n  for (i = 0; i < 4; i++) {\n    y();\n  }\n}\nvoid y() {\n  w();\n}\n';
    const inside: Stop = { line: 8, fn: 'y', below: [{ name: 'main', line: 4 }] };
    assert.deepEqual(await condition('cppdbg', '/a.c', c, [inside, { line: 3, vars: { i: 3 } }]), ['4 < 4', false]);
  });

  it('função que começa no for', async () => {
    const c = 'void y(int n) {\n  for (int i = 0; i < n; i++) {\n    w();\n  }\n}\nint main(void) {\n  y(4);\n}\n';
    assert.deepEqual(await condition('cppdbg', '/a.c', c, [{ line: 7 }, { line: 2, fn: 'y', vars: { n: 4, i: 99 }, below: [{ name: 'main', line: 7 }] }]), ['0 < 4', true]);
  });

  it('Go', async () => {
    const go = 'func main() {\n\tfor i := 0; i < len(v); i++ {\n\t\ty()\n\t}\n}\n';
    assert.deepEqual(await condition('go', '/a.go', go, [{ line: 3, vars: { i: 3 } }, { line: 2 }]), ['4 < len(v)', false]);
    const two = 'func main() {\n\tfor i, j := 0, len(v)-1; i < j; i, j = i+1, j-1 {\n\t\ty()\n\t}\n}\n';
    assert.deepEqual(await condition('go', '/a.go', two, [{ line: 1 }, { line: 2 }]), ['0 < 3', true]);
    assert.deepEqual(await condition('go', '/a.go', two, [{ line: 3, vars: { i: 1, j: 2 } }, { line: 2, vars: { i: 1, j: 2 } }]), ['2 < 1', false]);
  });

  it('JavaScript: a coluna diz em que pedaço está', async () => {
    const js = 'x();\nfor (let i = 0; i < v.length; i++) {\n  y();\n}\n';
    const at = (s: string, i: number): Stop => ({ line: 2, column: js.split('\n')[1].indexOf(s) + 1, vars: { i } });
    assert.deepEqual(await condition('pwa-node', '/a.js', js, [{ line: 1 }, { ...at('i = 0', 0), vars: {} }]), ['0 < v.length', true]);
    assert.deepEqual(await condition('pwa-node', '/a.js', js, [{ line: 3, vars: { i: 3 } }, at('i++', 3)]), ['4 < v.length', false]);
    assert.deepEqual(await condition('pwa-node', '/a.js', js, [at('i++', 2), at('i < v', 3)]), ['3 < v.length', true]);
  });

  it('passos com mais de uma conta e com outras formas', async () => {
    const at = (header: string, vars: Record<string, number>) => condition('java', '/A.java', `x();\nfor (${header}) {\n  y();\n}\n`, [{ line: 3, vars }, { line: 2, vars }]);
    assert.deepEqual(await at('int i = 0, j = 9; i < j; i++, j--', { i: 4, j: 5 }), ['5 < 4', false]);
    assert.deepEqual(await at('int k = 16; k > 0; k /= 2', { k: 1 }), ['0 > 0', false]);
    assert.deepEqual(await at('int k = 9; k >= 0; --k', { k: 0 }), ['-1 >= 0', false]);
    assert.deepEqual(await at('int k = 1; k <= n; k = k * 2', { k: 4, n: 8 }), ['8 <= 8', true]);
  });

  it('passo que muda o programa não é perguntado, e nada é afirmado', async () => {
    const code = 'x();\nfor (int c = le(); c != 0; c = le()) {\n  y();\n}\n';
    const { frame, asked } = await run('java', '/A.java', code, [{ line: 3, vars: { c: 7 } }, { line: 2, vars: { c: 7 } }]);
    assert.equal(frame.snapshot.condition, undefined);
    assert.deepEqual(asked, []);
  });

  it('a frase conta a ordem, em português e em inglês', async () => {
    const said = (await run('java', '/A.java', loop, [{ line: 3, vars: { i: 2 } }, { line: 2, vars: { i: 2 } }])).frame;
    assert.deepEqual(said.explanation, [
      'Fim de uma volta do laço: o programa voltou para a linha 2.',
      'Primeiro roda o i++, que deixa i valendo 3; só depois a condição é testada.',
      'A condição da linha 2 vai dar verdadeiro: o laço roda mais uma vez.',
    ]);
    const start = (await run('java', '/A.java', loop, [{ line: 1 }, { line: 2 }])).frame;
    assert.deepEqual(start.explanation, ['O laço começa com i valendo 0; depois a condição é testada.', 'A condição da linha 2 vai dar verdadeiro: o laço roda.']);
    const never = (await run('java', '/A.java', 'x();\nfor (int i = 9; i < 4; i++) {\n  y();\n}\n', [{ line: 1 }, { line: 2 }])).frame;
    assert.equal(never.explanation.at(-1), 'A condição da linha 2 vai dar falso: o laço não roda nenhuma vez.');
    const en = (await run('java', '/A.java', loop, [{ line: 3, vars: { i: 2 } }, { line: 2, vars: { i: 2 } }], 'en')).frame;
    assert.deepEqual(en.explanation.slice(1), ['First i++ runs, which leaves i at 3; only then is the condition tested.', 'The condition on line 2 will be true: the loop runs once more.']);
  });

  it('valor que não é número: a frase diz o que roda, sem inventar o resultado', async () => {
    const code = 'x();\nfor (No p = inicio; p != null; p = p.prox) {\n  y();\n}\n';
    const { frame } = await run('java', '/A.java', code, [{ line: 1 }, { line: 2 }]);
    assert.deepEqual(frame.snapshot.condition?.ahead, { phase: 'start', code: 'No p = inicio', vars: [{ name: 'p' }] });
  });

  it('while: a primeira vez não é "mais uma"', async () => {
    const w = 'x();\nwhile (i < 4) {\n  i++;\n}\n';
    const said = async (stops: Stop[]) => (await run('java', '/A.java', w, stops)).frame.explanation.at(-1);
    assert.equal(await said([{ line: 1, vars: { i: 0 } }, { line: 2, vars: { i: 0 } }]), 'A condição da linha 2 vai dar verdadeiro: o laço roda.');
    assert.equal(await said([{ line: 3, vars: { i: 0 } }, { line: 2, vars: { i: 1 } }]), 'A condição da linha 2 vai dar verdadeiro: o laço roda mais uma vez.');
    assert.equal(await said([{ line: 1, vars: { i: 7 } }, { line: 2, vars: { i: 7 } }]), 'A condição da linha 2 vai dar falso: o laço não roda nenhuma vez.');
  });

  it('JavaScript: o teste logo depois do começo também é o da primeira volta', async () => {
    const js = 'x();\nfor (let i = 0; i < v.length; i++) {\n  y();\n}\n';
    const at = (s: string, vars: Record<string, number>): Stop => ({ line: 2, column: js.split('\n')[1].indexOf(s) + 1, vars });
    assert.equal((await run('pwa-node', '/a.js', js, [{ line: 1 }, at('0;', {}), at('length', { i: 0 })])).frame.explanation.at(-1), 'A condição da linha 2 vai dar verdadeiro: o laço roda.');
    assert.equal((await run('pwa-node', '/a.js', js, [at('++', { i: 0 }), at('length', { i: 1 })])).frame.explanation.at(-1), 'A condição da linha 2 vai dar verdadeiro: o laço roda mais uma vez.');
  });

  it('paradas que o painel não leu: em C não dá para saber em que volta está; em Java dá', async () => {
    const c = 'int main(void) {\n  int i;\n  for (i = 0; i < 4; i++) {\n    y();\n  }\n}\n';
    assert.equal(await condition('cppdbg', '/a.c', c, [{ line: 2, vars: { i: 9 } }, { line: 3, vars: { i: 3 }, missed: true }]), undefined);
    assert.deepEqual(await condition('java', '/A.java', loop, [{ line: 1 }, { line: 2, vars: { i: 3 }, missed: true }]), ['4 < 4', false]);
  });

  it('função chamada no próprio cabeçalho: na volta dela, a linha está no meio', async () => {
    const code = 'x();\nfor (int i = 0; i < 4; i++) {\n  y();\n}\nint n() {\n  w();\n}\n';
    const inside: Stop = { line: 6, fn: 'n', below: [{ name: 'main', line: 2 }] };
    assert.equal(await condition('java', '/A.java', code, [inside, { line: 2, vars: { i: 1 } }]), undefined);
  });

  it('a biblioteca voltando da função do aluno que ela chamou também está no meio da linha', async () => {
    const below = [{ name: 'main', line: 1 }];
    const inLibrary: Stop = { line: 2, fn: 'ordena', vars: { i: 1 }, file: '/jdk/lib/src.zip!/java.base/java/util/A.java', below };
    assert.equal(await condition('java', '/A.java', loop, [{ line: 5, fn: 'compara', below }, inLibrary]), undefined);
    assert.deepEqual(await condition('java', '/A.java', loop, [{ ...inLibrary, line: 3 }, inLibrary]), ['2 < 4', true]);
  });

  it('while e if continuam testados como estão', async () => {
    assert.deepEqual(await condition('java', '/A.java', 'while (i < 4) {\n  i++;\n}\n', [{ line: 2, vars: { i: 3 } }, { line: 1, vars: { i: 4 } }]), ['4 < 4', false]);
  });
});
