import * as assert from 'node:assert/strict';
import { catchAround, notYetRun } from '../src/model/csharpDeclarations';
import type { Before } from '../src/model/declared';
import { unreadNote } from '../src/model/explain';
import { DEFAULT_FRAME_OPTIONS, makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import { seen, snapshotOf, stepOf, type FakeProgram, type Raw } from './debuggerFalso';

/*
 * O vsdbg lista toda variável de um bloco desde a primeira linha dele, com o valor de quem ainda não recebeu nenhum
 * (0, null) ou, no laço, com o da volta anterior. Paradas, colunas, valores e tipos copiados do debugger real
 * (.NET 8).
 */

/** O » marca a coluna em que o vsdbg parou. Devolve o que ele já lista ali e o programa ainda não criou. */
function hidden(marked: string, before?: Before, values: Record<string, string> = {}): string[] {
  const rows = marked.split('\n');
  const line = rows.findIndex((r) => r.includes('»'));
  const source = marked.replace('»', '');
  const names = new Set(source.match(/[\p{L}_][\p{L}\p{N}_]*/gu));
  return [...notYetRun(source, line + 1, rows[line].indexOf('»') + 1, [...names].map((name) => ({ name, value: values[name] ?? '0' })), before)].sort();
}

/** O mesmo código, com a parada no começo de cada linha pedida. */
const stopsAt = (code: string, lines: number[], before?: Before, values?: Record<string, string>) =>
  lines.map((n) => hidden(code.split('\n').map((r, k) => (k === n - 1 ? r.replace(/\S/, '»$&') : r)).join('\n'), before, values));

describe('C#: variável que o debugger lista antes de ela existir', () => {
  it('a da linha parada e as de baixo, desde a chave que abre o bloco', () => {
    const code = 'static void Main()\n{\n    int a = 1;\n    int b = a + 1;\n    Console.WriteLine(b);\n}';
    assert.deepEqual(stopsAt(code, [2, 3, 4, 5, 6]), [['a', 'b'], ['a', 'b'], ['b'], [], []]);
  });

  it('bloco de dentro: as que vêm depois, no de fora, também não nasceram', () => {
    const code = 'while (x)\n{\n    if (a)\n    {\n        f();\n    }\n    int y = 1;\n    { int z = 1; }\n}\nint fim = 1;';
    assert.deepEqual(stopsAt(code, [5, 7, 8]), [['fim', 'y'], ['fim', 'y'], ['fim', 'z']]);
    assert.deepEqual(hidden('if (a) »{ int b = 1; f(b); }'), ['b']);
    assert.deepEqual(hidden('if (a) { int b = 1; »f(b); }'), []);
  });

  it('o cabeçalho do for: i só existe depois do começo', () => {
    const loop = (a: string, b: string, c: string, d: string) => `for (${a}int i = 0; ${b}i < 2; ${c}i++)\n${d}{\n    int temp = v[i];\n}`;
    assert.deepEqual([loop('»', '', '', ''), loop('', '»', '', ''), loop('', '', '»', ''), loop('', '', '', '»')].map((c) => hidden(c)), [['i'], [], [], ['temp']]);
  });

  it('foreach: no cabeçalho, a variável ainda é a da volta anterior', () => {
    assert.deepEqual(hidden('foreach (»var item in lista)\n    f(item);'), ['item']);
    assert.deepEqual(hidden('foreach (var item in lista)\n    »f(item);'), []);
    assert.deepEqual(hidden('foreach (»var (chave, valor) in dic) { f(chave); }'), ['chave', 'valor']);
    assert.deepEqual(hidden('foreach (»(string nome, int idade) in pares) { f(nome); }'), ['idade', 'nome']);
    assert.deepEqual(hidden('foreach (»KeyValuePair<string, int> par in dic) { f(par); }'), ['par']);
    assert.deepEqual(hidden('foreach (var par in dic) »{ f(par); }'), []);
  });

  it('out e is: existem depois do comando, e no while só dentro dele', () => {
    const lido = 'f();\nif (int.TryParse("12", out int lido))\n{\n    f(lido);\n}\nf();';
    assert.deepEqual(stopsAt(lido, [1, 2, 3, 6]), [['lido'], ['lido'], [], []]);
    const fila = 'while (fila.TryDequeue(out var atual))\n{\n    f(atual);\n}';
    assert.deepEqual(stopsAt(fila, [1, 2, 3]), [['atual'], [], []]);
    assert.deepEqual(stopsAt('if (coisa is not int numero) return;\nf(numero);', [1, 2]), [['numero'], []]);
    assert.deepEqual(hidden('if (x is Circulo c && c.Raio > 1) { f(c); } else »if (x is Quadrado q) { f(q); }'), ['q']);
    assert.deepEqual(hidden('if (x is Circulo c && c.Raio > 1) { f(c); } else if (x is Quadrado q) { »f(q); }'), []);
    assert.deepEqual(hidden('»if (x is Circulo and not null || y is null or int) f();'), []);
  });

  it('tupla aberta em variáveis cria as duas; trocar duas de lugar não cria nenhuma', () => {
    assert.deepEqual(stopsAt('var (num, (nome, _)) = Par(4);\nf(num);', [1, 2]), [['nome', 'num'], []]);
    assert.deepEqual(hidden('»(int a, List<int> b) = Par();'), ['a', 'b']);
    assert.deepEqual(hidden('»(v[i], v[menor]) = (v[menor], v[i]);'), []);
  });

  it('using e catch: a variável do cabeçalho nasce na chave', () => {
    assert.deepEqual(hidden('using (»var leitor = new StringReader("oi"))\n{\n    f(leitor);\n}'), ['leitor']);
    assert.deepEqual(hidden('using (var leitor = new StringReader("oi"))\n»{\n    f(leitor);\n}'), []);
    assert.deepEqual(stopsAt('using var leitor = new StringReader("oi");\nawait using var porta = Abre();\nf(leitor);', [1, 2, 3]), [['leitor', 'porta'], ['porta'], []]);
    const erro = 'try { f(); }\ncatch (FormatException e)\n{\n    string msg = e.Message;\n    f(msg);\n}';
    assert.deepEqual(stopsAt(erro, [2, 3, 4, 5]), [['e'], ['msg'], ['msg'], []]);
    assert.deepEqual(hidden('try { f(); }\ncatch (FormatException e) when »(e.HResult > 0) { f(e); }'), []);
  });

  it('switch: a variável de outro case não vale neste', () => {
    const code = 'switch (opcao)\n{\n    case 1:\n        int dobro = opcao * 2;\n        f(dobro);\n        goto case 2;\n    case 2:\n    case 3:\n        int triplo = opcao * 3;\n        f(triplo);\n        break;\n    default:\n        f(0);\n        break;\n}\nf(1);';
    assert.deepEqual(stopsAt(code, [1, 4, 5, 6, 9, 10, 13, 16]), [['dobro', 'triplo'], ['dobro', 'triplo'], ['triplo'], ['triplo'], ['dobro', 'triplo'], ['dobro'], ['dobro', 'triplo'], []]);
    const forma = 'switch (x)\n{\n    case Quadrado q:\n        f(q.Lado);\n        break;\n    case Circulo k when k.Raio > 2:\n        f(k.Raio);\n        break;\n}';
    assert.deepEqual(stopsAt(forma, [1, 4, 7]), [['k', 'q'], ['k'], ['q']]);
    assert.deepEqual(hidden(forma.replace('when ', 'when »')), ['q']);
    // Declarada em um case e usada em outro: o C# deixa.
    assert.deepEqual(stopsAt('switch (x)\n{\n    case 1:\n        int r = 1;\n        break;\n    case 2:\n        r = 5;\n        f(r);\n        break;\n}', [7, 8]), [['r'], []]);
  });

  it('várias na mesma linha e const', () => {
    assert.deepEqual(hidden('»int i = 0, j = 10;'), ['i', 'j']);
    assert.deepEqual(hidden('int i = 0, »j = 10;'), ['j']);
    assert.deepEqual(stopsAt('int a = 1;\nconst int MAX = 5;\nint b = 2;', [1, 3]), [['MAX', 'a', 'b'], ['b']]);
  });

  it('todo tipo de declaração', () => {
    const code = [
      'f();',
      'Dictionary<string, List<int>> mapa = new();',
      'int[,] grade = { { 1, 2 }, { 3, 4 } };',
      'int[][] dentada = { new[] { 1 }, new[] { 2 } };',
      '(int min, int max) faixa = (1, 3);',
      'System.Text.StringBuilder sb = new();',
      'global::System.Random sorteio = new();',
      'List<int>? talvez = null;',
      'int? nada = null;',
      'Caixa<int>.Item item = null;',
      'int* ponteiro = null;',
      'ref int primeira = ref v[0];',
      'dynamic qualquer = 1;',
      'var menor = a < b ? a : b;',
      'string @class = "x";',
      'Aluno ana = new Aluno("Ana") { Nota = 7 };',
    ].join('\n');
    assert.deepEqual(stopsAt(code, [1]), [['ana', 'class', 'dentada', 'faixa', 'grade', 'item', 'mapa', 'menor', 'nada', 'ponteiro', 'primeira', 'qualquer', 'sb', 'sorteio', 'talvez']]);
    assert.deepEqual(stopsAt(`${code}\nf();`, [17]), [[]]);
  });

  it('o que parece declaração e não é', () => {
    const code = 'f();\nreturn a;\nawait b;\nyield return c;\nthrow d;\ngoto e;\ng = 1;\nF<int>(h);\nif (k) l = 2; else m = 3;\np.q = r;\nG(s: t, u);\nv[0] = w;\nx++;\ny = z ? a : b;\ncheck: b = 2;\nnew Aluno(c);\nfrom d in e select d;';
    assert.deepEqual(stopsAt(code, [1]), [[]]);
  });

  it('para na função: parâmetro, campo e variável capturada ficam', () => {
    const local = 'static void Main()\n{\n    int total = 1;\n    Soma(2);\n    int depois = 3;\n    void Soma(int n)\n    {\n        int antes = total;\n        total += n;\n    }\n}';
    assert.deepEqual(stopsAt(local, [4, 7, 8, 9]), [['depois'], ['antes'], ['antes'], []]);
    assert.deepEqual(hidden('class A\n{\n    int x = 5;\n    void F()\n    {\n        »G();\n        int y = 1;\n    }\n    int z = 2;\n}'), ['y']);
    assert.deepEqual(hidden('public int Nota { get { »return nota; } set { nota = value; } }\nint nota = 1;'), []);
    assert.deepEqual(hidden('static int Dobro(int n) => »n * 2;\nstatic int n = 1;'), []);
    // O parâmetro out de uma função de dentro não é a variável de fora com o mesmo nome.
    assert.deepEqual(hidden('int x = 1;\n»f(x);\nstatic bool Tenta(string s, out int x)\n{\n    x = 1;\n    return true;\n}'), []);
  });

  it('lambda: as dela não são as de fora, nem na mesma linha', () => {
    assert.deepEqual(hidden('»var maiores = v.Where(x => x > n).ToList();'), ['maiores']);
    assert.deepEqual(hidden('var maiores = v.Where(x => »x > n).ToList();'), []);
    const action = (a: string, b: string, c: string) => `Action<int> mostra = q => ${a}{ ${b}int z = q + total; ${c}f(z); };\nint fim = 1;`;
    assert.deepEqual([action('»', '', ''), action('', '»', ''), action('', '', '»')].map((c) => hidden(c)), [['z'], ['z'], []]);
    assert.deepEqual(hidden('»v.ForEach(x =>\n{\n    int dentro = x;\n});\nint fim = 1;'), ['fim']);
  });

  it('chave e declaração em texto, comentário e diretiva não contam', () => {
    const code = [
      '{',
      '    string a = "}";',
      "    char c = '}';",
      '    string p = @"c:\\";',
      '    string q = $"{a}}} {(a == "}" ? 1 : 2)}";',
      '    string r = """',
      '        } "fim" { int s1 = 1;',
      '        """;',
      '    string s = $@"{p}\\";',
      '    // } int s2 = 1;',
      '    /* } int s3 = 1; */',
      "    #region let's }",
      '    f();',
      '    int z = 1;',
      '}',
      'int w = 1;',
    ].join('\n');
    assert.deepEqual(stopsAt(code, [13]), [['w', 'z']]);
  });

  it('sem a coluna, vale o começo da linha', () => {
    assert.deepEqual([...notYetRun('    int a = 1;', 1, undefined, [{ name: 'a', value: '0' }])], ['a']);
  });
});

describe('C#: variável declarada sem valor', () => {
  const ramo = 'string tipo;\nif (n > 5)\n    tipo = "alto";\nelse\n    tipo = "baixo";\nf(tipo);';
  const vindo = (line: number, names: string[] = ['n']): Before => ({ line, code: ramo.split('\n')[line - 1].trim(), names, stepped: true });

  it('nasce quando recebe o primeiro valor', () => {
    assert.deepEqual(stopsAt('int x;\nx = 5;\nf(x);', [2, 3]), [['x'], []]);
    assert.deepEqual(stopsAt('int x;\nif (int.TryParse(s, out x)) f(x);\nf(x);', [2, 3]), [['x'], []]);
    assert.deepEqual(hidden('int a, »b = 2;\na = 1;\nf(a);'), ['a', 'b']);
    assert.deepEqual(stopsAt('int a, b = 2;\na = 1;\nf(a);', [2, 3]), [['a'], []]);
  });

  it('no else, o valor da volta anterior ainda não é o desta', () => {
    assert.deepEqual(stopsAt(ramo, [2, 3]), [['tipo'], ['tipo']]);
    assert.deepEqual(stopsAt(ramo, [5], vindo(2), { tipo: '"alto"' }), [['tipo']]);
    assert.deepEqual(stopsAt(ramo, [6], vindo(5), { tipo: '"baixo"' }), [[]]);
    assert.deepEqual(stopsAt(ramo, [6], vindo(3), { tipo: '"alto"' }), [[]]);
    const chaves = 'int zero;\nif (n > 5) { zero = 1; »} else { zero = 0; }';
    assert.deepEqual(hidden(chaves), []);
    assert.deepEqual(hidden(chaves.replace('»', '').replace('else {', 'else »{'), { line: 2, code: 'if (n > 5)', names: ['n'], stepped: true }), ['zero']);
  });

  it('a que já aparecia nesta chamada continua, até no laço', () => {
    const laco = 'int x;\nwhile (c)\n{\n    if (a) break;\n    x = 5;\n}\nf(x);';
    assert.deepEqual(stopsAt(laco, [4], { line: 3, names: ['x'], stepped: true }), [[]]);
    assert.deepEqual(stopsAt(laco, [4], { line: 3, names: [], stepped: true }), [['x']]);
  });

  it('depois de um F5, vale o que ela guarda', () => {
    assert.deepEqual(stopsAt(ramo, [6], undefined, { tipo: '"alto"' }), [[]]);
    assert.deepEqual(stopsAt(ramo, [6], undefined, { tipo: 'null' }), [['tipo']]);
    assert.deepEqual(stopsAt(ramo, [6], { ...vindo(2), stepped: false }, { tipo: '"baixo"' }), [[]]);
  });

  it('a função de dentro que a preenche ainda não rodou', () => {
    assert.deepEqual(stopsAt('int x;\nvoid Zera() { x = 0; }\nf();\nZera();', [3]), [['x']]);
  });
});

describe('C#: em que catch o programa está', () => {
  const code = 'try\n{\n    f();\n}\ncatch (FormatException e)\n{\n    g(e);\n}\ncatch (IOException) when (h())\n{\n    g(1);\n}\ncatch\n{\n    g(2);\n}\nfinally\n{\n    g(3);\n}\ng(4);';
  it('o nome que guarda o erro, se o catch dá um', () => {
    assert.deepEqual([5, 6, 7].map((n) => catchAround(code, n)), [{ name: 'e' }, { name: 'e' }, { name: 'e' }]);
    assert.deepEqual([10, 11, 13, 15].map((n) => catchAround(code, n)), [{}, {}, {}, {}]);
  });
  it('fora dele não há erro tratado; no when, o programa ainda está perguntando', () => {
    assert.deepEqual([3, 19, 21].map((n) => catchAround(code, n)), [undefined, undefined, undefined]);
    assert.equal(catchAround(code, 9, code.split('\n')[8].indexOf('when') + 1), undefined);
  });
});

const SOURCE = `using System;
namespace Exemplos
{
    abstract class Animal { public string Nome = "Rex"; }
    class Cachorro : Animal { }
    interface ISom { }
    class Gato : ISom { }
    class Aluno { public string Nome; public override string ToString() => Nome; }
    record Livro(string Titulo);
    struct Ponto { public int X, Y; }
    enum Cor { Azul, Verde }
    [Flags] enum Acesso { Ler = 1, Gravar = 2 }
    class Dono { }
    class Program
    {
        static void Main()
        {
            f();
        }
    }
}
`;
const raw = (name: string, value: string, type: string, kids?: Raw[]): Raw => ({ name, value, type, evaluateName: name.replace(/ \[.*$/, ''), ...(kids ? { kids } : {}) });
const program = (locals: Raw[], extra: Partial<FakeProgram> = {}): FakeProgram => {
  const line = extra.line ?? 18;
  return { type: 'coreclr', file: '/Program.cs', source: SOURCE, line, frames: [{ name: `Exemplos.dll!Exemplos.Program.Main() Line ${line}`, line, column: 13 }], scopes: { Locals: locals }, ...extra };
};
const values = async (...locals: Raw[]) => seen(await snapshotOf(program(locals)));

describe('C#: o valor de cada variável', () => {
  const nome = raw('Nome [string]', '"Ana"', 'string');

  it('declarada com a classe mãe, a interface ou object: vale o objeto de verdade', async () => {
    assert.deepEqual(await values(raw('a [Animal]', '{Exemplos.Cachorro}', 'Exemplos.Animal {Exemplos.Cachorro}', [raw('Nome [string]', '"Rex"', 'string')])), { a: { Cachorro: { Nome: '"Rex"' } } });
    assert.deepEqual(await values(raw('caixa [object]', '{Ana}', 'object {Exemplos.Aluno}', [nome])), { caixa: { Aluno: { Nome: '"Ana"' } } });
    // Objeto sem campo nenhum: o vsdbg não dá o que abrir.
    assert.deepEqual(await values(raw('som [ISom]', '{Exemplos.Gato}', 'Exemplos.ISom {Exemplos.Gato}')), { som: { Gato: {} } });
  });

  it('classe com ToString, record e struct continuam objetos', async () => {
    assert.deepEqual(await values(raw('ana [Aluno]', '{Ana: 8,5}', 'Exemplos.Aluno', [nome])), { ana: { Aluno: { Nome: '"Ana"' } } });
    assert.deepEqual(await values(raw('livro [Livro]', '{Livro { Titulo = Dom Casmurro }}', 'Exemplos.Livro', [raw('Titulo [string]', '"Dom Casmurro"', 'string')])), { livro: { Livro: { Titulo: '"Dom Casmurro"' } } });
    const xy = [raw('X [int]', '1', 'int'), raw('Y [int]', '2', 'int')];
    assert.deepEqual(await values(raw('p [Ponto]', '{(1, 2)}', 'Exemplos.Ponto', xy), raw('talvez [Ponto?]', '{(1, 2)}', 'Exemplos.Ponto?', xy)), { p: { Ponto: { X: '1', Y: '2' } }, talvez: { Ponto: { X: '1', Y: '2' } } });
  });

  it('enum, como no código', async () => {
    assert.deepEqual(
      await values(raw('cor [Cor]', 'Verde', 'Exemplos.Cor'), raw('acesso [Acesso]', 'Ler | Gravar', 'Exemplos.Acesso'), raw('dia [DayOfWeek]', 'Monday', 'System.DayOfWeek'), raw('pintura [Cor?]', 'Azul', 'Exemplos.Cor?'), raw('nenhum [Acesso]', '0', 'Exemplos.Acesso')),
      { cor: 'Cor.Verde', acesso: 'Acesso.Ler | Acesso.Gravar', dia: 'DayOfWeek.Monday', pintura: 'Cor.Azul', nenhum: '0' },
    );
  });

  it('int?, char?, bool? e double?: o valor ou null, sem seta', async () => {
    assert.deepEqual(await values(raw('idade [int?]', '4', 'int?'), raw('letra [char?]', "97 'a'", 'char?'), raw('ok [bool?]', 'true', 'bool?'), raw('media [double?]', '7.5', 'double?')), { idade: 4, letra: "'a'", ok: 'true', media: '7.5' });
    const s = await snapshotOf(program([raw('nada [int?]', 'null', 'int?'), raw('ninguem [Aluno]', 'null', 'Exemplos.Aluno')]));
    assert.deepEqual([s.scalars, s.refs], [[{ name: 'nada', value: 'null' }], [{ name: 'ninguem', ref: null }]]);
  });

  it('object e dynamic guardam o que está dentro', async () => {
    const itens = ['1', '2', '3'].map((v, i) => raw(`[${i}] [int]`, v, 'int'));
    assert.deepEqual(await values(raw('x [object]', '5', 'object {int}'), raw('t [object]', '"abc"', 'object {string}'), raw('v [object]', '{int[3]}', 'object {int[]}', itens)), { x: 5, t: '"abc"', v: ['1', '2', '3'] });
  });

  it('coleção declarada pela interface', async () => {
    const S = 'System.Collections.Generic';
    const itens = [raw('[0] [int]', '1', 'int')];
    assert.deepEqual(await values(raw('l [IList]', 'Count = 1', `${S}.IList<int> {${S}.List<int>}`, itens), raw('s [IEnumerable]', '{int[1]}', `${S}.IEnumerable<int> {int[]}`, itens)), { l: ['1'], s: ['1'] });
    assert.deepEqual(await values(raw('d [IDictionary]', 'Count = 1', `${S}.IDictionary<string, int> {${S}.Dictionary<string, int>}`, [raw('[0]', '{[sol, 1]}', `${S}.KeyValuePair<string, int>`, [])])), { d: { sol: '1' } });
  });

  it('tupla, tipo anônimo, par do dicionário, data e texto montado: o texto que o C# escreve', async () => {
    assert.deepEqual(
      await values(
        raw('par [(int, string)]', '(1, "um")', '(int, string)', []),
        raw('tupla [Tuple]', '{(1, b)}', 'System.Tuple<int, string>', []),
        raw('anonimo', '{ Nome = "a", Idade = 3 }', '<Anonymous Type>', []),
        raw('item [KeyValuePair]', '{[sol, 1]}', 'System.Collections.Generic.KeyValuePair<string, int>', []),
        raw('grupo [KeyValuePair]', '{[sol, System.Collections.Generic.List`1[System.Int32]]}', 'System.Collections.Generic.KeyValuePair<string, System.Collections.Generic.List<int>>', []),
        raw('dia [DateTime]', '{02/01/2026 00:00:00}', 'System.DateTime', []),
        raw('tempo [TimeSpan]', '{00:05:00}', 'System.TimeSpan', []),
        raw('sb [StringBuilder]', '{oi}', 'System.Text.StringBuilder', []),
        raw('grande [BigInteger]', '1267650600228229401496703205376', 'System.Numerics.BigInteger', []),
      ),
      { par: '(1, "um")', tupla: '(1, b)', anonimo: '{ Nome = "a", Idade = 3 }', item: '[sol, 1]', grupo: '[sol, List]', dia: '02/01/2026 00:00:00', tempo: '00:05:00', sb: '"oi"', grande: '1267650600228229401496703205376' },
    );
  });

  it('o que o painel não sabe desenhar entra no aviso, em vez de sumir', async () => {
    const S = 'System.Collections.Generic';
    const s = await snapshotOf(program([raw('sorteio', '{System.Random}', 'System.Random', []), raw('dobro', '{System.Func<int, int>}', 'System.Func<int, int>', []), raw('pares [IEnumerable]', '{System.Linq.Enumerable.WhereArrayIterator<int>}', `${S}.IEnumerable<int> {System.Linq.Enumerable.WhereArrayIterator<int>}`, [])]));
    assert.deepEqual([seen(s), s.unread?.map((u) => u.name)], [{}, ['sorteio', 'dobro', 'pares']]);
  });

  it('record struct, e a classe de dentro de outra que tem <T>', async () => {
    const source = 'record struct Par(int A, int B);\nrecord class Livro(string Titulo);\nclass Lista<T>\n{\n    class No { public T Valor; }\n}\n';
    const s = await snapshotOf(program([raw('par [Par]', '{Par { A = 1, B = 2 }}', 'Exemplos.Par', [raw('A [int]', '1', 'int')]), raw('livro [Livro]', '{Livro { Titulo = x }}', 'Exemplos.Livro', []), raw('inicio [No]', '{Exemplos.Lista<int>.No}', 'Exemplos.Lista<int>.No', [raw('Valor [int]', '7', 'int')])], { source, line: 3 }));
    assert.deepEqual(seen(s), { par: { Par: { A: '1' } }, livro: { Livro: {} }, inicio: { No: { Valor: '7' } } });
  });

  it('dicionário de objetos: o nome da classe, sem o caminho; um texto com pontos fica como é', async () => {
    const S = 'System.Collections.Generic';
    const dic = (name: string, type: string, pair: string) => raw(`${name} [Dictionary]`, 'Count = 1', `${S}.Dictionary<string, ${type}>`, [raw('[0]', pair, `${S}.KeyValuePair<string, ${type}>`, [])]);
    assert.deepEqual(await values(dic('alunos', 'Exemplos.Aluno', '{[ana, Exemplos.Aluno]}'), dic('bichos', 'Exemplos.Animal', '{[rex, Exemplos.Cachorro]}'), dic('sites', 'string', '{[meu, www.site.com]}'), dic('notas', 'Exemplos.Aluno', '{[ana, Ana: 8.5]}')), {
      alunos: { ana: 'Aluno' },
      bichos: { rex: 'Cachorro' },
      sites: { meu: 'www.site.com' },
      notas: { ana: 'Ana: 8.5' },
    });
  });

  it('array sem posição nenhuma é um array, e o args vazio do Main nem aparece', async () => {
    const s = await snapshotOf(program([raw('args [string[]]', '{string[0]}', 'string[]'), raw('vazio [int[]]', '{int[0]}', 'int[]'), raw('grade [int[,]]', '{int[0, 3]}', 'int[,]')]));
    assert.deepEqual([s.arrays.map((a) => [a.name, a.length]), s.unread], [[['vazio', 0], ['grade', 0]], undefined]);
    // Rodado com argumentos, eles são do programa.
    assert.deepEqual(await values(raw('args [string[]]', '{string[1]}', 'string[]', [raw('[0]', '"oi"', 'string')])), { args: ['"oi"'] });
    // Com três índices, o painel não desenha, e avisa.
    assert.deepEqual((await snapshotOf(program([raw('cubo [int[,,]]', '{int[2, 2, 2]}', 'int[,,]', [])]))).unread?.map((u) => u.name), ['cubo']);
  });

  it('campos: o objeto da interface, o enum, a data e o int? aparecem no desenho', async () => {
    const campos = [
      raw('Bicho [ISom]', '{Exemplos.Gato}', 'Exemplos.ISom {Exemplos.Gato}'),
      raw('Cor [Cor]', 'Verde', 'Exemplos.Cor'),
      raw('Dia [DateTime]', '{02/01/2026 00:00:00}', 'System.DateTime', []),
      raw('Idade [int?]', '30', 'int?'),
      raw('Nenhum [ISom]', 'null', 'Exemplos.ISom'),
    ];
    assert.deepEqual(await values(raw('dono', '{Exemplos.Dono}', 'Exemplos.Dono', campos)), { dono: { Dono: { Bicho: 'Gato', Cor: 'Cor.Verde', Dia: '02/01/2026 00:00:00', Idade: '30', Nenhum: 'null' } } });
  });

  it('itens de array e de lista: cada um pelo que é', async () => {
    const S = 'System.Collections.Generic';
    const s = await snapshotOf(program([raw('bichos [Animal[]]', '{Exemplos.Animal[2]}', 'Exemplos.Animal[]', [raw('[0]', '{Exemplos.Cachorro}', 'Exemplos.Animal {Exemplos.Cachorro}', []), raw('[1]', 'null', 'Exemplos.Animal')]), raw('cores [List]', 'Count = 1', `${S}.List<Exemplos.Cor>`, [raw('[0]', 'Verde', 'Exemplos.Cor')]), raw('dias [List]', 'Count = 1', `${S}.List<System.DateTime>`, [raw('[0]', '{02/01/2026 00:00:00}', 'System.DateTime', [])])]));
    assert.deepEqual(s.arrays.map((a) => [a.name, a.refs?.map((r) => s.heap?.find((o) => o.id === r)?.type ?? null) ?? a.values]), [
      ['bichos', ['Cachorro', null]],
      ['cores', ['Cor.Verde']],
      ['dias', ['02/01/2026 00:00:00']],
    ]);
  });

  it('Exception fora do catch é um valor; sem valor, é null', async () => {
    assert.deepEqual(await values(raw('erro [Exception]', '{System.InvalidOperationException: ruim}', 'System.Exception {System.InvalidOperationException}', [])), { erro: 'InvalidOperationException: ruim' });
    // O vsdbg diz que o null de uma classe do .NET também abre.
    const s = await stepOf(program([raw('erro [Exception]', 'null', 'System.Exception', [])]));
    assert.deepEqual([s.snapshot.scalars, s.snapshot.refs, s.asked.filter((a) => a.startsWith('evaluate'))], [[], [{ name: 'erro', ref: null }], []]);
  });
});

describe('C#: o que o debugger lista e não é variável do programa', () => {
  const devolveu = (name: string, value: string, type: string, k: number, kids?: Raw[]): Raw => ({ ...raw(name, value, type, kids), evaluateName: `$ReturnValue${k}` });

  it('a mesma função chamada duas vezes na linha: vale o que a última devolveu, e nenhuma variável fica escondida', async () => {
    const s = await snapshotOf(program([devolveu('Exemplos.Program.Fib returned [int]', '3', 'int', 1), devolveu('Exemplos.Program.Fib returned [int]', '2', 'int', 2), raw('r [int]', '5', 'int')], { previous: { line: 17, file: '/Program.cs', code: 'int r = Fib(4) + Fib(3);', arrays: [], pointers: [] } }));
    assert.deepEqual([s.returned, s.shadowed, seen(s)], [{ function: 'Fib', value: '2' }, undefined, { r: 5 }]);
  });

  it('ler uma propriedade e comparar textos não é chamar uma função', async () => {
    const s = await snapshotOf(program([devolveu('Exemplos.Program.Nome returned [string]', '"par"', 'string', 1), devolveu('string.operator == returned [bool]', 'true', 'bool', 2), devolveu('Exemplos.Aluno.Media.get returned [double]', '7', 'double', 3)], { previous: { line: 17, file: '/Program.cs', code: 'if (Nome(2) == "par")', arrays: [], pointers: [] } }));
    assert.deepEqual([s.returned, seen(s)], [{ function: 'Nome', value: '"par"' }, {}]);
  });

  it('o array, o enum e o objeto devolvidos, sem o texto do debugger', async () => {
    const back = async (code: string, v: Raw) => (await snapshotOf(program([v], { previous: { line: 17, file: '/Program.cs', code, arrays: [], pointers: [] } }))).returned?.value;
    assert.equal(await back('var l = s.ToCharArray();', devolveu('string.ToCharArray returned [char[]]', '{char[2]}', 'char[]', 1, [raw('[0] [char]', "97 'a'", 'char'), raw('[1] [char]', "98 'b'", 'char')])), "['a', 'b']");
    assert.equal(await back('var c = Qual();', devolveu('Exemplos.Program.Qual returned [Cor]', 'Verde', 'Exemplos.Cor', 1)), 'Cor.Verde');
    assert.equal(await back('var a = Cria();', devolveu('Exemplos.Program.Cria returned [Animal]', '{Exemplos.Cachorro}', 'Exemplos.Animal {Exemplos.Cachorro}', 1, [raw('Nome [string]', '"Rex"', 'string')])), 'Cachorro {Nome: "Rex"}');
  });

  it('classe e método com <T>: o nome do código, sem o tipo de cada chamada, e nada de "Variáveis de tipo"', async () => {
    const source = 'class Pilha<T>\n{\n    T[] itens = new T[4];\n    void Empilha(T x)\n    {\n        itens[0] = x;\n    }\n    static T Maior<T>(T a, T b)\n    {\n        return a;\n    }\n}\n';
    const tipos: Raw = { name: 'Variáveis de tipo', value: '', kids: [{ name: 'T', value: 'int', type: 'int' }] };
    const at = (line: number, frame: string, ...locals: Raw[]) => snapshotOf(program([...locals, tipos], { source, line, frames: [{ name: `Exemplos.dll!Exemplos.${frame} Line ${line}`, line, column: 9 }] }));
    const empilha = await at(6, 'Pilha<System.DateTime>.Empilha(System.DateTime x)', raw('x [DateTime]', '{02/01/2026 00:00:00}', 'System.DateTime', []));
    assert.deepEqual([seen(empilha), empilha.unread], [{ x: '02/01/2026 00:00:00' }, undefined]);
    assert.deepEqual(empilha.calls?.map((c) => [c.name, c.owner, c.fn]), [['Empilha', 'Pilha', 'Empilha@Program.cs:4']]);
    const maior = await at(10, 'Program.Maior<System.Collections.Generic.List<int>>(System.Collections.Generic.List<int> a, System.Collections.Generic.List<int> b)');
    assert.deepEqual(maior.calls?.map((c) => [c.name, c.owner, c.fn]), [['Maior', 'Program', 'Maior@Program.cs:8']]);
    const back = await snapshotOf(program([devolveu('Exemplos.Program.Maior<T> returned [int]', '3', 'int', 1)], { previous: { line: 17, file: '/Program.cs', code: 'int m = Maior(2, 3);', arrays: [], pointers: [] } }));
    assert.deepEqual(back.returned, { function: 'Maior', value: '3' });
  });

  it('gerador guardado numa variável: o tipo que o código declara, e não a classe que o compilador cria', async () => {
    const S = 'System.Collections.Generic';
    const s = await snapshotOf(program([raw('seq [IEnumerable]', '{Exemplos.Program.<Pares>d__0}', `${S}.IEnumerable<int> {Exemplos.Program.<Pares>d__0}`, [raw('i [int]', '0', 'int')]), raw('passo [IEnumerator]', '{Exemplos.Program.<Pares>d__0}', `${S}.IEnumerator<int> {Exemplos.Program.<Pares>d__0}`, [])], { source: SOURCE.replace('class Dono { }', 'class Dono { }\n'), line: 19 }));
    assert.deepEqual([seen(s), s.unread], [{}, [{ name: 'seq', type: `${S}.IEnumerable<int> {Exemplos.Program.<Pares>d__0}` }, { name: 'passo', type: `${S}.IEnumerator<int> {Exemplos.Program.<Pares>d__0}` }]]);
    assert.match(unreadNote(undefined, s, 'pt') ?? '', /desenhar seq \(IEnumerable\) e passo \(IEnumerator\)\./);
  });

  it('a função de dentro devolve com o nome do código', async () => {
    const s = await snapshotOf(program([devolveu('Exemplos.Program.Main.__Soma|0_0 returned [int]', '3', 'int', 1)], { previous: { line: 17, file: '/Program.cs', code: 'int t = Soma(1, 2);', arrays: [], pointers: [] } }));
    assert.deepEqual(s.returned, { function: 'Soma', value: '3' });
  });
});

/** Uma parada: a linha, a coluna, o que o vsdbg lista e o que ele responde ali. */
type Stop = [line: number, column: number, locals: Raw[], evaluate?: FakeProgram['evaluate']];

async function walk(source: string, stops: Stop[], language: 'pt' | 'en' = 'pt', evaluate?: FakeProgram['evaluate']): Promise<Frame[]> {
  const history = new History();
  const past: Snapshot[] = [];
  const frames: Frame[] = [];
  for (const [line, column, locals, answers] of stops) {
    const { snapshot } = await stepOf({ ...program(locals, { source, line, frames: [{ name: `Exemplos.dll!Exemplos.Program.Main() Line ${line}`, line, column }], evaluate: answers ?? evaluate }), past, reason: 'step', stepped: true });
    history.push(snapshot);
    past.push(snapshot);
    frames.push(makeFrame(history.current()!, { ...DEFAULT_FRAME_OPTIONS, language }));
  }
  return frames;
}
const story = async (source: string, stops: Stop[], evaluate?: FakeProgram['evaluate']) => (await walk(source, stops, 'pt', evaluate)).map((f) => f.explanation.join(' '));
const int = (name: string, value: number) => raw(`${name} [int]`, String(value), 'int');
const erro = (name: string, type: string, message: string) => raw(name, `{System.${type}: ${message}\n   at Program.Main()}`, name === '$exception' ? `System.${type}` : `System.Exception {System.${type}}`, []);

describe('C#: a história do passo', () => {
  it('no laço, a variável do bloco nasce de novo a cada volta', async () => {
    const code = 'class Program\n{\n    static void Main()\n    {\n        int soma = 0;\n        for (int j = 0; j < 2; j++)\n        {\n            int temp = 5 - j;\n            soma += temp;\n        }\n    }\n}\n';
    const said = await story(code, [
      [4, 5, [int('soma', 0)]],
      [5, 9, [int('soma', 0)]],
      [6, 14, [int('soma', 0), int('j', 0)]],
      [6, 25, [int('soma', 0), int('j', 0)]],
      [7, 9, [int('soma', 0), int('j', 0), int('temp', 0)]],
      [8, 13, [int('soma', 0), int('j', 0), int('temp', 0)]],
      [9, 13, [int('soma', 0), int('j', 0), int('temp', 5)]],
      [10, 9, [int('soma', 5), int('j', 0), int('temp', 5)]],
      [6, 32, [int('soma', 5), int('j', 0)]],
      [6, 25, [int('soma', 5), int('j', 1)]],
      [7, 9, [int('soma', 5), int('j', 1), int('temp', 5)]],
      [8, 13, [int('soma', 5), int('j', 1), int('temp', 5)]],
      [9, 13, [int('soma', 5), int('j', 1), int('temp', 4)]],
    ], { '(0)': '0', '(0) < 2': 'true', '(j + 1)': '1', '(j + 1) < 2': 'true' });
    assert.deepEqual(said, [
      'O programa parou antes da linha 4, que ainda não rodou. Nenhuma variável foi criada até aqui.',
      'Nada mudou neste passo.',
      'soma foi criada valendo 0. O laço começa com j valendo 0; depois a condição é testada. A condição da linha 6 vai dar verdadeiro: o laço roda.',
      'j foi criada valendo 0. A condição da linha 6 vai dar verdadeiro: o laço roda.',
      'A condição do laço na linha 6 é verdadeira: o programa entra no corpo do laço.',
      'Nada mudou neste passo.',
      'temp foi criada valendo 5.',
      'soma mudou de 0 para 5.',
      'temp saiu de escopo. Fim de uma volta do laço: o programa voltou para a linha 6. Primeiro roda o j++, que deixa j valendo 1; só depois a condição é testada. A condição da linha 6 vai dar verdadeiro: o laço roda mais uma vez.',
      'j avançou de 0 para 1. A condição da linha 6 vai dar verdadeiro: o laço roda mais uma vez.',
      'A condição do laço na linha 6 é verdadeira: o programa entra no corpo do laço.',
      'Nada mudou neste passo.',
      'temp foi criada valendo 4.',
    ]);
  });

  it('quem espera embaixo na pilha também só tem as que já nasceram', async () => {
    const code = 'class Program\n{\n    static void Main()\n    {\n        int a = 2;\n        int r = Dobro(a);\n        int fim = r;\n    }\n    static int Dobro(int n)\n    {\n        return n * 2;\n    }\n}\n';
    const s = await snapshotOf(program([int('n', 2)], {
      source: code,
      line: 11,
      frames: [{ name: 'Exemplos.dll!Exemplos.Program.Dobro(int n) Line 11', line: 11, column: 9 }, { name: 'Exemplos.dll!Exemplos.Program.Main() Line 6', line: 6, column: 9 }],
      below: [{ Locals: [int('a', 2), int('r', 0), int('fim', 0)] }],
    }));
    assert.deepEqual(s.calls?.map((c) => [c.name, c.vars]), [['Main', [{ name: 'a', value: '2' }]], ['Dobro', [{ name: 'n', value: '2' }]]]);
  });

  const TRATA = 'class Program\n{\n    static void Main()\n    {\n        try\n        {\n            int numero = int.Parse("abc");\n        }\n        catch (FormatException e)\n        {\n            Console.WriteLine(e.Message);\n        }\n    }\n}\n';
  const ruim = "The input string 'abc' was not in a correct format.";
  const nulo = raw('e [FormatException]', 'null', 'System.FormatException', []);

  it('o erro é contado uma vez, na linha do catch, com a linha que falhou', async () => {
    const frames = await walk(TRATA, [
      [7, 13, [int('numero', 0)]],
      [9, 9, [erro('$exception', 'FormatException', ruim), nulo]],
      [10, 9, [erro('$exception', 'FormatException', ruim), erro('e', 'FormatException', ruim)]],
      [11, 13, [erro('$exception', 'FormatException', ruim), erro('e', 'FormatException', ruim)]],
      [13, 5, []],
    ]);
    assert.equal(frames[1].error?.title, 'Erro tratado: FormatException');
    assert.equal(frames[1].error?.message, ruim);
    assert.equal(frames[1].error?.sentences[0], 'A linha 7 deu erro, e o programa pulou direto para o catch: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.');
    assert.deepEqual(frames.map((f) => f.error !== undefined), [false, true, false, false, false]);
    assert.ok(!frames.some((f) => /exception|saiu de escopo/.test(f.explanation.join(' '))), frames.map((f) => f.explanation.join(' ')).join('\n'));
  });

  it('catch sem nome também conta o pulo, nos dois idiomas', async () => {
    const code = TRATA.replace('catch (FormatException e)', 'catch').replace('e.Message', '"ruim"');
    const stops: Stop[] = [[7, 13, [int('numero', 0)]], [9, 9, [erro('$exception', 'FormatException', ruim)]], [10, 9, [erro('$exception', 'FormatException', ruim)]]];
    const pt = await walk(code, stops);
    assert.deepEqual(pt.map((f) => f.error?.sentences[0]), [undefined, 'A linha 7 deu erro, e o programa pulou direto para o catch: o resto do try não rodou. O programa continua.', undefined]);
    const en = await walk(code, stops, 'en');
    assert.equal(en[1].error?.sentences[0], 'Line 7 raised an error, and the program jumped straight to the catch: the rest of the try did not run. The program goes on.');
  });

  it('catch (Exception e): o tipo do erro que aconteceu', async () => {
    const code = TRATA.replace('FormatException e', 'Exception e');
    const frames = await walk(code, [
      [7, 13, [int('numero', 0)]],
      [9, 9, [erro('$exception', 'FormatException', ruim), raw('e [Exception]', 'null', 'System.Exception', [])]],
      [10, 9, [erro('$exception', 'FormatException', ruim), erro('e', 'FormatException', ruim)]],
    ]);
    assert.deepEqual(frames.map((f) => f.error?.title), [undefined, 'Erro tratado: FormatException', undefined]);
  });

  it('depois do when e do finally de dentro, a linha que falhou é a do try', async () => {
    const code = TRATA.replace('Exception e)', 'Exception e) when (e.HResult > 0)');
    const error = erro('$exception', 'FormatException', ruim);
    const e = erro('e', 'FormatException', ruim);
    const when = await walk(code, [[7, 13, [int('numero', 0)]], [9, 35, [error, e]], [10, 9, [error, e]]]);
    assert.match(when[2].error?.sentences[0] ?? '', /^A linha 7 deu erro, e o programa pulou direto para o catch/);
    const dentro = 'class Program\n{\n    static void Main()\n    {\n        try\n        {\n            try\n            {\n                f();\n            }\n            finally\n            {\n                g();\n            }\n        }\n        catch (Exception e)\n        {\n            h();\n        }\n    }\n}\n';
    const nested = await walk(dentro, [[9, 17, []], [12, 13, [error]], [13, 17, [error]], [14, 13, [error]], [16, 9, [error, raw('e [Exception]', 'null', 'System.Exception', [])]]]);
    assert.deepEqual(nested.map((f) => f.error?.sentences[0].slice(0, 20)), [undefined, undefined, undefined, undefined, 'A linha 9 deu erro, ']);
  });

  it('dois catch, um dentro do outro: o e de fora vira um valor enquanto o de dentro roda', async () => {
    const code = 'class Program\n{\n    static void Main()\n    {\n        try { f(); }\n        catch (Exception fora)\n        {\n            try { g(); }\n            catch (Exception dentro)\n            {\n                h();\n            }\n        }\n    }\n}\n';
    const [fora, dentro] = [erro('fora', 'FormatException', ruim), erro('dentro', 'IOException', 'sem disco')];
    const s = await snapshotOf(program([erro('$exception', 'IOException', 'sem disco'), fora, dentro], { source: code, line: 11 }));
    assert.deepEqual([s.caught, seen(s)], [{ name: 'dentro', type: 'IOException', message: 'sem disco' }, { fora: `FormatException: ${ruim}` }]);
  });

  it('no finally de quem não tratou, e no when, ninguém tratou o erro ainda', async () => {
    const solto = 'class Program\n{\n    static void Main()\n    {\n        try\n        {\n            f();\n        }\n        finally\n        {\n            g();\n        }\n    }\n}\n';
    const finally_ = await walk(solto, [[7, 13, []], [10, 9, [erro('$exception', 'FormatException', ruim)]]]);
    assert.deepEqual([finally_[1].error, finally_[1].snapshot.caught, seen(finally_[1].snapshot)], [undefined, undefined, {}]);
    const code = TRATA.replace('Exception e)', 'Exception e) when (e.HResult > 0)');
    const when = await walk(code, [[7, 13, [int('numero', 0)]], [9, 35, [erro('$exception', 'FormatException', ruim), erro('e', 'FormatException', ruim)]]]);
    assert.deepEqual([when[1].error, when[1].snapshot.caught], [undefined, undefined]);
  });
});

describe('C#: a chave é uma parada, com ou sem outra coisa na linha', () => {
  const NADA = 'Nada mudou neste passo.';
  /** O corpo do Main a partir da linha 5. */
  const main = (...body: string[]) => ['class Program', '{', '    static void Main()', '    {', ...body.map((l) => `        ${l}`), '    }', '}', ''].join('\n');
  const at = (source: string, line: number, text: string, last = false) => {
    const row = source.split('\n')[line - 1];
    return (last ? row.lastIndexOf(text) : row.indexOf(text)) + 1;
  };

  it('do { } while: a condição só é contada no while, e voltar para a chave é mais uma volta', async () => {
    const knr = main('int n = 3;', 'do {', '    n--;', '} while (n > 1);', 'int fim = n;');
    const solta = main('int n = 3;', 'do', '{', '    n--;', '}', 'while (n > 1);', 'int fim = n;');
    const fim = (v: number) => int('fim', v);
    const volta = (open: number, test: [number, number], close: [number, number], from: number, result: string): Stop[] => [
      [open, 0, [int('n', from), fim(0)]],
      [open + 1, 13, [int('n', from), fim(0)]],
      [...close, [int('n', from - 1), fim(0)]],
      [...test, [int('n', from - 1), fim(0)], { n: String(from - 1), 'n > 1': result }],
    ];
    for (const [source, open, close, test] of [[knr, 6, [8, 9], [8, 11]], [solta, 7, [9, 9], [10, 9]]] as [string, number, [number, number], [number, number]][]) {
      const stops: Stop[] = [[5, 9, [int('n', 0), fim(0)]], ...volta(open, test, close, 3, 'true'), ...volta(open, test, close, 2, 'false'), [test[0] + 1, 9, [int('n', 1), fim(0)]]];
      const said = await story(source, stops.map((s) => (s[1] === 0 ? [s[0], at(source, s[0], '{'), s[2]] : s)));
      assert.deepEqual(said.slice(1), [
        'n foi criada valendo 3.',
        NADA,
        'n recuou de 3 para 2.',
        `A condição da linha ${test[0]} vai dar verdadeiro: o laço roda mais uma vez.`,
        `A condição do laço na linha ${test[0]} é verdadeira: o programa entra no corpo do laço.`,
        NADA,
        'n recuou de 2 para 1.',
        `A condição da linha ${test[0]} vai dar falso: o laço termina.`,
        `A condição do laço na linha ${test[0]} ficou falsa: o laço terminou.`,
      ]);
    }
  });

  const SENAO = main('int n = 2;', 'if (n == 2) {', '    n = 7;', '} else if (n == 7) {', '    n = 8;', '} else {', '    n = 9;', '}', 'int fim = n;');
  const locals = (n: number): Raw[] => [int('n', n), int('fim', 0)];

  it('} else if: na chave que fecha o bloco, a outra condição não vai ser testada', async () => {
    const said = await story(SENAO, [
      [5, 9, locals(0)],
      [6, 9, locals(2), { n: '2', 'n == 2': 'true' }],
      [6, 21, locals(2)],
      [7, 13, locals(2)],
      [8, 9, locals(7), { n: '7', 'n == 7': 'true' }],
      [13, 9, locals(7)],
    ]);
    assert.deepEqual(said.slice(1), [
      'n foi criada valendo 2. A condição da linha 6 vai dar verdadeiro: o programa vai entrar no if.',
      'A condição da linha 6 foi verdadeira: o programa entrou no if.',
      NADA,
      'n mudou de 2 para 7.',
      NADA,
    ]);
  });

  it('} else if e } else: chegar pelo teste conta cada condição uma vez', async () => {
    const chain = async (n: number, second: string, rest: Stop[]) =>
      (await story(SENAO.replace('int n = 2', `int n = ${n}`), [[5, 9, locals(0)], [6, 9, locals(n), { n: String(n), 'n == 2': 'false' }], [8, 16, locals(n), { n: String(n), 'n == 7': second }], ...rest])).slice(2);
    assert.deepEqual(await chain(7, 'true', [[8, 28, locals(7)], [9, 13, locals(7)], [10, 9, locals(8)], [13, 9, locals(8)]]), [
      'A condição da linha 6 foi falsa: o programa pulou o bloco do if. A condição da linha 8 vai dar verdadeiro: o programa vai entrar no if.',
      'A condição da linha 8 foi verdadeira: o programa entrou no if.',
      NADA,
      'n avançou de 7 para 8.',
      NADA,
    ]);
    assert.deepEqual(await chain(5, 'false', [[10, 16, locals(5)], [11, 13, locals(5)], [12, 9, locals(9)], [13, 9, locals(9)]]), [
      'A condição da linha 6 foi falsa: o programa pulou o bloco do if. A condição da linha 8 vai dar falso: o programa vai pular o bloco do if.',
      'A condição da linha 8 foi falsa: o programa pulou o bloco do if.',
      NADA,
      'n mudou de 5 para 9.',
      NADA,
    ]);
  });

  it('for (...) {: a condição é contada na chave, e a volta no cabeçalho', async () => {
    const source = main('int n = 7;', 'for (int i = 0; i < 1; i++) {', '    n += i;', '}', 'int fim = n;');
    const i = (n: number, k: number): Raw[] => [int('n', n), int('fim', 0), int('i', k)];
    const said = await story(source, [
      [6, 14, locals(7).concat(int('i', 0)), { '(0)': '0', '(0) < 1': 'true' }],
      [6, 25, i(7, 0), { i: '0', 'i < 1': 'true' }],
      [6, 37, i(7, 0)],
      [7, 13, i(7, 0)],
      [8, 9, i(7, 0)],
      [6, 32, i(7, 0), { '(i + 1)': '1', '(i + 1) < 1': 'false' }],
      [6, 25, i(7, 1), { i: '1', 'i < 1': 'false' }],
      [9, 9, locals(7)],
    ]);
    assert.deepEqual(said.slice(1), [
      'i foi criada valendo 0. A condição da linha 6 vai dar verdadeiro: o laço roda.',
      'A condição do laço na linha 6 é verdadeira: o programa entra no corpo do laço.',
      NADA,
      'n recebeu 7, o mesmo valor que já tinha.',
      'Fim de uma volta do laço: o programa voltou para a linha 6. Primeiro roda o i++, que deixa i valendo 1; só depois a condição é testada. A condição da linha 6 vai dar falso: o laço termina.',
      'i avançou de 0 para 1. A condição da linha 6 vai dar falso: o laço termina.',
      'i saiu de escopo. A condição do laço na linha 6 ficou falsa: o laço terminou.',
    ]);
  });

  it('bloco inteiro numa linha: o que está dentro ainda não rodou na chave', async () => {
    const source = main('int zero;', 'if (soma > 100) { zero = 1; } else { zero = 0; }', 'int fim = zero;');
    const said = await story(source, [
      [6, 9, [int('soma', 7), int('zero', 0), int('fim', 0)], { soma: '7', 'soma > 100': 'false' }],
      [6, at(source, 6, '{', true), [int('soma', 7), int('zero', 0), int('fim', 0)]],
      [6, at(source, 6, 'zero = 0'), [int('soma', 7), int('zero', 0), int('fim', 0)]],
      [6, at(source, 6, '}', true), [int('soma', 7), int('zero', 0), int('fim', 0)]],
      [7, 9, [int('soma', 7), int('zero', 0), int('fim', 0)]],
    ]);
    assert.deepEqual(said.slice(1), ['A condição da linha 6 foi falsa: o programa pulou o bloco do if.', NADA, 'zero foi criada valendo 0.', NADA]);
    // A lambda escrita numa linha: na chave dela, a variável de fora já tinha sido criada.
    const lambda = main('Action<int> mostra = q => { int z = q + 1; f(z); };', 'mostra(2);');
    const dentro = await story(lambda, [[5, at(lambda, 5, '{'), [int('q', 2), int('z', 0)]], [5, at(lambda, 5, 'int z'), [int('q', 2), int('z', 0)]], [5, at(lambda, 5, 'f(z)'), [int('q', 2), int('z', 3)]], [5, at(lambda, 5, '}'), [int('q', 2), int('z', 3)]]]);
    assert.deepEqual(dentro.slice(1), [NADA, 'z foi criada valendo 3.', 'f(...) rodou inteira, e nenhuma variável do painel mudou.']);
  });

  it('a linha mostrada é só a chave; a que abre uma função continua com o nome dela', async () => {
    const code = async (source: string, line: number, column: number) => (await snapshotOf(program([], { source, line, frames: [{ name: `Exemplos.dll!Exemplos.Program.Main() Line ${line}`, line, column }] }))).code;
    assert.deepEqual(await Promise.all([code(SENAO, 6, 21), code(SENAO, 8, 9), code(SENAO, 8, 16), code(SENAO, 12, 9)]), ['{', '}', '} else if (n == 7) {', '}']);
    const knr = 'class Program {\n    static int Soma(int a, int b) {\n        return a + b;\n    }\n}\n';
    assert.deepEqual(await Promise.all([code(knr, 2, 35), code(knr, 4, 5)]), ['static int Soma(int a, int b) {', '}']);
  });
});
