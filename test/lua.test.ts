import * as assert from 'node:assert/strict';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import { seen, snapshotOf, type FakeProgram, type Paging, type Raw } from './debuggerFalso';

/*
 * Lua pelo lua-debug (actboy168.lua-debug 2.3, Lua 5.4): formatos copiados da sessão real.
 * Uma tabela só entrega os itens a quem pede filter "indexed" (a partir da posição 1); sem filtro vêm
 * só as chaves com nome. indexedVariables é o tamanho mais um.
 */

const int = (name: string, n: number, extra: Partial<Raw> = {}): Raw => ({ name, value: String(n), type: 'integer', evaluateName: name, ...extra });
const text = (name: string, s: string): Raw => ({ name, value: `'${s}'`, type: 'string', evaluateName: name, memoryReference: 'memory_1' });
const fn = (name: string, line: number): Raw => ({ name, value: `./notas.lua:${line}`, type: 'function', evaluateName: name, kids: [] });
const table = (name: string, items: Raw[], named: Raw[] = [], value = '{...}'): Raw => ({
  name,
  value,
  type: 'table',
  evaluateName: name,
  indexedVariables: items.length + 1,
  namedVariables: Math.max(1, named.length),
  items: items.map((v, i) => ({ ...v, name: i < 999 ? `[${String(i + 1).padStart(3, '0')}]` : String(i + 1), evaluateName: `${name}[${i + 1}]` })),
  kids: named,
});
const pages = (v: Raw, p: Paging) => {
  if (p.filter !== 'indexed') return v.kids ?? [];
  const start = Math.max(1, p.start ?? 1);
  return (v.items ?? []).slice(start - 1, p.count ? (p.start ?? 1) + p.count - 1 : undefined);
};
const env = table('_ENV', [], [int('x', 1)]);

const lua = (source: string, line: number, locals: Raw[], extra: Partial<FakeProgram> = {}, globals: Raw[] = []): FakeProgram => ({
  type: 'lua',
  file: '/x/notas.lua',
  source,
  line,
  frame: '(main)',
  scopes: { Local: locals, Upvalue: [env], 'Global!': globals, 'Standard!': [] },
  pages,
  ...extra,
});

describe('Lua (formatos do lua-debug real)', () => {
  it('lista, dicionário, texto, número e nil', async () => {
    const s = await snapshotOf(
      lua('local notas = {7, 9}\nprint(1)\n', 2, [
        table('notas', [int('', 7), int('', 9)], [], '{7,9}'),
        table('idade', [], [int('Ana', 20), int('Bia', 21)], '{Ana=20,Bia=21}'),
        table('esparsa', [], [text('[001]', 'a'), text('[005]', 'b')], "{[001]='a',[005]='b'}"),
        table('misto', [int('', 1), int('', 2)], [text('chave', 'v')], "{1,2,chave='v'}"),
        table('vazia', []),
        text('nome', 'Ana'),
        { name: 'media', value: '8.5', type: 'float' },
        { name: 'ok', value: 'true', type: 'boolean' },
        { name: 'nada', value: 'nil', type: 'nil' },
        int('(for state #1)', 3),
        int('i', 1),
      ]),
    );
    assert.deepEqual(seen(s), {
      notas: ['7', '9'],
      idade: { Ana: '20', Bia: '21' },
      esparsa: { '1': "'a'", '5': "'b'" },
      misto: { '1': '1', '2': '2', chave: "'v'" },
      vazia: [],
      nome: "'Ana'",
      media: '8.5',
      ok: 'true',
      nada: 'nil',
      i: 1,
    });
  });

  it('as posições de uma lista começam em 1', async () => {
    const s = await snapshotOf(lua('local notas = {7, 9}\nprint(1)\n', 2, [table('notas', [int('', 7), int('', 9)])]));
    assert.equal(s.arrays[0].first, 1);
  });

  it('variável sem local é global, e aparece no topo do programa', async () => {
    const source = 'total = 10\nfunction usa() end\nprint(total)\n';
    const s = await snapshotOf(lua(source, 3, [], {}, [int('total', 10), table('arg', []), fn('usa', 2)]));
    assert.deepEqual(seen(s), { total: 10 });
  });

  it('dentro da função, só entra a global e o local de fora que ela usa', async () => {
    const source = 'local contador = 0\ntotal = 10\noutra = 1\nfunction soma(v)\n  contador = contador + 1\n  return total + v\nend\nprint(soma(5))\n';
    const s = await snapshotOf(
      lua(source, 6, [], {
        frames: [
          { name: 'soma', line: 6 },
          { name: '(main)', line: 8 },
        ],
        scopes: { Parameter: [int('v', 5)], Local: [], Upvalue: [int('contador', 1), env], 'Global!': [int('outra', 1), int('total', 10)] },
        below: [{ Local: [int('contador', 1)], Upvalue: [env], 'Global!': [] }],
      }),
    );
    assert.deepEqual(seen(s), { v: 5, contador: 1, total: 10 });
    assert.deepEqual(s.calls?.map((c) => [c.name, c.program, c.args]), [
      ['<module>', true, undefined],
      ['soma', undefined, ['v']],
    ]);
  });

  it('local function para no end, e é ali que ela passa a existir', async () => {
    const source = 'local function dobro(n)\n  return n * 2\nend\nlocal triplo = function(n)\n  return n * 3\nend\nfunction soma(a, b)\n  return a + b\nend\nprint(dobro(4))\n';
    const said = async (from: FakeProgram, to: FakeProgram) => {
      const h = new History();
      for (const stop of [from, to]) h.push(await snapshotOf(stop));
      const step = h.current();
      return step && makeFrame(step, DEFAULT_FRAME_OPTIONS).explanation;
    };
    const created = (name: string) => [`A função ${name} foi criada. O código dela só roda quando alguém a chamar.`];
    assert.deepEqual(await said(lua(source, 3, []), lua(source, 6, [])), created('dobro'));
    assert.deepEqual(await said(lua(source, 6, []), lua(source, 9, [])), created('triplo'));
    // A global para de novo na linha do nome dela, e quem conta é aquela parada.
    assert.deepEqual(await said(lua(source, 9, []), lua(source, 7, [])), ['Nada mudou neste passo.']);
    // Dentro da função, o end é o fim dela.
    const inside = (line: number) => lua(source, line, [], { frames: [{ name: 'dobro', line }, { name: '(main)', line: 10 }], scopes: { Parameter: [int('n', 4)], Local: [], Upvalue: [env] }, below: [{ Local: [], Upvalue: [env] }] });
    assert.doesNotMatch((await said(inside(3), lua(source, 10, [])))?.join(' ') ?? '', /foi criada/);
  });

  it('objeto feito com setmetatable tem a classe do método que ele alcança', async () => {
    const source = [
      'local Conta = {}',
      'Conta.__index = Conta',
      'function Conta.novo(dono)',
      '  return setmetatable({dono = dono, saldo = 0}, Conta)',
      'end',
      'function Conta:depositar(v)',
      '  self.saldo = self.saldo + v',
      'end',
      "local a = Conta.novo('Ana')",
      'a:depositar(5)',
      '',
    ].join('\n');
    const classe = table('Conta', [], [fn('depositar', 6), fn('novo', 3)]);
    classe.kids?.push({ ...classe, name: '__index' });
    const conta = (name: string) => table(name, [], [{ ...classe, name: '[metatable]' }, text('dono', 'Ana'), int('saldo', 0)]);
    const s = await snapshotOf(
      lua(source, 7, [], {
        frames: [
          { name: 'depositar', line: 7 },
          { name: '(main)', line: 10 },
        ],
        scopes: { Parameter: [conta('self'), int('v', 5)], Local: [], 'Global!': [] },
        below: [{ Local: [classe, conta('a')], 'Global!': [] }],
      }),
    );
    assert.deepEqual(seen(s).self, { Conta: { dono: "'Ana'", saldo: '0' } });
    assert.deepEqual(
      s.calls?.map((c) => [c.name, c.owner]),
      [
        ['<module>', undefined],
        ['depositar', 'Conta'],
      ],
    );
    const topo = await snapshotOf(lua(source, 10, [classe, conta('a')]));
    assert.deepEqual(Object.keys(seen(topo)), ['a']);
    const nascendo = await snapshotOf(lua(source, 2, [table('Conta', [])]));
    assert.deepEqual(seen(nascendo), {});
  });

  it('lista de tabelas mostra o que o debugger já resume; grafo mostra as vizinhas', async () => {
    const s = await snapshotOf(
      lua('local gente = {}\nprint(1)\n', 2, [
        table('gente', [table('', [], [text('nome', 'Ana')], "{nome='Ana'}"), table('', [], [text('nome', 'Bia')], "{nome='Bia'}")]),
        table('grafo', [], [table('A', [text('', 'B'), text('', 'C')]), table('B', [])]),
        table('m', [table('', [int('', 1), int('', 2)]), table('', [int('', 3), int('', 4)])]),
      ]),
    );
    assert.deepEqual(seen(s).gente, ["{nome: 'Ana'}", "{nome: 'Bia'}"]);
    assert.deepEqual(seen(s).grafo, { A: ["'B'", "'C'"], B: '[]' });
    assert.deepEqual(seen(s).m, [
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('tabela vazia usada com chave de texto nasce como dicionário', async () => {
    const source = "local idade = {}\nlocal notas = {}\nlocal cor = {}\nidade['Ana'] = 20\nnotas[1] = 7\ncor.nome = 'azul'\n";
    const s = await snapshotOf(lua(source, 4, [table('idade', []), table('notas', []), table('cor', [])]));
    assert.deepEqual(s.maps?.map((m) => m.name), ['idade', 'cor']);
  });

  it('table.insert com table.remove é pilha, e remove(t, 1) é fila', async () => {
    const source = 'local p = {}\ntable.insert(p, 1)\ntable.remove(p)\nlocal f = {}\ntable.insert(f, 1)\ntable.remove(f, 1)\nprint(1)\n';
    const s = await snapshotOf(lua(source, 7, [table('p', [int('', 1)]), table('f', [int('', 1)])]));
    assert.deepEqual(seen(s), { p: { stack: ['1'] }, f: { queue: ['1'] } });
  });
});
