import * as assert from 'node:assert/strict';
import { diff } from '../src/model/diff';
import { DEFAULT_FRAME_OPTIONS, makeFrame, type Frame } from '../src/model/frame';
import { explainHeap } from '../src/model/heap';
import { History } from '../src/model/history';
import { answers } from '../src/model/predict';
import { findStep } from '../src/model/session';
import type { ObjectField, Snapshot } from '../src/model/snapshot';
import { traceTable } from '../src/model/trace';
import { snapshotOf, type Raw } from './debuggerFalso';

/*
 * O painel guarda números, textos, listas, objetos e null em lugares diferentes. Para o aluno é tudo a mesma
 * variável: s = null e depois s = "Ana" não cria nada, e lista = null não tira a lista de escopo. Os valores e os
 * tipos são os que cada debugger manda.
 */

const v = (name: string, value: string, type: string, kids?: Raw[]): Raw => ({ name, value, type, evaluateName: name, ...(kids ? { kids } : {}) });

/** Uma função parada linha por linha: cada parada tem a linha e as variáveis que o debugger lista. */
async function walk(p: { type: string; file: string; scope?: string; frame?: string }, source: string, stops: [number, ...Raw[]][], language: 'pt' | 'en' = 'pt'): Promise<Frame[]> {
  const history = new History();
  const frames: Frame[] = [];
  for (const [line, ...vars] of stops) {
    history.push(await snapshotOf({ type: p.type, file: p.file, source, line, frame: p.frame ?? 'f', scopes: { [p.scope ?? 'Locals']: vars }, previous: history.current()?.snapshot, reason: 'step', stepped: true }));
    frames.push(makeFrame(history.current()!, { ...DEFAULT_FRAME_OPTIONS, language }));
  }
  return frames;
}
/** As frases depois da primeira parada. */
const story = async (...args: Parameters<typeof walk>) => (await walk(...args)).slice(1).map((f) => f.explanation.join(' '));

const JAVA = { type: 'java', file: '/A.java', scope: 'Local', frame: 'A.main(String[])' };
const JAVA_CODE = 'public class A {\n  static class No { int v; No prox; }\n  public static void main(String[] args) {\n    String s = null;\n    No inicio = null;\n    int[] w = null;\n    s = "Ana";\n    inicio = new No();\n    w = new int[2];\n    s = null;\n    w = null;\n    inicio = null;\n    f();\n  }\n}';
// java-debug: o tipo de um null é "null".
const nulo = (name: string) => v(name, 'null', 'null');
const ana = v('s', '"Ana"', 'String');
const no = v('inicio', 'A$No@7', 'A$No', [v('v', '0', 'int'), v('prox', 'null', 'null')]);
const dois = v('w', 'int[2]@9', 'int[]', [v('0', '0', 'int'), v('1', '0', 'int')]);

describe('variável que passa por null', () => {
  it('Java: nasce valendo null, ganha o valor e volta a ser null', async () => {
    assert.deepEqual(
      await story(JAVA, JAVA_CODE, [
        [4],
        [5, nulo('s')],
        [6, nulo('s'), nulo('inicio')],
        [7, nulo('s'), nulo('inicio'), nulo('w')],
        [8, ana, nulo('inicio'), nulo('w')],
        [9, ana, no, nulo('w')],
        [10, ana, no, dois],
        [11, nulo('s'), no, dois],
        [12, nulo('s'), no, nulo('w')],
        [13, nulo('s'), nulo('inicio'), nulo('w')],
      ]),
      [
        's foi criada valendo null.',
        'inicio foi criada valendo null.',
        'w foi criada valendo null.',
        's mudou de null para "Ana".',
        'Um objeto No novo foi criado, e inicio aponta para ele.',
        'O array w foi criado com 2 posições.',
        's mudou de "Ana" para null.',
        'w mudou de [0, 0] para null.',
        'inicio agora não aponta para nenhum objeto.',
      ],
    );
  });

  it('o painel não diz que ela saiu de escopo quando ela passa a guardar outra coisa', async () => {
    const frames = await walk(JAVA, JAVA_CODE, [[8, ana, nulo('inicio'), dois], [9, ana, no, dois], [11, nulo('s'), no, dois], [12, nulo('s'), no, nulo('w')]]);
    assert.deepEqual(frames.slice(1).map((f) => f.changes), [[], [{ kind: 'scalar', name: 's', from: '"Ana"', to: 'null' }], [{ kind: 'scalar', name: 'w', from: '[0, 0]', to: 'null' }]]);
  });

  it('a que valia null e saiu mesmo de escopo', async () => {
    assert.deepEqual(await story(JAVA, JAVA_CODE, [[6, nulo('s'), nulo('inicio')], [7, nulo('s')]]), ['inicio saiu de escopo.']);
  });

  it('com a palavra de cada linguagem', async () => {
    const birth = async (p: Parameters<typeof walk>[0], source: string, line: number, value: Raw) => (await story(p, source, [[line], [line + 1, value]]))[0];
    assert.equal(await birth({ type: 'go', file: '/a.go', frame: 'main.main' }, 'package main\ntype No struct { v int; prox *No }\nfunc main() {\n\tvar inicio *No = nil\n\tf()\n}', 4, v('inicio', '*main.No nil', '*main.No')), 'inicio foi criada valendo nil.');
    assert.equal(await birth({ type: 'cppdbg', file: '/a.cpp', frame: 'main()' }, 'struct No { int v; No *prox; };\nint main() {\n  f();\n  No *inicio = nullptr;\n  f();\n}', 4, v('inicio', '0x0', 'No *')), 'inicio foi criada valendo nullptr.');
    assert.equal(await birth({ type: 'cppdbg', file: '/a.c', frame: 'main()' }, 'struct No { int v; struct No *prox; };\nint main() {\n  f();\n  struct No *inicio = NULL;\n  f();\n}', 4, v('inicio', '0x0', 'struct No *')), 'inicio foi criada valendo NULL.');
    const cs = { type: 'coreclr', file: '/Program.cs', frame: 'Program.Main() Line 4' };
    assert.equal(await birth(cs, 'class No { public int V; }\nclass Program {\n  static void Main() {\n    No inicio = null;\n    f();\n  }\n}', 4, v('inicio [No]', 'null', 'No')), 'inicio foi criada valendo null.');
  });

  it('em inglês', async () => {
    assert.deepEqual(await story(JAVA, JAVA_CODE, [[4], [5, nulo('s')], [8, ana, dois], [12, ana, nulo('w')]], 'en'), ['s was created with the value null.', 'The array w was created with 2 positions. s changed from null to "Ana".', 'w changed from [0, 0] to null.']);
  });
});

describe('variável que troca de tipo', () => {
  const list = (...items: string[]) => v('w', `(${items.length}) [${items.join(', ')}]`, 'Array', [...items.map((x, i) => v(String(i), x, 'number')), v('length', String(items.length), 'number')]);
  const objeto = v('w', 'No {v: 1}', 'No', [v('v', '1', 'number')]);

  it('JavaScript: continua a mesma, com o que ela guardava antes', async () => {
    const code = 'class No {}\nlet w = [1, 2];\nw = null;\nw = [3];\nw = 5;\nw = new No();\nw = "Ana";\nw = new No();\nw = 7;\nw = null;\nw = new Map([["a", 1]]);\nw = null;\nf();';
    const mapa = v('w', 'Map(1) {size: 1, a => 1}', 'Map', [v('[[Entries]]', 'Array(1)', 'Array', [v('0', '{"a" => 1}', 'Object', [v('key', "'a'", 'string'), v('value', '1', 'number')])]), v('size', '1', 'number')]);
    assert.deepEqual(
      await story({ type: 'pwa-node', file: '/a.js', scope: 'Local' }, code, [
        [2],
        [3, list('1', '2')],
        [4, v('w', 'null', 'null')],
        [5, list('3')],
        [6, v('w', '5', 'number')],
        [7, objeto],
        [8, v('w', "'Ana'", 'string')],
        [9, objeto],
        [10, v('w', '7', 'number')],
        [11, v('w', 'null', 'null')],
        [12, mapa],
        [13, v('w', 'null', 'null')],
      ]),
      [
        'A lista w foi criada com 2 itens.',
        'w mudou de [1, 2] para null.',
        'A lista w foi criada com 1 item.',
        'w mudou de [3] para 5.',
        'Um objeto No novo foi criado, e w aponta para ele.',
        "w mudou de No {v: 1} para 'Ana'.",
        'Um objeto No novo foi criado, e w aponta para ele.',
        'w mudou de No {v: 1} para 7.',
        'w mudou de 7 para null.',
        'O dicionário w foi criado com 1 chave.',
        'w mudou de {"a": 1} para null.',
      ],
    );
  });

  it('Python: lista que vira a soma dela, e None', async () => {
    const lista = (...items: string[]) => v('w', `[${items.join(', ')}]`, 'list', [...items.map((x, i) => v(String(i), x, 'int')), v('len()', String(items.length), 'int')]);
    assert.deepEqual(
      await story({ type: 'debugpy', file: '/a.py' }, 'w = [1, 2]\nw = sum(w)\nw = None\nw = [[1, 2], [3]]\nw = {1, 2}\nw = None\nf()', [
        [1],
        [2, lista('1', '2')],
        [3, v('w', '3', 'int')],
        [4, v('w', 'None', 'NoneType')],
        [5, v('w', '[[1, 2], [3]]', 'list', [v('0', '[1, 2]', 'list', [v('0', '1', 'int'), v('1', '2', 'int')]), v('1', '[3]', 'list', [v('0', '3', 'int')]), v('len()', '2', 'int')])],
        [6, v('w', '{1, 2}', 'set', [v('123', '1', 'int'), v('124', '2', 'int'), v('len()', '2', 'int')])],
        [7, v('w', 'None', 'NoneType')],
      ]),
      ['A lista w foi criada com 2 itens.', 'w mudou de [1, 2] para 3.', 'w mudou de 3 para None.', 'A lista w foi criada com 2 listas dentro, de tamanhos diferentes.', 'O conjunto w foi criado com 2 itens.', 'w mudou de {1, 2} para None.'],
    );
  });

  it('objeto que o painel não terminou de ler: sem inventar os campos', () => {
    const step = (heap: Snapshot['heap'], extra: Partial<Snapshot>): Snapshot => ({ line: 1, file: '/a.py', arrays: [], pointers: [], heap, ...extra });
    const five = step([], { pointers: [{ name: 'w', value: 5 }] });
    const from = (heap: Snapshot['heap']) => diff(step(heap, { refs: [{ name: 'w', ref: '@1' }] }), five);
    assert.deepEqual(from([{ id: '@1', type: 'No', fields: [], truncated: true }]), [{ kind: 'scalar', name: 'w', from: 'No {…}', to: '5' }]);
    assert.deepEqual(from([{ id: '@1', type: 'No', fields: [] }]), [{ kind: 'scalar', name: 'w', from: 'No {}', to: '5' }]);
    assert.deepEqual(from([]), [{ kind: 'scalar', name: 'w', from: '{…}', to: '5' }]);
  });

  it('para algo que o painel não desenha: não saiu de escopo', async () => {
    const before: Snapshot = { line: 1, file: '/x/a.rs', code: 'x', arrays: [{ name: 'v', values: ['1'], length: 1 }], pointers: [] };
    const after: Snapshot = { line: 2, file: '/x/a.rs', code: 'y', arrays: [], pointers: [], unread: [{ name: 'v', type: 'BTreeMap' }] };
    const history = new History();
    history.push(before);
    history.push(after);
    assert.deepEqual(makeFrame(history.current()!).explanation, ['O painel ainda não sabe desenhar v (BTreeMap). O valor está em Variáveis, no painel de execução do VS Code.']);
  });
});

describe('campo que passa por null', () => {
  const self = (fields: ObjectField[], file: string): Snapshot => ({
    line: 1,
    file,
    arrays: [],
    pointers: [],
    heap: [{ id: '@1', type: 'Aluno', fields }, { id: '@2', type: 'No', fields: [{ name: 'v', value: '1' }] }],
    refs: [{ name: 'this', ref: '@1' }],
  });
  const said = (from: Omit<ObjectField, 'name'>, to: Omit<ObjectField, 'name'>, language: 'pt' | 'en' = 'pt', file = '/A.java') => explainHeap(self([{ name: 'x', ...from }], file), self([{ name: 'x', ...to }], file), language);
  const vazio = { value: 'null', ref: null };

  it('no construtor, o campo ganha o texto, o número ou o array', () => {
    assert.deepEqual(said(vazio, { value: '"Bob"' }), ['this.x mudou de null para "Bob".']);
    assert.deepEqual(said(vazio, { value: '[0, 0]' }), ['this.x mudou de null para [0, 0].']);
    assert.deepEqual(said(vazio, { value: '"Bob"' }, 'en'), ['this.x changed from null to "Bob".']);
    assert.deepEqual(said({ value: 'undefined', ref: null }, { value: '3' }, 'pt', '/a.js'), ['this.x mudou de undefined para 3.']);
    assert.deepEqual(said({ value: '*main.No nil', ref: null }, { value: '3' }, 'pt', '/a.go'), ['this.x mudou de nil para 3.']);
  });

  it('de volta para null: o texto mudou, e a ligação com outro objeto acabou', () => {
    assert.deepEqual(said({ value: '"Bob"' }, vazio), ['this.x mudou de "Bob" para null.']);
    assert.deepEqual(said({ value: 'No', ref: '@2' }, vazio), ['this.x agora não aponta para nada: a ligação acabou ali.']);
    assert.deepEqual(said(vazio, { value: 'No', ref: '@2' }), ['this.x agora aponta para o objeto No (1).']);
  });

  it('de um objeto para um número', () => {
    assert.deepEqual(said({ value: 'No', ref: '@2' }, { value: '5' }, 'pt', '/a.py'), ['this.x mudou de No {v: 1} para 5.']);
  });
});

describe('teste de mesa com null', () => {
  const past = async () => (await walk(JAVA, JAVA_CODE, [[4], [5, nulo('s')], [8, ana, nulo('inicio')], [9, ana, no], [11, nulo('s'), no]])).map((f) => f.snapshot);

  it('a célula diz null, e não fica vazia como a de quem não existe', async () => {
    const table = traceTable(await past());
    assert.deepEqual([table.columns, table.rows.map((r) => r.values), table.rows.map((r) => r.changed)], [['s'], [[undefined], ['null'], ['"Ana"'], ['"Ana"'], ['null']], [[false], [true], [true], [false], [true]]]);
  });

  it('a busca pelo nome acha também o passo em que ela volta a ser null', async () => {
    const steps = await past();
    assert.deepEqual([findStep(steps, 0, 's', 1), findStep(steps, 1, 's', 1), findStep(steps, 2, 's', 1)], [1, 2, 4]);
  });

  it('no modo de adivinhar, null é uma resposta', async () => {
    assert.equal(answers((await past())[4]).s, 'null');
  });
});
