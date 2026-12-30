import * as assert from 'node:assert/strict';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Language } from '../src/model/messages';
import { snapshotOf, type FakeProgram, type Raw } from './debuggerFalso';
import { story as storyC, type Stop } from './gdbMemoria';

/*
 * O array e o dicionário que moram num campo (this.itens, self.contatos) são contados como os de uma variável: que posição
 * mudou, o que entrou, o que saiu. E o que muda fora do pedaço que o painel lê não pode virar "nada mudou".
 */

const raw = (name: string, value: string, type: string, kids?: Raw[]): Raw => ({ name, value, type, evaluateName: name, ...(kids ? { kids } : {}) });

const LANGUAGES = {
  java: { type: 'java', file: '/Pilha.java', scope: 'Local', frame: 'Pilha.roda()' },
  js: { type: 'pwa-node', file: '/pilha.js', scope: 'Local', frame: 'Pilha.roda' },
  python: { type: 'debugpy', file: '/pilha.py', scope: 'Locals', frame: 'roda' },
} as const;

/** Uma parada em cada linha, com o que o objeto guarda. */
async function story(language: keyof typeof LANGUAGES, source: string, stops: [line: number, self: Raw, others?: Raw[]][], words: Language = 'pt', evaluate?: FakeProgram['evaluate']): Promise<string[]> {
  const { type, file, scope, frame } = LANGUAGES[language];
  const history = new History();
  const said: string[] = [];
  for (const [line, self, others = []] of stops) {
    const at = history.current();
    history.push(await snapshotOf({ type, file, source, line, frame, scopes: { [scope]: [self, ...others] }, evaluate, previous: at?.snapshot, past: at?.past, reason: 'step', stepped: true }));
    said.push(makeFrame(history.current()!, { ...DEFAULT_FRAME_OPTIONS, language: words }).explanation.join(' '));
  }
  return said.slice(1);
}

const JAVA = `class Pilha {
    int[] itens = new int[10];
    int topo = 0;
    List<Integer> notas = new ArrayList<>();
    char[][] casas = new char[3][3];

    void roda() {
        this.itens[8] = 7;
        notas.add(5);
        notas.remove(0);
        casas[1][2] = 'X';
        itens = outro;
        itens = Arrays.copyOf(itens, 12);
    }
}
`;

const ints = (name: string, id: number, ...items: number[]): Raw => raw(name, `int[${items.length}]@${id}`, 'int[]', items.map((n, i) => raw(`${i}`, String(n), 'int')));
const lista = (name: string, id: number, ...items: number[]): Raw => ({ ...raw(name, `ArrayList@${id} size=${items.length}`, 'ArrayList', items.map((n, i) => raw(`${i}`, String(n), 'int'))), indexedVariables: items.length });
const casas = (...rows: string[]): Raw => raw('casas', 'char[3][]@30', 'char[][]', rows.map((r, i) => raw(`${i}`, `char[3]@${31 + i}`, 'char[]', [...r].map((c, j) => raw(`${j}`, c, 'char')))));
const pilha = (...fields: Raw[]): Raw => raw('this', 'Pilha@20', 'Pilha', fields);
const zeros = (n: number) => Array.from({ length: n }, () => 0);

describe('Array num campo: as mudanças contadas posição por posição', () => {
  it('Java: a posição depois das que cabem no desenho', async () => {
    const itens = [...zeros(10)];
    const depois = [...itens];
    depois[8] = 7;
    assert.deepEqual(await story('java', JAVA, [[8, pilha(ints('itens', 21, ...itens))], [9, pilha(ints('itens', 21, ...depois))]]), ['this.itens[8] mudou de 0 para 7.']);
  });

  it('Java: o que entra e o que sai de uma lista', async () => {
    assert.deepEqual(await story('java', JAVA, [[9, pilha(lista('notas', 22, 1, 2))], [10, pilha(lista('notas', 22, 1, 2, 5))], [11, pilha(lista('notas', 22, 2, 5))]]), [
      'this.notas ganhou 5 no fim, na posição 2.',
      '1 saiu de this.notas (posição 0). Os itens seguintes voltaram uma posição.',
    ]);
  });

  it('Java: uma casa da matriz', async () => {
    const said = await story('java', JAVA, [[11, pilha(casas('...', '...', '...'))], [12, pilha(casas('...', '..X', '...'))]]);
    assert.deepEqual(said, ["this.casas[1][2] mudou de '.' para 'X'."]);
  });

  it('o campo que recebe outro array, com e sem this', async () => {
    assert.deepEqual(await story('java', JAVA, [[12, pilha(ints('itens', 21, 1, 2))], [13, pilha(ints('itens', 25, 3, 4))]]), ['this.itens agora é outro array: [3, 4].']);
    const doze = [3, 4, ...zeros(10)];
    assert.deepEqual(await story('java', JAVA, [[13, pilha(ints('itens', 21, 3, 4))], [14, pilha(ints('itens', 26, ...doze))]]), ['this.itens agora tem 12 posições (antes tinha 2).']);
  });

  it('JavaScript e Python', async () => {
    const js = 'class Pilha {\n  roda() {\n    this.itens.push(3);\n    this.itens = [7, 8, 9];\n    return this.itens;\n  }\n}\n';
    const arr = (...items: number[]) => raw('this', 'Pilha {itens: Array(3)}', 'Pilha', [raw('itens', `(${items.length}) [${items.join(', ')}]`, 'Array', [...items.map((n, i) => raw(String(i), String(n), 'number')), raw('length', String(items.length), 'number')])]);
    assert.deepEqual(await story('js', js, [[3, arr(1, 2)], [4, arr(1, 2, 3)], [5, arr(7, 8, 9)]]), ['this.itens ganhou 3 no fim, na posição 2.', 'this.itens agora é outra lista: [7, 8, 9].']);
    const py = 'class Pilha:\n    def roda(self):\n        self.itens[1] = 9\n        self.itens = [4, 5]\n        return self.itens\n';
    const list = (...items: number[]) => raw('self', '<__main__.Pilha object at 0x7f0000000001>', 'Pilha', [raw('itens', `[${items.join(', ')}]`, 'list', [...items.map((n, i) => raw(String(i), String(n), 'int')), raw('len()', String(items.length), 'int')])]);
    assert.deepEqual(await story('python', py, [[3, list(1, 2)], [4, list(1, 9)], [5, list(4, 5)]]), ['self.itens[1] mudou de 2 para 9.', 'self.itens agora é outra lista: [4, 5].']);
  });

  it('o desenho do objeto continua curto, e a condição enxerga as posições que ele não mostra', async () => {
    const source = 'class Pilha {\n    int[] itens = new int[10];\n    void roda() {\n        if (this.itens[8] > this.itens.length) {\n            sobe();\n        }\n    }\n}\n';
    const s = await snapshotOf({ type: 'java', file: '/Pilha.java', source, line: 4, frame: 'Pilha.roda()', scopes: { Local: [pilha(ints('itens', 21, 0, 1, 2, 3, 4, 5, 6, 7, 80, 9))] }, evaluate: { 'this.itens[8] > this.itens.length': 'true' } });
    assert.equal(s.heap?.[0].fields[0].value, '[0, 1, 2, 3, 4, 5, 6, 7, …]');
    assert.deepEqual(s.condition?.parts.map((p) => p.values), ['80 > 10']);
  });
});

describe('Pilha e fila num campo', () => {
  it('Python: self.itens é pilha numa classe e fila na outra', async () => {
    const classe = (nome: string, pop: string) => `class ${nome}:\n    def __init__(self):\n        self.itens = []\n    def roda(self):\n        self.itens.append(7)\n        self.itens.${pop}\n        return 0\n`;
    const source = `${classe('Pilha', 'pop()')}${classe('Fila', 'pop(0)')}`;
    const objeto = (tipo: string, ...items: number[]) => raw('self', `<__main__.${tipo} object at 0x7f0000000001>`, tipo, [raw('itens', `[${items.join(', ')}]`, 'list', [...items.map((n, i) => raw(`${i}`, String(n), 'int')), raw('len()', String(items.length), 'int')])]);
    assert.deepEqual(await story('python', source, [[5, objeto('Pilha', 3)], [6, objeto('Pilha', 3, 7)], [7, objeto('Pilha', 3)]]), [
      '7 foi empilhado no topo de self.itens.',
      '7 saiu do topo de self.itens. Na pilha, sai sempre o último que entrou.',
    ]);
    assert.deepEqual(await story('python', source, [[12, objeto('Fila', 3)], [13, objeto('Fila', 3, 7)], [14, objeto('Fila', 7)]]), [
      '7 entrou no fim da fila self.itens.',
      '3 saiu da frente da fila self.itens. Na fila, sai sempre quem chegou primeiro.',
    ]);
  });

  it('Java: o ArrayDeque da classe, que o debugger mostra com o topo na frente', async () => {
    const source = 'class Caixa {\n    private Deque<Integer> pilha = new ArrayDeque<>();\n    void roda() {\n        pilha.push(7);\n        pilha.pop();\n    }\n}\n';
    const deque = (...items: number[]): Raw => ({ ...lista('pilha', 41, ...items), value: `ArrayDeque@41 size=${items.length}`, type: 'ArrayDeque' });
    const caixa = (...items: number[]) => raw('this', 'Caixa@20', 'Caixa', [deque(...items)]);
    assert.deepEqual(await story('java', source, [[4, caixa(3)], [5, caixa(7, 3)], [6, caixa(3)]]), [
      '7 foi empilhado no topo de this.pilha.',
      '7 saiu do topo de this.pilha. Na pilha, sai sempre o último que entrou.',
    ]);
  });
});

describe('As frases próprias de cada estrutura valem também no campo', () => {
  const colecao = (name: string, type: string, id: number, ...items: number[]): Raw => ({ ...lista(name, id, ...items), value: `${type}@${id} size=${items.length}`, type });
  const source = 'class Estoque {\n    Set<Integer> vistos = new HashSet<>();\n    PriorityQueue<Integer> fila = new PriorityQueue<>();\n    List<Integer> notas = new ArrayList<>();\n    void roda() {\n        vistos.add(4);\n        this.vistos.add(4);\n        fila.add(3);\n        fila.poll();\n        Collections.sort(notas);\n        notas.sort(null);\n        this.notas.reversed();\n        this.vistos = null;\n    }\n}\n';
  const estoque = (vistos: number[], fila: number[], notas: number[]) => raw('this', 'Estoque@20', 'Estoque', [colecao('vistos', 'HashSet', 31, ...vistos), colecao('fila', 'PriorityQueue', 32, ...fila), lista('notas', 33, ...notas)]);

  it('o conjunto que já tinha o item, a fila de prioridade e a lista que se arruma', async () => {
    const said = await story('java', source, [
      [6, estoque([4], [5, 7], [3, 1, 2])],
      [7, estoque([4], [5, 7], [3, 1, 2])],
      [8, estoque([4], [5, 7], [3, 1, 2])],
      [9, estoque([4], [3, 7, 5], [3, 1, 2])],
      [10, estoque([4], [5, 7], [3, 1, 2])],
      [11, estoque([4], [5, 7], [1, 2, 3])],
    ]);
    assert.deepEqual(said.slice(0, 4), [
      '4 já estava em this.vistos, então nada mudou: um conjunto não guarda repetidos.',
      '4 já estava em this.vistos, então nada mudou: um conjunto não guarda repetidos.',
      '3 entrou em this.fila. Quem sai primeiro agora é 3, na raiz.',
      '3 saiu de this.fila. A nova raiz é 5.',
    ]);
    assert.match(said[4], /Collections\.sort\(notas\) .*(?:mudou|mexeu|arrum|própri)/);
  });

  it('Python: heappush numa lista do objeto', async () => {
    const py = 'class Fila:\n    def roda(self):\n        heapq.heappush(self.itens, 3)\n        x()\n';
    const fila = (...items: number[]) => raw('self', '<__main__.Fila object at 0x7f0000000001>', 'Fila', [raw('itens', `[${items.join(', ')}]`, 'list', [...items.map((n, i) => raw(`${i}`, String(n), 'int')), raw('len()', String(items.length), 'int')])]);
    assert.deepEqual(await story('python', py, [[3, fila(5, 7)], [4, fila(3, 7, 5)]]), ['3 entrou em self.itens. Quem sai primeiro agora é 3, na raiz.']);
  });

  it('a casa vazia do char[][] aparece como se escreve no código', async () => {
    const grade = (c: string) => raw('casas', 'char[1][]@30', 'char[][]', [raw('0', 'char[1]@31', 'char[]', [raw('0', c, 'char')])]);
    assert.deepEqual(await story('java', JAVA, [[11, pilha(grade('\u0000'))], [12, pilha(grade('X'))]]), ["this.casas[0][0] mudou de '\\0' para 'X'."]);
  });
});

describe('Dicionário num campo', () => {
  const dict = (pairs: Record<string, number | string>) => raw('contatos', `{${Object.entries(pairs).map(([k, v]) => `'${k}': ${v}`).join(', ')}}`, 'dict', [...Object.entries(pairs).map(([k, v]) => raw(`'${k}'`, String(v), 'int')), raw('len()', String(Object.keys(pairs).length), 'int')]);
  const agenda = (...fields: Raw[]) => raw('self', '<__main__.Agenda object at 0x7f0000000001>', 'Agenda', fields);
  const PY = 'class Agenda:\n    def roda(self):\n        self.contatos["ana"] = 1\n        self.contatos["ana"] = 2\n        del self.contatos["ana"]\n        self.contatos = {"bia": 3}\n        return self.contatos\n';

  it('Python: a chave que entra, a que muda, a que sai, e o campo que recebe outro dicionário', async () => {
    assert.deepEqual(await story('python', PY, [[3, agenda(dict({}))], [4, agenda(dict({ ana: 1 }))], [5, agenda(dict({ ana: 2 }))], [6, agenda(dict({}))], [7, agenda(dict({ bia: 3 }))]]), [
      "A chave 'ana' entrou em self.contatos, com o valor 1.",
      "self.contatos['ana'] mudou de 1 para 2: a chave já existia, só o valor foi trocado.",
      "A chave 'ana' saiu de self.contatos.",
      "self.contatos agora é outro dicionário: {'bia': 3}.",
    ]);
  });

  it('Java: o HashMap da classe', async () => {
    const source = 'class Estoque {\n    Map<String, Integer> precos = new HashMap<>();\n    void roda() {\n        precos.put("sol", 5);\n        precos.remove("lua");\n    }\n}\n';
    const map = (id: number, pairs: Record<string, number>): Raw => ({
      ...raw('precos', `HashMap@${id} size=${Object.keys(pairs).length}`, 'HashMap', Object.entries(pairs).map(([k, v], i) => raw(`${i}`, `HashMap$Node@${60 + i} "${k}":${v}`, 'HashMap$Node', [raw('key', `"${k}"`, 'String'), raw('value', String(v), 'int')]))),
      indexedVariables: Object.keys(pairs).length,
    });
    const estoque = (pairs: Record<string, number>) => raw('this', 'Estoque@20', 'Estoque', [map(50, pairs)]);
    assert.deepEqual(await story('java', source, [[4, estoque({ lua: 3 })], [5, estoque({ lua: 3, sol: 5 })], [6, estoque({ sol: 5 })]]), [
      'A chave "sol" entrou em this.precos, com o valor 5.',
      'A chave "lua" saiu de this.precos.',
    ]);
  });

  it('o desenho mostra os primeiros pares', async () => {
    const at = (pairs: Record<string, number>) => snapshotOf({ type: 'debugpy', file: '/pilha.py', source: PY, line: 4, frame: 'roda', scopes: { Locals: [agenda(dict(pairs))] } });
    assert.equal((await at({})).heap?.[0].fields[0].value, '{}');
    assert.equal((await at({ ana: 1, bia: 2 })).heap?.[0].fields[0].value, "{'ana': 1, 'bia': 2}");
    assert.equal((await at({ a: 1, b: 2, c: 3, d: 4, e: 5 })).heap?.[0].fields[0].value, "{'a': 1, 'b': 2, 'c': 3, 'd': 4, …}");
  });
});

describe('O que muda fora do pedaço que o painel lê', () => {
  const vetor = (n: number): Raw => ints('v', 40, ...zeros(n));

  it('não é "nada mudou": a frase diz até onde ele mostra', async () => {
    const source = 'class Pilha {\n    void roda() {\n        v[150] = 6;\n        lista.set(70, 6);\n        this.itens[60] = 6;\n        x();\n        y();\n    }\n}\n';
    const stops: [number, Raw, Raw[]][] = [3, 4, 5, 6, 7].map((line) => [line, pilha(ints('itens', 21, ...zeros(80))), [vetor(200), lista('lista', 41, ...zeros(90))]]);
    const said = await story('java', source, stops);
    assert.deepEqual(said.slice(0, 3), [
      'Nada mudou no que o painel mostra: de v, só aparecem os 50 primeiros itens.',
      'Nada mudou no que o painel mostra: de lista, só aparecem os 50 primeiros itens.',
      'Nada mudou no que o painel mostra: de this.itens, só aparecem os 50 primeiros itens.',
    ]);
    // A linha não usa nenhum dos três.
    assert.doesNotMatch(said[3], /primeiros itens/);
    assert.equal((await story('java', source, stops.slice(0, 2), 'en'))[0], 'Nothing changed in what the panel shows: only the first 50 items of v appear.');
  });

  it('o que há dentro de cada item de um campo', async () => {
    // Uma lista de dicionários: de cada um, o painel só diz que ele existe.
    const source = 'class Turma:\n    def roda(self):\n        self.alunos[0]["nota"] = 9\n        x()\n';
    const aluno = (nota: number) => raw('0', `{'nota': ${nota}}`, 'dict', [raw("'nota'", String(nota), 'int'), raw('len()', '1', 'int')]);
    const turma = (nota: number) => raw('self', '<__main__.Turma object at 0x7f0000000001>', 'Turma', [raw('alunos', `[{'nota': ${nota}}]`, 'list', [aluno(nota), raw('len()', '1', 'int')])]);
    assert.deepEqual(await story('python', source, [[3, turma(5)], [4, turma(9)]]), ['Nada mudou no que o painel mostra: de self.alunos, só aparece uma parte.']);
  });

  it('dicionário grande e texto comprido', async () => {
    const source = 'def roda():\n    contagem["k70"] = 6\n    texto += "a"\n    x()\n    y()\n';
    const muitos = raw('contagem', "{'k0': 0}", 'dict', [...Array.from({ length: 60 }, (_, i) => raw(`'k${i}'`, String(i), 'int')), raw('len()', '80', 'int')]);
    const texto = raw('texto', `'${'a'.repeat(600)}'`, 'str');
    const said = await story('python', source, [2, 3, 4, 5].map((line) => [line, raw('n', '1', 'int'), [muitos, texto]]));
    assert.deepEqual(said, ['Nada mudou no que o painel mostra: de contagem, só aparecem os 50 primeiros itens.', 'Nada mudou no que o painel mostra: de texto, só aparece uma parte.', 'x(...) rodou inteira, e nenhuma variável do painel mudou.']);
  });

  it('uma linha comprida da matriz e a lista ligada com mais nós do que ele abre', async () => {
    const source = 'class A {\n    void roda() {\n        grade[1][90] = 6;\n        ultimo.prox = novo;\n    }\n    class No { int valor; No prox; }\n}\n';
    const grade: Raw = raw('grade', 'int[2][]@70', 'int[][]', [0, 1].map((i) => raw(`${i}`, `int[100]@${71 + i}`, 'int[]', zeros(100).map((n, j) => raw(`${j}`, String(n), 'int')))));
    const no = (i: number): Raw => raw(i === 0 ? 'lista' : 'prox', `No@${100 + i}`, 'No', [raw('valor', String(i), 'int'), i < 45 ? no(i + 1) : raw('prox', 'null', 'null')]);
    const said = await story('java', source, [3, 4, 5].map((line) => [line, grade, [no(0)]]));
    assert.deepEqual(said, ['Nada mudou no que o painel mostra: de cada linha de grade, só aparecem os 50 primeiros itens.', 'Nada mudou no que o painel mostra: ele só abre os 40 primeiros objetos.']);
  });

  it('nem no C', async () => {
    const c = 'int main(void) {\n  int v[200] = {0};\n  v[150] = 6;\n  v[3] = 0;\n  return 0;\n}\n';
    const at = (line: number): Stop => [[{ fn: 'main', line, vars: { v: ['int [200]', Object.fromEntries(zeros(200).map((n, i) => [`[${i}]`, ['int', String(n)]])), 0x5ff000] } }]];
    const said = await storyC(c, [at(3), at(4), at(5)]);
    assert.equal(said[0], 'Nada mudou no que o painel mostra: de v, só aparecem os 50 primeiros itens.');
    assert.equal(said[1], 'v[3] recebeu 0, o mesmo valor que já tinha.');
  });
});
