import * as assert from 'node:assert/strict';
import { diff } from '../src/model/diff';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import { rebinds } from '../src/model/rebind';
import type { Snapshot } from '../src/model/snapshot';

/*
 * "for vs in g.values()" e "linha = m[i]" fazem o nome apontar para outra lista. Comparar as duas posição
 * por posição dizia que a primeira foi alterada, e contava até trocas que ninguém fez.
 */

const step = (code: string, values: string[], extra: Partial<Snapshot> = {}): Snapshot => ({
  line: 1,
  file: 'a.py',
  code,
  pointers: [],
  scalars: [],
  arrays: [{ name: 'vs', values, length: values.length, kind: 'list' }],
  ...extra,
});
const say = (from: Snapshot, to: Snapshot, language: 'pt' | 'en' = 'pt') => {
  const h = new History();
  h.push(from);
  h.push(to);
  return makeFrame(h.current()!, { ...DEFAULT_FRAME_OPTIONS, language }).explanation;
};

describe('o nome passou a ser outra lista', () => {
  it('variável do for each, em cada linguagem', () => {
    assert.ok(rebinds('for vs in g.values():', 'vs', 'a.py'));
    assert.ok(rebinds('for no, vs in g.items():', 'vs', 'a.py'));
    assert.ok(rebinds('for (const vs of g.values()) for (const v of vs) soma(v);', 'vs', 'a.js'));
    assert.ok(rebinds('for (const [no, vs] of g) {', 'vs', 'a.js'));
    assert.ok(rebinds('for (int[] linha : m) {', 'linha', 'A.java'));
    assert.ok(rebinds('foreach (var linha in m)', 'linha', 'A.cs'));
    assert.ok(rebinds('for (const auto& linha : m) {', 'linha', 'a.cpp'));
    assert.ok(rebinds('for _, linha := range m {', 'linha', 'a.go'));
    assert.ok(!rebinds('for v in vs:', 'vs', 'a.py'));
  });

  it('atribuição que não usa a própria lista', () => {
    assert.ok(rebinds('vs = g[u]', 'vs', 'a.py'));
    assert.ok(rebinds('int[] vs = m[i];', 'vs', 'A.java'));
    assert.ok(rebinds('const vs = g.get(u);', 'vs', 'a.js'));
    assert.ok(rebinds('vs: list[int] = g[u]', 'vs', 'a.py'));
    assert.ok(rebinds('i = 0; vs = [];', 'vs', 'a.js'));
  });

  it('descer por um caminho dela mesma também é outra: o próximo nó, o galho da trie', () => {
    assert.ok(rebinds('p = p.prox;', 'p', 'a.js'));
    assert.ok(rebinds('while (p) p = p.prox', 'p', 'a.js'));
    assert.ok(rebinds('for (const c of w) n = n[c] ||= {};', 'n', 'a.js'));
    assert.ok(rebinds('n = (n[c] ??= {});', 'n', 'a.js'));
    assert.ok(rebinds("no = no['filhos'][c]", 'no', 'a.py'));
    // Já estas saem da lista antiga, e o que entrou ou saiu dela é o que ajuda.
    for (const code of ['v = v[1:]', 'v = v.slice(1);', 'v = v[1] + v']) assert.ok(!rebinds(code, 'v', 'a.js'), code);
  });

  it('mudança na própria lista continua sendo mudança', () => {
    for (const code of ['vs[0] = 3', 'vs.append(3)', 'vs += [3]', 'vs = vs + [3]', 'vs = sorted(vs)', 'x = vs[0]', 'f(vs=g[u])', 'self.vs = []', 'if vs == g[u]:', 'outros_vs = []', 'vs => 1']) assert.ok(!rebinds(code, 'vs', 'a.py'), code);
    // Em C++ e em Go, a = b copia os itens para o mesmo lugar.
    assert.ok(!rebinds('vs = g[u];', 'vs', 'a.cpp'));
  });

  it('diz que é outra lista, com os itens', () => {
    assert.deepEqual(diff(step('vs = g[u]', ['1', '2']), step('x', ['2', '1'])), [{ kind: 'array-replaced', array: 'vs', structure: 'list', text: '[2, 1]' }]);
    assert.deepEqual(say(step('vs = g[u]', ['1', '2']), step('x', ['3'])), ['vs agora é outra lista: [3].']);
    assert.deepEqual(say(step('vs = g[u]', ['1', '2']), step('x', ['3']), 'en'), ['vs is now a different list: [3].']);
    assert.deepEqual(say(step('vs[0] = 3', ['1', '2']), step('x', ['3', '2'])), ['vs[0] mudou de 1 para 3.']);
    // A mesma lista de novo: nada a dizer.
    assert.deepEqual(diff(step('vs = g[u]', ['1', '2']), step('x', ['1', '2'])), []);
  });

  it('matriz, conjunto e dicionário', () => {
    const matrix = (rows: string[][]): Partial<Snapshot> => ({ arrays: [{ name: 'm', values: rows.map(() => '[…]'), length: rows.length, rows: rows.map((r, i) => ({ name: `m[${i}]`, values: r, length: r.length })) }] });
    assert.deepEqual(say(step('m = outra', [], matrix([['1', '2'], ['3', '4']])), step('x', [], matrix([['1', '3'], ['2', '4']]))), ['m agora é outra matriz: [[1, 3], [2, 4]].']);
    const dict = (value: string): Partial<Snapshot> => ({ arrays: [], maps: [{ name: 'd', entries: [{ key: "'a'", value }], length: 1 }] });
    assert.deepEqual(say(step('for d in alunos:', [], dict('1')), step('x', [], dict('2'))), ["d agora é outro dicionário: {'a': 2}."]);
  });

  it('salto e passo não lido não dizem o que rodou: vale a comparação', () => {
    assert.deepEqual(diff(step('vs = g[u]', ['1', '2']), step('x', ['1', '3'], { jumped: true })), [{ kind: 'set', array: 'vs', index: 1, from: '2', to: '3' }]);
    assert.deepEqual(diff(step('vs = g[u]', ['1', '2']), step('x', ['1', '3'], { skipped: 2 })), [{ kind: 'set', array: 'vs', index: 1, from: '2', to: '3' }]);
  });

  it('muitos itens: os primeiros e reticências', () => {
    const many = Array.from({ length: 30 }, (_, i) => String(i));
    assert.deepEqual(say(step('vs = g[u]', ['1']), step('x', many)), ['vs agora é outra lista: [0, 1, 2, 3, 4, 5, 6, 7, …].']);
  });
});

describe('coleção de coleções que nasce', () => {
  const rows = (...lengths: number[]) => lengths.map((n, i) => ({ name: `v[${i}]`, values: Array(n).fill('0'), length: n }));
  const born = (kind: 'list' | 'heap' | 'queue' | undefined, ...lengths: number[]): string[] => {
    const h = new History();
    const at = (line: number, arrays: Snapshot['arrays']): Snapshot => ({ line, file: 'a.py', code: 'x', pointers: [], arrays });
    h.push(at(1, []));
    h.push(at(2, [{ name: 'v', values: lengths.map(() => '[…]'), length: lengths.length, kind, rows: rows(...lengths) }]));
    return makeFrame(h.current()!, DEFAULT_FRAME_OPTIONS).explanation;
  };
  it('só é matriz com colunas quando as linhas têm o mesmo tamanho', () => {
    assert.deepEqual(born('list', 2, 2), ['A matriz v foi criada com 2 linhas e 2 colunas.']);
    assert.deepEqual(born('list', 2, 1, 0), ['A lista v foi criada com 3 listas dentro, de tamanhos diferentes.']);
    assert.deepEqual(born(undefined, 2, 1), ['O array v foi criado com 2 arrays dentro, de tamanhos diferentes.']);
  });
  it('fila e fila de prioridade de tuplas continuam filas', () => {
    assert.deepEqual(born('heap', 2, 2), ['A fila de prioridade v foi criada com 2 itens.']);
    assert.deepEqual(born('queue', 2), ['A fila v foi criada com 1 item.']);
  });
});
