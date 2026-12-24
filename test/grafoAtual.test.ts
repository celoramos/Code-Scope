import * as assert from 'node:assert/strict';
import { graphNotes, graphViews, walkedBy } from '../src/model/graph';
import type { Snapshot } from '../src/model/snapshot';

/* O nó onde a busca está é o que o código usa para pegar as vizinhas, e não qualquer variável chamada v. */

const GRAPH = [
  { key: "'A'", value: "['B', 'C']", items: ["'B'", "'C'"] },
  { key: "'B'", value: "['A']", items: ["'A'"] },
  { key: "'C'", value: '[]', items: [] },
];
const snap = (scalars: Record<string, string>, walked?: string[]): Snapshot => ({
  line: 1,
  file: 'a.js',
  arrays: [],
  pointers: [],
  scalars: Object.entries(scalars).map(([name, value]) => ({ name, value })),
  maps: [{ name: 'g', entries: GRAPH, length: 3, ...(walked ? { walked } : {}) }],
});

describe('nó atual da busca em grafo', () => {
  it('lê do código quem percorre as vizinhas, em cada linguagem', () => {
    assert.deepEqual(walkedBy('for v in g[no]:', 'g'), ['no']);
    assert.deepEqual(walkedBy('for v in sorted(g.get(cidade, [])):', 'g'), ['cidade']);
    assert.deepEqual(walkedBy('for (const v of g.get(u)) { }', 'g'), ['u']);
    assert.deepEqual(walkedBy('g[x]?.forEach((v) => visita(v));', 'g'), ['x']);
    assert.deepEqual(walkedBy('for (String v : this.g.get(atual)) { }', 'g'), ['atual']);
    assert.deepEqual(walkedBy('for (auto v : g[s]) { }', 'g'), ['s']);
    assert.deepEqual(walkedBy('for _, v := range g[s] {', 'g'), ['s']);
    assert.deepEqual(walkedBy('vizinhos = g[atual]', 'g'), ['atual']);
    assert.deepEqual(walkedBy('fila.push(...g[u]);', 'g'), ['u']);
  });

  it('montar o grafo não é percorrer', () => {
    assert.deepEqual(walkedBy('g[a].append(b); g.get(b).add(a); g[a] = g[a] || []; print(g[a]); outrog[c]; for v in outrog[c]:', 'g'), []);
  });

  it('v que só passa pelas vizinhas não vira o nó atual', () => {
    assert.equal(graphViews(snap({ v: "'B'", u: "'A'" }, ['u']))[0].current, 'A');
    assert.equal(graphViews(snap({ v: "'B'" }, []))[0].current, undefined);
    assert.equal(graphViews(snap({ cidade: "'C'" }, ['cidade']))[0].current, 'C');
    assert.deepEqual(graphNotes(snap({ u: "'A'" }, ['u']), snap({ u: "'A'", v: "'B'" }, ['u']), 'pt'), []);
  });

  it('sem o código, valem os nomes de sempre', () => {
    assert.equal(graphViews(snap({ atual: "'B'" }))[0].current, 'B');
  });
});
