import * as assert from 'node:assert/strict';
import { seen, snapshotOf, stepOf, type FakeProgram, type Paging, type Raw } from './debuggerFalso';

/*
 * Ruby pelo rdbg (koichisasada.vscode-rdbg, debug 1.11, Ruby 4.0): formatos copiados da sessão real.
 * Todo valor vem com filhos, até o 7; os itens só saem com filter "indexed", e uma expressão que dá
 * erro responde com o próprio erro.
 */

const cls = (type: string): Raw => ({ name: '#class', value: type, type: 'Class', kids: [] });
const value = (name: string, text: string, type: string, extra: Partial<Raw> = {}): Raw => ({ name, value: text, type, indexedVariables: 0, namedVariables: 1, kids: [cls(type)], ...extra });
const int = (name: string, n: number) => value(name, String(n), 'Integer');
const str = (name: string, s: string) => value(name, `"${s}"`, 'String', { kids: [cls('String'), int('#length', s.length)] });
const nil = (name: string) => value(name, 'nil', 'NilClass');
const array = (name: string, items: Raw[]): Raw => ({
  ...value(name, `[${items.map((i) => i.value).join(', ')}]`, 'Array'),
  indexedVariables: items.length,
  ...(items.length > 0 ? { items } : { kids: undefined }),
});
const hash = (name: string, entries: Raw[]): Raw => ({ ...value(name, `{${entries.map((e) => `${e.name} => ${e.value}`).join(', ')}}`, 'Hash'), namedVariables: entries.length, kids: entries.length > 0 ? [cls('Hash'), ...entries] : undefined });
const object = (name: string, type: string, address: string, fields: Raw[]): Raw => ({ ...value(name, `#<${type}:${address} ${fields.map((f) => `${f.name}=${f.value}`).join(', ')}>`, type), kids: [cls(type), ...fields] });
const main = value('%self', 'main', 'Object');
const pages = (v: Raw, p: Paging) => (p.filter === 'indexed' ? (v.items ?? []).slice(p.start ?? 0, (p.start ?? 0) + (p.count ?? 1000)).map((c, i) => ({ ...c, name: String((p.start ?? 0) + i) })) : (v.kids ?? []));

const ruby = (source: string, line: number, locals: Raw[], extra: Partial<FakeProgram> = {}): FakeProgram => ({
  type: 'rdbg',
  file: '/x/notas.rb',
  source,
  line,
  frame: '<main>',
  scopes: { 'Local variables': [main, ...locals], 'Global variables': [value('$stdout', '#<IO:<STDOUT>>', 'IO')] },
  pages,
  ...extra,
});

describe('Ruby (formatos do rdbg real)', () => {
  it('lista, dicionário, texto, símbolo, número e nil', async () => {
    const s = await snapshotOf(
      ruby('notas = [7, 9]\nnada = nil\nputs 1\n', 3, [
        array('notas', [int('', 7), int('', 9)]),
        hash('idade', [int('"Ana"', 20), int(':bia', 21)]),
        array('vazia', []),
        hash('vazio', []),
        str('nome', 'Ana'),
        value('longo', '"linha um\\n" + "linha dois"', 'String'),
        value('media', '8.5', 'Float'),
        value('ok', 'true', 'TrueClass'),
        value('sim', ':ok', 'Symbol'),
        value('faixa', '1..3', 'Range'),
        nil('nada'),
        int('i', 1),
      ]),
    );
    assert.deepEqual(seen(s), {
      notas: ['7', '9'],
      idade: { '"Ana"': '20', ':bia': '21' },
      vazia: [],
      vazio: {},
      nome: '"Ana"',
      longo: '"linha um\\nlinha dois"',
      media: '8.5',
      ok: 'true',
      sim: ':ok',
      faixa: '1..3',
      nada: 'nil',
      i: 1,
    });
  });

  it('variável que ainda não rodou vem como nil, e não aparece', async () => {
    const source = 'def soma(a, b)\n  x = nil\n  y = a + b\n  y\nend\ntotal = soma(1, 2)\nputs total\n';
    const frames = [
      { name: 'Object#soma', line: 3 },
      { name: '<main>', line: 6 },
    ];
    const s = await snapshotOf(ruby(source, 3, [int('a', 1), int('b', 2), nil('x'), nil('y')], { frames, below: [{ 'Local variables': [main, nil('total')], 'Global variables': [] }] }));
    assert.deepEqual(seen(s), { a: 1, b: 2, x: 'nil' });
    assert.deepEqual(s.calls?.map((c) => [c.name, c.owner, c.program, c.vars.map((v) => v.name)]), [
      ['<module>', undefined, true, []],
      ['soma', undefined, undefined, ['a', 'b', 'x']],
    ]);
    assert.deepEqual(s.calls?.[1].args, ['a', 'b']);
  });

  it('conjunto lido pelo programa, com o tamanho de verdade', async () => {
    const s = await snapshotOf(ruby('s = Set[1, 2]\nputs 1\n', 2, [value('s', 'Set[1, 2]', 'Set'), value('v', 'Set[]', 'Set')], { evaluate: { 's.to_a': array('', [int('', 1), int('', 2)]), 'v.to_a': array('', []) } }));
    assert.deepEqual(seen(s), { s: { set: ['1', '2'] }, v: { set: [] } });
  });

  it('objeto do aluno: os campos com @, a identidade e o Struct', async () => {
    const source = 'class No\n  def initialize(v)\n    @valor = v\n  end\nend\nPonto = Struct.new(:x, :y)\na = No.new(2)\nputs 1\n';
    const b = object('@prox', 'No', '0x0002', [int('@valor', 1), nil('@prox')]);
    const p: Raw = { ...value('p', '#<struct Ponto x=1, y=2>', 'Ponto'), kids: [cls('Ponto'), int('x', 1), int('y', 2)] };
    const s = await snapshotOf(ruby(source, 8, [object('a', 'No', '0x0001', [int('@valor', 2), b]), object('outro', 'No', '0x0002', [int('@valor', 1), nil('@prox')]), p]));
    assert.deepEqual(seen(s), { a: { No: { '@valor': '2', '@prox': 'No' } }, outro: { No: { '@valor': '1', '@prox': 'nil' } }, p: { Ponto: { x: '1', y: '2' } } });
    const a = s.heap?.find((o) => o.id === '0x0001');
    assert.equal(a?.fields[1].ref, '0x0002');
    assert.equal(s.refs?.find((r) => r.name === 'outro')?.ref, '0x0002');
  });

  it('dentro do método: self é o dono; no topo, não aparece', async () => {
    const source = 'TAXA = 2\nclass Conta\n  def deposita(v)\n    @saldo += v - TAXA\n  end\nend\nc = Conta.new\nc.deposita(5)\n';
    const self = object('%self', 'Conta', '0x0001', [int('@saldo', 0)]);
    const s = await snapshotOf(
      ruby(source, 4, [], {
        frames: [
          { name: 'Conta#deposita', line: 4 },
          { name: '<main>', line: 8 },
        ],
        scopes: { 'Local variables': [self, int('v', 5)], 'Global variables': [] },
        below: [{ 'Local variables': [main, object('c', 'Conta', '0x0001', [int('@saldo', 0)])], 'Global variables': [] }],
        evaluate: { TAXA: int('', 2) },
      }),
    );
    assert.deepEqual(seen(s), { self: { Conta: { '@saldo': '0' } }, v: 5, TAXA: 2 });
    assert.deepEqual(s.calls?.[1].owner, 'Conta');
  });

  it('constante e global do topo aparecem; a que ainda não existe, não', async () => {
    const erro = value('', '#<NameError: uninitialized constant LIMITE>', 'NameError');
    const source = '$total = 10\nLIMITE = 3\nputs $total\n';
    const s = await snapshotOf(ruby(source, 2, [], { evaluate: { $total: int('', 10), LIMITE: erro } }));
    assert.deepEqual(seen(s), { $total: 10 });
  });

  it('erro capturado no rescue', async () => {
    const source = 'begin\n  1 / 0\nrescue ZeroDivisionError => e\n  puts e.message\nend\n';
    const s = await snapshotOf(ruby(source, 4, [value('e', '#<ZeroDivisionError: divided by 0>', 'ZeroDivisionError')]));
    assert.deepEqual(s.caught, { name: 'e', type: 'ZeroDivisionError', message: 'divided by 0' });
  });

  it('bloco é uma função sem nome; o rescue não é uma chamada nova', async () => {
    const source = 'def usa(v)\n  v.each do |i|\n    puts i\n  end\nend\nusa([1])\n';
    const s = await snapshotOf(
      ruby(source, 3, [array('v', [int('', 1)]), int('i', 1)], {
        frames: [
          { name: 'block in Object#usa', line: 3 },
          { name: 'Object#usa', line: 2 },
          { name: '<main>', line: 6 },
        ],
        below: [{ 'Local variables': [main, array('v', [int('', 1)])] }, { 'Local variables': [main] }],
      }),
    );
    assert.deepEqual(s.calls?.map((c) => [c.name, c.kind]), [
      ['<module>', undefined],
      ['usa', undefined],
      ['<lambda>', 'anonymous'],
    ]);
    const r = await snapshotOf(
      ruby('def usa\n  1 / 0\nrescue => e\n  puts e\nend\nusa\n', 4, [value('e', '#<ZeroDivisionError: divided by 0>', 'ZeroDivisionError')], {
        frames: [
          { name: 'rescue in Object#usa', line: 4 },
          { name: 'Object#usa', line: 1 },
          { name: '<main>', line: 6 },
        ],
        below: [{ 'Local variables': [main] }, { 'Local variables': [main] }],
      }),
    );
    assert.deepEqual(r.calls?.map((c) => [c.name, c.line]), [
      ['<module>', 6],
      ['usa', 4],
    ]);
  });

  it('push com pop é pilha, << com shift é fila', async () => {
    const source = 'p = []\np.push(1)\np.pop\nf = []\nf << 1\nf.shift\nputs 1\n';
    const s = await snapshotOf(ruby(source, 7, [array('p', [int('', 1)]), array('f', [int('', 1)])]));
    assert.deepEqual(seen(s), { p: { stack: ['1'] }, f: { queue: ['1'] } });
  });

  it('a condição é perguntada ao programa só quando não chama nada que o mude', async () => {
    const evaluate = { 'a > 3': value('', 'true', 'TrueClass'), 'v.size > 0': value('', 'true', 'TrueClass') };
    const boa = await snapshotOf(ruby('a = 5\nif a > 3 && v.size > 0\n  puts a\nend\n', 2, [int('a', 5), array('v', [int('', 1)])], { evaluate }));
    assert.deepEqual(boa.condition?.parts.map((p) => [p.text, p.values, p.value]), [
      ['a > 3', '5 > 3', true],
      ['v.size > 0', '1 > 0', true],
    ]);
    assert.deepEqual(boa.block, { from: 3, to: 4 });
    for (const linha of ['while linha = gets', 'while continua', 'if fila.shift > 0', 'if v.any? { |x| fila.pop }', 'if v.delete(1)']) {
      const { snapshot, asked } = await stepOf(ruby(`${linha}\n  puts 1\nend\n`, 1, [array('fila', [int('', 1)]), array('v', [int('', 1)])]));
      // Saber se as duas listas são a mesma só lê; o que não pode é rodar a condição.
      assert.deepEqual(asked.filter((a) => a.startsWith('evaluate') && !a.includes('.equal?(')), [], linha);
      assert.equal(snapshot.condition?.result, undefined);
    }
  });

  it('objeto de biblioteca com texto vira valor; sem texto, entra no aviso', async () => {
    const s = await snapshotOf(ruby('puts 1\n', 1, [value('q', '(3/2)', 'Rational'), value('m', '#<Thread::Mutex:0x000001e3b5cdbaa0>', 'Thread::Mutex'), value('soma', '#<Proc:0x000001 notas.rb:2 (lambda)>', 'Proc')]));
    assert.deepEqual(seen(s), { q: '(3/2)', soma: 'function' });
    assert.deepEqual(s.unread, [{ name: 'm', type: 'Mutex' }]);
  });
});
