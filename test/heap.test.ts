import { History } from '../src/model/history';
import { makeFrame } from '../src/model/frame';
import * as assert from 'node:assert/strict';
import { explainHeap, heapDelta, heapView, type TreeNodeView } from '../src/model/heap';
import type { HeapObject, Snapshot } from '../src/model/snapshot';

const conta = (id: string, titular: string, saldo: string): HeapObject => ({
  id,
  type: 'Conta',
  fields: [
    { name: 'saldo', value: saldo },
    { name: 'titular', value: titular },
  ],
});
const no = (id: string, valor: string, links: Record<string, string | null>): HeapObject => ({
  id,
  type: 'No',
  fields: [{ name: 'valor', value: valor }, ...Object.entries(links).map(([name, ref]) => ({ name, value: ref ? 'No@' : 'null', ref }))],
});
const snap = (heap: HeapObject[], refs: [string, string | null][], arrays: Snapshot['arrays'] = []): Snapshot => ({
  file: 'A.java',
  line: 1,
  arrays,
  pointers: [],
  heap,
  refs: refs.map(([name, ref]) => ({ name, ref })),
});

describe('objetos e referências', () => {
  it('campo que nasce no construtor (JavaScript e Python) e campo apagado', () => {
    const obj = (fields: HeapObject['fields'], extra: Partial<HeapObject> = {}): Snapshot => snap([{ id: '@1', type: 'No', fields, ...extra }, no('@2', '7', {})], [['self', '@1']]);
    const said = (before: Snapshot, after: Snapshot, language: 'pt' | 'en' = 'pt') => explainHeap(before, after, language);
    assert.deepEqual(said(obj([]), obj([{ name: 'valor', value: '3' }])), ['O campo self.valor foi criado valendo 3.']);
    assert.deepEqual(said(obj([]), obj([{ name: 'prox', value: 'None', ref: null }])), ['O campo self.prox foi criado sem apontar para nada.']);
    assert.deepEqual(said(obj([]), obj([{ name: 'prox', value: 'No@', ref: '@2' }])), ['O campo self.prox foi criado e aponta para o nó 7.']);
    assert.deepEqual(said(obj([]), obj([{ name: 'valor', value: '3' }, { name: 'prox', value: 'null', ref: null }]), 'en'), ['The field self.valor was created with the value 3.', 'The field self.prox was created pointing to nothing.']);
    assert.deepEqual(said(obj([{ name: 'valor', value: '3' }]), obj([])), ['O campo self.valor foi apagado.']);
    // Parâmetro que ninguém passou: não é uma ligação que acaba ali.
    assert.deepEqual(said(obj([]), obj([{ name: 'k', value: 'undefined', ref: null }])), ['O campo self.k foi criado valendo undefined.']);
    // Chave de um dict com classe própria: self['z'], e não self.'z'.
    assert.deepEqual(said(obj([]), obj([{ name: "'z'", value: '2' }])), ["O campo self['z'] foi criado valendo 2."]);
    // Objeto além do limite de leitura: os campos já existiam, só não tinham sido lidos.
    assert.deepEqual(said(obj([], { truncated: true }), obj([{ name: 'valor', value: '3' }])), []);
    assert.deepEqual(said(obj([{ name: 'valor', value: '3' }]), obj([], { truncated: true })), []);
  });

  it('duas variáveis no mesmo objeto viram um cartão com os dois nomes', () => {
    const v = heapView(snap([conta('@12', '"Ana"', '100.0'), conta('@23', '"Bia"', '20.0')], [['minha', '@12'], ['outra', '@12'], ['nova', '@23']]));
    assert.deepEqual(
      v.objects.map((o) => [o.type, o.names]),
      [
        ['Conta', ['minha', 'outra']],
        ['Conta', ['nova']],
      ],
    );
  });

  it('explica objeto novo, apelido e campo que mudou', () => {
    const s1 = snap([conta('@12', '"Ana"', '100.0')], [['minha', '@12']]);
    const s2 = snap([conta('@12', '"Ana"', '100.0')], [['minha', '@12'], ['outra', '@12']]);
    const s3 = snap([conta('@12', '"Ana"', '150.0')], [['minha', '@12'], ['outra', '@12']]);
    assert.deepEqual(explainHeap(snap([], []), s1, 'pt'), ['Um objeto Conta novo foi criado, e minha aponta para ele.']);
    assert.match(explainHeap(s1, s2, 'pt')[0], /^outra aponta para o mesmo objeto que minha: não é uma cópia/);
    assert.deepEqual(explainHeap(s2, s3, 'pt'), ['minha.saldo mudou de 100.0 para 150.0.']);
    assert.deepEqual(heapDelta(s2, s3), { added: [], fields: { '@12': ['saldo'] } });
  });

  it('b = a com arrays: diz que não é cópia', () => {
    const arr = (name: string) => ({ name, values: ['1', '2'], length: 2, id: '@26' });
    const s1 = snap([], [], [arr('a')]);
    const s2 = snap([], [], [arr('a'), arr('b')]);
    assert.deepEqual(explainHeap(s1, s2, 'pt'), ['b não é uma cópia: a e b são o mesmo array. Mudar um muda o outro.']);
  });

  it('b = a é contado uma vez só, também onde o painel inventa um id para o array a cada parada', () => {
    const arr = (name: string, id?: string) => ({ name, values: ['1', '2'], length: 2, ...(id ? { id } : {}) });
    const stops = [
      snap([], [], [arr('a'), arr('c')]),
      snap([], [], [arr('a', '~1'), arr('b', '~1'), arr('c')]),
      snap([], [], [arr('a', '~2'), arr('b', '~2'), arr('c')]),
      // c = b
      snap([], [], [arr('a', '~3'), arr('b', '~3'), arr('c', '~3')]),
      // a = outro array
      snap([], [], [arr('a'), arr('b', '~4'), arr('c', '~4')]),
      // c = a
      snap([], [], [arr('a', '~5'), arr('b'), arr('c', '~5')]),
    ];
    assert.deepEqual(
      stops.slice(1).map((s, k) => explainHeap(stops[k], s, 'pt')),
      [
        ['b não é uma cópia: a e b são o mesmo array. Mudar um muda o outro.'],
        [],
        ['c não é uma cópia: a e c são o mesmo array. Mudar um muda o outro.'],
        [],
        ['c não é uma cópia: a e c são o mesmo array. Mudar um muda o outro.'],
      ],
    );
  });
});

describe('listas ligadas e árvores', () => {
  const lista = snap(
    [no('@1', '10', { proximo: '@2' }), no('@2', '20', { proximo: '@3' }), no('@3', '30', { proximo: null })],
    [['inicio', '@1'], ['atual', '@2']],
  );

  it('uma classe com um campo para ela mesma é lista ligada, do começo ao fim', () => {
    const v = heapView(lista);
    assert.equal(v.lists.length, 1);
    assert.equal(v.lists[0].link, 'proximo');
    assert.deepEqual(
      v.lists[0].nodes.map((n) => [n.value, n.names]),
      [
        ['10', ['inicio']],
        ['20', ['atual']],
        ['30', []],
      ],
    );
    assert.equal(v.objects.length, 0);
  });

  it('atual andando na lista é uma variável apontando para outro nó', () => {
    const antes = snap(lista.heap!, [['inicio', '@1'], ['atual', '@1']]);
    assert.deepEqual(explainHeap(antes, lista, 'pt'), ['atual agora aponta para o nó 20.']);
  });

  it('nó novo pendurado no fim', () => {
    const antes = snap([no('@1', '10', { proximo: null })], [['inicio', '@1']]);
    const depois = snap([no('@1', '10', { proximo: '@2' }), no('@2', '20', { proximo: null })], [['inicio', '@1']]);
    assert.deepEqual(explainHeap(antes, depois, 'en'), ['inicio.proximo now points to a new node (20).']);
  });

  it('dois campos para a mesma classe é árvore, com a esquerda antes da direita', () => {
    const arvore = snap(
      [
        no('@1', '50', { direita: '@3', esquerda: '@2' }),
        no('@2', '30', { direita: null, esquerda: null }),
        no('@3', '70', { direita: null, esquerda: null }),
      ],
      [['raiz', '@1']],
    );
    const v = heapView(arvore);
    assert.equal(v.trees.length, 1);
    assert.deepEqual(v.trees[0].links, ['esquerda', 'direita']);
    assert.deepEqual(
      v.trees[0].root.children.map((c) => c?.value),
      ['30', '70'],
    );
  });

  it('Python: raiz = None virando objeto não "sai de escopo"', () => {
    const h = new History();
    h.push({ ...snap([], []), scalars: [{ name: 'raiz', value: 'None' }] });
    h.push(snap([no('0x1', '50', { esquerda: null, direita: null })], [['raiz', '0x1']]));
    const frame = makeFrame(h.current()!);
    assert.deepEqual(frame.explanation, ['Um objeto No novo foi criado, e raiz aponta para ele.']);
  });

  it('variável que aponta para null aparece como tal', () => {
    assert.deepEqual(heapView(snap([], [['raiz', null]])).nulls, ['raiz']);
  });

  // Os chunks do malloc da glibc se ligam por fd, bk, fd_nextsize e bk_nextsize, em círculo: um grafo,
  // não uma árvore. O F11 numa linha com malloc entra lá no gdb do Linux, e cada caminho do grafo virava
  // um galho: o extension host travava e caía com o código 133.
  const grafo = (n: number) =>
    snap(
      Array.from({ length: n }, (_, i) =>
        no(`@${i}`, String(i), { fd: `@${(i + 1) % n}`, bk: `@${(i + n - 1) % n}`, fd_nextsize: `@${(i + 3) % n}`, bk_nextsize: `@${(i + n - 3) % n}` }),
      ),
      [['p', '@0']],
    );
  const tamanho = (t: TreeNodeView | null): number => (t ? 1 + t.children.reduce((s, c) => s + tamanho(c), 0) : 0);
  const abertos = (t: TreeNodeView | null): string[] => (t && t.children.some(Boolean) ? [t.id, ...t.children.flatMap(abertos)] : []);

  it('grafo que não é árvore: cada nó se abre uma vez só', () => {
    const v = heapView(grafo(8));
    const ids = v.trees.flatMap((t) => abertos(t.root));
    assert.equal(new Set(ids).size, ids.length, `nós abertos mais de uma vez: ${ids.join(' ')}`);
    assert.ok(v.trees.reduce((s, t) => s + tamanho(t.root), 0) <= 8 * 5);
    assert.equal(v.objects.length, 0);
  });

  it('grafo grande que não é árvore termina com tamanho proporcional aos nós', () => {
    const v = heapView(grafo(200));
    assert.ok(v.trees.reduce((s, t) => s + tamanho(t.root), 0) <= 200 * 5);
  });
});
