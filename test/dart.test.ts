import * as assert from 'node:assert/strict';
import { seen, snapshotOf, stepOf, type FakeProgram, type Paging, type Raw } from './debuggerFalso';

/*
 * Dart pelo Dart-Code (sessão "dart", Dart 3.10): formatos copiados da sessão real. Nenhuma variável
 * traz type: o que ela é está no valor ("Map (2 items)", "Conta (Conta de Ana)").
 */

const plain = (name: string, value: string): Raw => ({ name, value, evaluateName: name });
const list = (name: string, items: Raw[], type = 'List'): Raw => ({
  ...plain(name, `${type} (${items.length} items)`.replace('(1 items)', '(1 item)')),
  indexedVariables: items.length,
  kids: items.map((v, i) => ({ ...v, name: `[${i}]`, evaluateName: `${name}[${i}]` })),
});
const map = (name: string, entries: [string, Raw][]): Raw => ({
  ...plain(name, `Map (${entries.length} items)`),
  kids: entries.map(([key, v], i) => ({ name: String(i), value: `${key} -> ${v.value}`, kids: [{ name: 'key', value: key }, { ...v, name: 'value', evaluateName: `${name}[${key}]` }] })),
});
const object = (name: string, value: string, fields: Raw[]): Raw => ({
  ...plain(name, value),
  kids: [...fields, { name: 'hashCode', value: '3023293989' }, { name: 'runtimeType', value: `Type (${value.split(' ')[0]})`, kids: [] }].map((f) => ({ ...f, evaluateName: `${name}.${f.name}` })),
});

const dart = (source: string, line: number, locals: Raw[], extra: Partial<FakeProgram> = {}): FakeProgram => ({
  type: 'dart',
  file: '/x/notas.dart',
  source,
  line,
  scopes: { Locals: locals, Globals: [] },
  pages: (v: Raw, p: Paging) => (v.kids ?? []).slice(p.start ?? 0, p.count ? (p.start ?? 0) + p.count : undefined),
  ...extra,
});

describe('Dart (formatos do Dart-Code real)', () => {
  it('lista, dicionário, conjunto, texto, número e null', async () => {
    const s = await snapshotOf(
      dart('void main() {\n  print(1);\n}\n', 2, [
        list('notas', [plain('', '7'), plain('', '9')]),
        list('uma', [plain('', '7')]),
        list('bytes', [plain('', '7')], 'Uint8List'),
        list('vazia', []),
        map('idade', [['"Ana"', plain('', '20')], ['"Bia"', plain('', '21')]]),
        map('vazio', []),
        list('vistos', [plain('', '1'), plain('', '2')], 'Set'),
        list('nenhum', [], 'Set'),
        plain('nome', '"Ana"'),
        plain('media', '8.5'),
        plain('ok', 'true'),
        plain('nada', 'null'),
        plain('soma', 'Closure'),
        plain('i', '1'),
      ]),
    );
    assert.deepEqual(seen(s), {
      notas: ['7', '9'],
      uma: ['7'],
      bytes: ['7'],
      vazia: [],
      idade: { '"Ana"': '20', '"Bia"': '21' },
      vazio: {},
      vistos: { set: ['1', '2'] },
      nenhum: { set: [] },
      nome: '"Ana"',
      media: '8.5',
      ok: 'true',
      nada: 'null',
      soma: 'function',
      i: 1,
    });
  });

  it('lista de dicionários e grafo mostram o que há dentro', async () => {
    const s = await snapshotOf(
      dart('void main() {\n  print(1);\n}\n', 2, [
        list('gente', [map('g0', [['"nome"', plain('', '"Ana"')], ['"nota"', plain('', '9')]])]),
        map('grafo', [['"A"', list('', [plain('', '"B"'), plain('', '"C"')])], ['"B"', list('', [])]]),
        list('m', [list('m0', [plain('', '1'), plain('', '2')]), list('m1', [plain('', '3'), plain('', '4')])]),
      ]),
    );
    assert.deepEqual(seen(s).gente, ['{"nome": "Ana", "nota": 9}']);
    assert.deepEqual(seen(s).grafo, { '"A"': ['"B"', '"C"'], '"B"': '[]' });
    assert.deepEqual(seen(s).m, [
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('objeto do aluno: os campos, sem o que toda classe do Dart tem', async () => {
    const source = "enum Cor { azul }\nclass No {\n  int valor;\n  No? prox;\n  No(this.valor);\n}\nvoid main() {\n  final a = No(2);\n  print(a);\n}\n";
    const b = object('a.prox', "No (Instance of 'No')", [plain('valor', '1'), plain('prox', 'null')]);
    const s = await snapshotOf(
      dart(source, 9, [object('a', "No (Instance of 'No')", [plain('valor', '2'), { ...b, name: 'prox' }]), object('outro', "No (Instance of 'No')", [plain('valor', '1'), plain('prox', 'null')]), object('cor', 'Cor (Cor.azul)', [plain('_name', '"azul"')])], {
        evaluate: { 'identical(outro, a)': 'false', 'identical(outro, a.prox)': 'true' },
      }),
    );
    assert.deepEqual(seen(s), { a: { No: { valor: '2', prox: 'No' } }, outro: { No: { valor: '1', prox: 'null' } }, cor: 'Cor.azul' });
    assert.equal(s.refs?.find((r) => r.name === 'outro')?.ref, s.heap?.[0].fields[1].ref);
  });

  it('dentro do método aparecem o objeto e a classe; global só a que a função usa', async () => {
    const source = 'int total = 10;\nint outra = 1;\nconst taxa = 2;\nclass Conta {\n  double saldo = 0;\n  void deposita(int v) {\n    saldo += v + total + taxa;\n  }\n}\nvoid main() {\n  Conta().deposita(5);\n}\n';
    const self = object('this', "Conta (Instance of 'Conta')", [plain('saldo', '0.0')]);
    const s = await snapshotOf(
      dart(source, 7, [], {
        frames: [
          { name: 'Conta.deposita', line: 7 },
          { name: 'main', line: 11 },
          { name: '_delayEntrypointInvocation.<anonymous closure>', line: 313, source: { name: 'dart:isolate-patch', presentationHint: 'deemphasize' } } as never,
        ],
        scopes: { Locals: [self, plain('v', '5')], Globals: [{ name: 'taxa', value: '<not initialized>' }, plain('total', '10'), plain('outra', '1')] },
        below: [{ Locals: [], Globals: [] }],
      }),
    );
    assert.deepEqual(seen(s), { this: { Conta: { saldo: '0.0' } }, v: 5, total: 10 });
    assert.deepEqual(
      s.calls?.map((c) => [c.name, c.owner, c.args]),
      [
        ['main', undefined, undefined],
        ['deposita', 'Conta', ['v']],
      ],
    );
  });

  it('fila, data e registro de biblioteca viram algo legível; o resto entra no aviso', async () => {
    const s = await snapshotOf(
      dart('void main() {\n  print(1);\n}\n', 2, [object('fila', 'ListQueue ({1, 2})', [plain('_head', '0')]), object('data', 'DateTime (2026-01-02 00:00:00.000)', []), object('big', '_BigIntImpl (7)', []), object('par', 'Record', [plain('$1', '1'), plain('$2', '"um"')]), object('t', "Timer (Instance of 'Timer')", [])], {
        evaluate: { 'fila.toList()': list('', [plain('', '1'), plain('', '2')]) },
      }),
    );
    assert.deepEqual(seen(s), { fila: { queue: ['1', '2'] }, data: '2026-01-02 00:00:00.000', big: '7', par: '(1, "um")' });
    assert.deepEqual(s.unread, [{ name: 't', type: 'Timer' }]);
  });

  it('erro capturado no catch', async () => {
    const source = "void main() {\n  try {\n    int.parse('x');\n  } on FormatException catch (e) {\n    print(e);\n  }\n}\n";
    const s = await snapshotOf(dart(source, 5, [object('e', 'FormatException (FormatException: ruim)', [plain('message', '"ruim"')])]));
    assert.deepEqual(s.caught, { name: 'e', type: 'FormatException', message: 'ruim' });
  });

  it('removeLast tira do fim (pilha), removeAt(0) e removeFirst tiram do começo (fila)', async () => {
    const source = 'void main() {\n  p.add(1);\n  p.removeLast();\n  f.add(1);\n  f.removeAt(0);\n  print(1);\n}\n';
    const s = await snapshotOf(dart(source, 6, [list('p', [plain('', '1')]), list('f', [plain('', '1')])]));
    assert.deepEqual(seen(s), { p: { stack: ['1'] }, f: { queue: ['1'] } });
  });

  it('não avalia texto com código dentro', async () => {
    const { asked } = await stepOf(dart("void main() {\n  if ('${conta()}' == '3') {\n    print(1);\n  }\n}\n", 2, []));
    assert.ok(!asked.some((a) => a.startsWith('evaluate')));
  });
});
