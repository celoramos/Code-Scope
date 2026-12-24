import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { inCatch } from '../src/model/block';
import { explainHandled } from '../src/model/errors';
import type { Snapshot } from '../src/model/snapshot';

/*
 * Uma variável que guarda um erro só é erro tratado dentro do catch que o recebeu. erro = ValueError('ruim')
 * é um valor como outro qualquer: nenhuma linha falhou, e o programa não pulou para lugar nenhum.
 */

const read = async (code: string, line: number, file: string, debugType: string, value: object): Promise<Snapshot> => {
  const session: Session = {
    async customRequest(command: string, args?: any) {
      if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'f', line, source: { path: file } }] };
      if (command === 'scopes') return { scopes: [{ name: debugType === 'debugpy' ? 'Locals' : 'Local', variablesReference: 1 }] };
      if (command === 'evaluate') return { result: 'false' };
      return { variables: args.variablesReference === 1 ? [value] : [] };
    },
  };
  return (await collectStep(session, 1, { debugType, limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(code) }))!.snapshot;
};
const py = (code: string, line: number) => read(code, line, '/a.py', 'debugpy', { name: 'e', type: 'ValueError', value: "ValueError('ruim')", variablesReference: 5 });
const js = (code: string, line: number) => read(code, line, '/a.js', 'pwa-node', { name: 'e', type: 'Error', value: 'Error: ruim\n    at f (a.js:1:2)', variablesReference: 5 });

describe('erro guardado numa variável', () => {
  it('Python: dentro do except é erro tratado; fora dele, um valor', async () => {
    const code = "try:\n    int('x')\nexcept ValueError as e:\n    print(1)\n    if e:\n        print(e)\ne = ValueError('ruim')\nprint(e)";
    for (const line of [4, 6]) assert.equal((await py(code, line)).caught?.type, 'ValueError', `linha ${line}`);
    const s = await py(code, 8);
    assert.equal(s.caught, undefined);
    assert.deepEqual(s.scalars, [{ name: 'e', value: 'ValueError: ruim' }]);
  });

  it('JavaScript: o parâmetro de .catch((e) => ...) e o new Error guardado são valores', async () => {
    const code = "try {\n  JSON.parse('{');\n} catch (e) {\n  console.log('}');\n  console.log(e);\n}\nconst p = q.catch((e) => {\n  console.log(e);\n});";
    assert.equal((await js(code, 5)).caught?.message, 'ruim');
    const s = await js(code, 8);
    assert.equal(s.caught, undefined);
    assert.deepEqual(s.scalars, [{ name: 'e', value: 'Error: ruim' }]);
  });

  it('acha o catch de várias linhas, com vários tipos, com anotação e numa linha só', () => {
    const at = (code: string, line: number, name = 'e', python = false) => inCatch(code.split('\n'), line, python, name);
    assert.ok(at('catch (IOException |\n       SQLException e) {\n  x();\n}', 3));
    assert.ok(at('} catch (e: unknown) {\n  x();\n}', 2));
    assert.ok(at('} catch (FormatException e) when (e.Code == 1)\n{\n  x();\n}', 3));
    assert.ok(at('try { a(); } catch (e) { b(e); }', 1));
    assert.ok(at('except (A,\n        B) as e:\n    x()', 3, 'e', true));
    assert.ok(at('except A as e: x(e)', 1, 'e', true));
    assert.ok(!at('} catch (erro) {\n  x();\n}', 2));
    assert.ok(!at('} catch (e) {\n  x();\n}\ny();', 4));
  });

  it('a frase fala em except no Python e não diz que o programa parou', () => {
    const stop = (extra: Partial<Snapshot>): Snapshot => ({ line: 2, file: 'a.py', pointers: [], arrays: [], ...extra });
    const view = explainHandled(stop({}), stop({ line: 4, caught: { name: 'e', type: 'LookupError', message: 'x' } }), 'pt');
    assert.deepEqual(view?.sentences, ['A linha 2 deu erro, e o programa pulou direto para o except: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.']);
    const known = explainHandled(stop({ file: 'a.js' }), stop({ file: 'a.js', line: 4, caught: { name: 'e', type: 'KeyError', message: "'x'" } }), 'en');
    assert.equal(known?.sentences.length, 2);
    assert.match(known?.sentences[0] ?? '', /straight to the catch/);
  });
});
