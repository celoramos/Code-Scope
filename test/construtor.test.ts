import * as assert from 'node:assert/strict';
import { constructorHeader, constructorText } from '../src/model/enclosing';
import { makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import { seen, stepOf, type FakeProgram, type Raw } from './debuggerFalso';

/*
 * O construtor prepara os campos da classe, e o debugger para nas linhas deles, que ficam fora do construtor. A chamada é
 * uma só, do começo ao fim. As paradas daqui são as que o java-debug, o vsdbg e o Dart fizeram em programas como estes.
 */

/** A pilha, do topo para baixo, o que o debugger lista na chamada do topo e o que ele responde quando perguntam. */
type Stop = [on: [name: string, line: number][], vars?: Raw[], evaluate?: FakeProgram['evaluate']];
interface Program {
  type: string;
  file: string;
  scope: string;
  source: string;
  pages?: FakeProgram['pages'];
}

async function walk({ scope, ...program }: Program, stops: Stop[]): Promise<{ said: string[]; past: Snapshot[] }> {
  const history = new History();
  const past: Snapshot[] = [];
  const said: string[] = [];
  for (const [on, vars = [], evaluate] of stops) {
    const frames = on.map(([name, line]) => ({ name, line }));
    const { snapshot } = await stepOf({ ...program, line: on[0][1], frames, scopes: { [scope]: vars }, evaluate, past: [...past], reason: 'step', stepped: true });
    history.push(snapshot);
    past.push(snapshot);
    said.push(makeFrame(history.current()!).explanation.join(' '));
  }
  return { said, past };
}
const raw = (name: string, value: string, type: string, kids?: Raw[]): Raw => ({ name, value, type, ...(kids ? { kids } : {}) });

describe('Java: o construtor e os campos são a mesma chamada', () => {
  const JAVA: Program = {
    type: 'java',
    file: '/Monta.java',
    scope: 'Local',
    source: `public class Monta {
    static class Animal {
        String nome;
        int patas = 4;

        Animal(String nome) {
            this.nome = nome;
        }
    }

    static class Cachorro extends Animal {
        int idade = 1;

        Cachorro(String nome) {
            super(nome);
            this.idade = 2;
        }

        Cachorro() {
            this("Rex");
        }
    }

    static class Elo {
        Elo prox = null;
        int vezes = 1;

        Elo(int v) {
            if (v > 0) prox = new Elo(v - 1);
        }
    }

    static class Conta {
        static int criadas = 0;
        int saldo = 10;

        Conta() {
            criadas++;
        }

        Conta(int saldo) {
            this.saldo = saldo;
        }
    }

    public static void main(String[] args) {
        Cachorro c = new Cachorro("Bob");
        Cachorro d = new Cachorro();
        Elo e = new Elo(1);
    }
}
`,
  };
  const MAIN = 'Monta.main(String[])';
  const text = (name: string, v: string | null) => (v === null ? raw(name, 'null', 'null') : raw(name, `"${v}"`, 'String'));
  /** O java-debug lista o this desde a entrada, com a classe do new, e não a do construtor que está rodando. */
  const dog = (nome: string | null, patas: number, idade: number) => raw('this', 'Monta$Cachorro@14', 'Monta$Cachorro', [raw('idade', String(idade), 'int'), text('nome', nome), raw('patas', String(patas), 'int')]);

  it('os campos preparados pelo new não terminam a chamada nem começam outra', async () => {
    const own = (line: number): [string, number][] => [['Monta$Cachorro.<init>(String)', line], [MAIN, 46]];
    const above = (line: number): [string, number][] => [['Monta$Animal.<init>(String)', line], ...own(15)];
    const bob = text('nome', 'Bob');
    const { said } = await walk(JAVA, [
      [[[MAIN, 46]]],
      [own(15), [bob, dog(null, 0, 0)]],
      [above(6), [bob, dog(null, 0, 0)]],
      [above(4), [bob, dog(null, 0, 0)]],
      [above(7), [bob, dog(null, 4, 0)]],
      [above(8), [bob, dog('Bob', 4, 0)]],
      [own(12), [bob, dog('Bob', 4, 0)]],
      [own(16), [bob, dog('Bob', 4, 1)]],
      [own(17), [bob, dog('Bob', 4, 2)]],
      [[[MAIN, 46]]],
    ]);
    assert.deepEqual(said.slice(1), [
      'O programa entrou na função new Cachorro, com nome = "Bob". Quem chamou fica esperando ela terminar.',
      'O programa entrou na função new Animal, com nome = "Bob". Quem chamou fica esperando ela terminar.',
      'Nada mudou neste passo.',
      'this.patas mudou de 0 para 4.',
      'this.nome mudou de null para "Bob".',
      'new Animal terminou. A chamada de new Cachorro continua de onde parou.',
      'this.idade mudou de 0 para 1.',
      'this.idade mudou de 1 para 2.',
      'new Cachorro terminou. A chamada de main continua de onde parou.',
    ]);
  });

  it('um construtor que chama o outro da mesma classe não é recursão', async () => {
    const other: [string, number][] = [['Monta$Cachorro.<init>()', 20], [MAIN, 47]];
    const rex = text('nome', 'Rex');
    const { said } = await walk(JAVA, [
      [[[MAIN, 47]]],
      [other, [dog(null, 0, 0)]],
      [[['Monta$Cachorro.<init>(String)', 15], ...other], [rex, dog(null, 0, 0)]],
      [[['Monta$Cachorro.<init>(String)', 12], ...other], [rex, dog('Rex', 4, 0)]],
    ]);
    assert.deepEqual(said.slice(1), [
      'O programa entrou na função new Cachorro. Quem chamou fica esperando ela terminar.',
      'O programa entrou na função new Cachorro, com nome = "Rex". Quem chamou fica esperando ela terminar.',
      'this.nome mudou de null para "Rex". this.patas mudou de 0 para 4.',
    ]);
  });

  it('o new dentro do próprio construtor é recursão desde a entrada, e nos campos continua sendo a mesma chamada', async () => {
    const elo = (id: number, vezes: number) => raw('this', `Monta$Elo@${id}`, 'Monta$Elo', [raw('prox', 'null', 'null'), raw('vezes', String(vezes), 'int')]);
    const at = (line: number): [string, number][] => [['Monta$Elo.<init>(int)', line], ['Monta$Elo.<init>(int)', 29], [MAIN, 48]];
    const { said, past } = await walk(JAVA, [
      [at(29).slice(1), [raw('v', '1', 'int'), elo(30, 1)]],
      [at(28), [raw('v', '0', 'int'), elo(31, 0)]],
      [at(25), [raw('v', '0', 'int'), elo(31, 0)]],
      [at(26), [raw('v', '0', 'int'), elo(31, 0)]],
      [at(29), [raw('v', '0', 'int'), elo(31, 1)]],
    ]);
    assert.equal(said[1], 'new Elo chamou new Elo de novo (recursão), agora com v = 0. Há 2 chamadas de new Elo na pilha, cada uma com as próprias variáveis.');
    assert.deepEqual(said.slice(2, 4), ['Nada mudou neste passo.', 'Nada mudou neste passo.']);
    assert.match(said[4], /^this\.vezes mudou de 0 para 1\./);
    assert.deepEqual(past.map((s) => s.calls?.length), [2, 3, 3, 3, 3]);
  });

  it('o static que o construtor usa continua no painel nas linhas dos campos', async () => {
    const at = (line: number): [string, number][] => [['Monta$Conta.<init>()', line], [MAIN, 49]];
    const conta = (saldo: number) => raw('this', 'Monta$Conta@50', 'Monta$Conta', [raw('saldo', String(saldo), 'int')]);
    const criadas = (n: number) => ({ criadas: raw('', String(n), 'int') });
    const { said } = await walk(JAVA, [
      [[[MAIN, 49]]],
      [at(36), [conta(0)], criadas(0)],
      [at(34), [conta(0)], criadas(0)],
      [at(37), [conta(10)], criadas(0)],
      [at(38), [conta(10)], criadas(1)],
    ]);
    assert.deepEqual(said.slice(1), [
      'O programa entrou na função new Conta. Quem chamou fica esperando ela terminar.',
      'Nada mudou neste passo.',
      'this.saldo mudou de 0 para 10.',
      'criadas avançou de 0 para 1.',
    ]);
  });
});

describe('C#: o construtor começa nos campos', () => {
  const CS: Program = {
    type: 'coreclr',
    file: '/Program.cs',
    scope: 'Locals',
    source: `namespace Exemplos;

class Elo
{
    public Elo Prox = null;
    public int Vezes = 1;

    public Elo(int v)
    {
        if (v > 0)
        {
            Prox = new Elo(v - 1);
        }
    }

    public int Depois = 5;
}

class Conta
{
    public static int Criadas = 3;
    public int Saldo = 10;

    static Conta()
    {
        Criadas = 1;
    }

    public Conta()
    {
        Criadas++;
    }

    public Conta(int s) : this()
    {
        Saldo = s;
    }

    ~Conta()
    {
        Criadas--;
    }
}

class Program
{
    static void Main()
    {
        var e = new Elo(1);
        var c = new Conta(4);
        var p = new Poupanca(5);
    }
}

class Poupanca : Conta
{
    public Poupanca(int s)
        : base(s)
    {
    }
}
`,
  };
  const call = (name: string, line: number): [string, number] => [`Vars.dll!Exemplos.${name} Line ${line}`, line];
  const main = (line: number) => call('Program.Main()', line + 5);
  const v = (n: number) => raw('v [int]', String(n), 'int');
  const elo = (vezes: number, depois: number) => raw('this [Elo]', '{Exemplos.Elo}', 'Exemplos.Elo', [raw('Depois [int]', String(depois), 'int'), raw('Prox [Elo]', 'null', 'Exemplos.Elo'), raw('Vezes [int]', String(vezes), 'int')]);

  it('dos campos, também os de baixo, para o corpo: a chamada é uma só, e a de dentro é recursão', async () => {
    const at = (line: number) => [call('Elo.Elo(int v)', line), main(42)];
    const inner = (line: number) => [call('Elo.Elo(int v)', line), call('Elo.Elo(int v)', 12), main(42)];
    const { said } = await walk(CS, [
      [[main(42)]],
      [at(5), [elo(0, 0), v(1)]],
      [at(6), [elo(0, 0), v(1)]],
      [at(16), [elo(1, 0), v(1)]],
      [at(8), [elo(1, 5), v(1)]],
      [at(9), [elo(1, 5), v(1)]],
      [at(12), [elo(1, 5), v(1)]],
      [inner(5), [elo(0, 0), v(0)]],
      [inner(6), [elo(0, 0), v(0)]],
      [inner(16), [elo(1, 0), v(0)]],
      [inner(8), [elo(1, 5), v(0)]],
      [inner(14), [elo(1, 5), v(0)]],
      [at(12), [elo(1, 5), v(1)]],
    ]);
    assert.deepEqual(said.slice(1), [
      'O programa entrou na função Elo, com v = 1. Quem chamou fica esperando ela terminar.',
      'Nada mudou neste passo.',
      'this.Vezes mudou de 0 para 1.',
      'this.Depois mudou de 0 para 5.',
      'Nada mudou neste passo.',
      'Nada mudou neste passo.',
      'Elo chamou Elo de novo (recursão), agora com v = 0. Há 2 chamadas de Elo na pilha, cada uma com as próprias variáveis.',
      'Nada mudou neste passo.',
      'this.Vezes mudou de 0 para 1.',
      'this.Depois mudou de 0 para 5.',
      'Nada mudou neste passo.',
      'Elo terminou. A chamada de Elo continua de onde parou.',
    ]);
  });

  it('o construtor da classe de cima roda porque o new passa por ele, e não por herança', async () => {
    const poupanca = [raw('this [Poupanca]', '{Exemplos.Poupanca}', 'Exemplos.Poupanca', [raw('Saldo [int]', '0', 'int')]), raw('s [int]', '5', 'int')];
    const own = [call('Poupanca.Poupanca(int s)', 57), main(44)];
    const { said } = await walk(CS, [[[main(44)]], [own, poupanca], [[call('Conta.Conta(int s)', 33), ...own], poupanca]]);
    assert.equal(said[2], 'O programa entrou na função Conta, com s = 5. Quem chamou fica esperando ela terminar.');
  });

  it('o construtor static tem o mesmo nome e a mesma assinatura, mas é outro', async () => {
    const conta = (saldo: number) => raw('this [Conta]', '{Exemplos.Conta}', 'Exemplos.Conta', [raw('Saldo [int]', String(saldo), 'int')]);
    const own = (line: number) => [call('Conta.Conta()', line), call('Conta.Conta(int s)', 33), main(43)];
    const shared = (line: number) => [call('Conta.Conta()', line), ...own(31)];
    const criadas = (n: number) => ({ Criadas: raw('', String(n), 'int') });
    const { said } = await walk(CS, [
      [[main(43)]],
      [[call('Conta.Conta(int s)', 33), main(43)], [conta(0), raw('s [int]', '4', 'int')]],
      [shared(25), [], criadas(3)],
      [shared(26), [], criadas(3)],
      [shared(27), [], criadas(1)],
      [own(22), [conta(0)], criadas(1)],
      [own(29), [conta(10)], criadas(1)],
      [own(31), [conta(10)], criadas(1)],
      [own(32), [conta(10)], criadas(2)],
    ]);
    assert.deepEqual(said.slice(2), [
      'O programa entrou na função Conta. Quem chamou fica esperando ela terminar. O programa entrou na função Conta. Quem chamou fica esperando ela terminar.',
      'Nada mudou neste passo.',
      'Criadas mudou de 3 para 1.',
      'Conta terminou. A chamada de Conta continua de onde parou.',
      'this.Saldo mudou de 0 para 10.',
      'Nada mudou neste passo.',
      'Criadas avançou de 1 para 2.',
    ]);
  });
});

describe('Dart: os parâmetros continuam no painel enquanto o construtor prepara os campos', () => {
  const DART: Program = {
    type: 'dart',
    file: '/caixa.dart',
    scope: 'Locals',
    pages: (v, p) => (v.kids ?? []).slice(p.start ?? 0, p.count ? (p.start ?? 0) + p.count : undefined),
    source: `class No {
  int valor;
  No(this.valor);
}

class Caixa {
  List<int> guardados = [];
  int total = dobro(2);

  Caixa(List<int> itens, No dono, int extra) {
    guardados = itens;
    total = total + extra;
  }
}

class Conta {
  String dono;
  List<int> saques = [];
  Conta(this.dono);
}

int dobro(int a) {
  return a * 2;
}

void main() {
  var c = Caixa([1, 2], No(5), 3);
  var d = Conta('ana');
  var t = Turma.nova(4);
}

class Turma {
  List<int> notas = [for (var i = 0; i < 2; i++) i];
  Map<String, int> faltas = {};
  int soma;

  Turma.nova(int bonus) : soma = bonus {
    if (bonus > 0) {
      int extra = bonus * 2;
      soma = extra;
    }
    soma++;
  }
}
`,
  };
  const one = (name: string, value: string): Raw => ({ name, value, evaluateName: name });
  const list = (name: string, items: string[]): Raw => ({ ...one(name, `List (${items.length} items)`), indexedVariables: items.length, kids: items.map((v, i) => ({ name: `[${i}]`, value: v, evaluateName: `${name}[${i}]` })) });
  const object = (name: string, type: string, fields: Raw[]): Raw => ({ ...one(name, type), kids: fields.map((f) => ({ ...f, evaluateName: `${name}.${f.name}` })) });
  const call = (name: string, line: number): [string, number] => [name, line];

  it('o corpo não cria de novo o que chegou na entrada', async () => {
    const box = (guardados: Raw, total: string) => object('this', 'Caixa', [guardados, one('total', total)]);
    const given = [object('dono', 'No', [one('valor', '5')]), one('extra', '3'), list('itens', ['1', '2'])];
    const at = (line: number) => [call('new Caixa', line), call('main', 27)];
    const { said, past } = await walk(DART, [
      [[call('main', 27)]],
      [at(10), [...given, box(one('guardados', 'null'), 'null')]],
      [at(7), [box(one('guardados', 'null'), 'null')]],
      [at(8), [box(list('guardados', []), 'null')]],
      [[call('dobro', 22), ...at(8)], [one('a', '2')]],
      [[call('dobro', 23), ...at(8)], [one('a', '2')]],
      [at(11), [...given, box(list('guardados', []), '4')]],
      [at(12), [...given, box(list('guardados', ['1', '2']), '4')]],
    ]);
    assert.deepEqual(said.slice(1), [
      'O programa entrou na função new Caixa, com extra = 3. Quem chamou fica esperando ela terminar.',
      'Nada mudou neste passo.',
      'this.guardados mudou de null para [].',
      'O programa entrou na função dobro, com a = 2. Quem chamou fica esperando ela terminar.',
      'Nada mudou neste passo.',
      'dobro terminou. A chamada de new Caixa continua de onde parou. this.total mudou de null para 4.',
      'this.guardados agora é outra lista: [1, 2].',
    ]);
    assert.deepEqual(seen(past[3]), { ...seen(past[1]), this: { Caixa: { guardados: '[]', total: 'null' } } });
  });

  it('também no construtor sem corpo', async () => {
    const conta = (dono: string, saques: Raw) => object('this', 'Conta', [one('dono', dono), saques]);
    const at = (line: number) => [call('new Conta', line), call('main', 28)];
    const { said } = await walk(DART, [
      [[call('main', 28)]],
      [at(19), [one('dono', '"ana"'), conta('null', one('saques', 'null'))]],
      [at(18), [conta('null', one('saques', 'null'))]],
      [at(19), [one('dono', '"ana"'), conta('"ana"', list('saques', []))]],
    ]);
    assert.deepEqual(said.slice(2), ['Nada mudou neste passo.', 'this.dono mudou de null para "ana". this.saques mudou de null para [].']);
  });

  it('a variável do laço que monta um campo e a de um bloco do corpo saem na hora delas', async () => {
    const me = object('this', 'Turma', [one('soma', 'null')]);
    const at = (line: number) => [call('new Turma.nova', line), call('main', 29)];
    const { past } = await walk(DART, [
      [[call('main', 29)]],
      [at(37), [one('bonus', '4'), me]],
      [at(33), [me]],
      [at(33), [one('i', '0'), me]],
      [at(33), [one('i', '2'), me]],
      [at(34), [me]],
      [at(38), [one('bonus', '4'), me]],
      [at(40), [one('bonus', '4'), one('extra', '8'), me]],
      [at(42), [one('bonus', '4'), me]],
    ]);
    assert.deepEqual(
      past.slice(1).map((s) => Object.keys(seen(s)).sort().join(' ')),
      ['bonus this', 'bonus this', 'bonus i this', 'bonus i this', 'bonus this', 'bonus this', 'bonus extra this', 'bonus this'],
    );
  });
});

describe('O construtor certo, pelo nome que o debugger dá à chamada', () => {
  const first = (source: string, call: string) => constructorText(source, call)?.split('\n')[0].trim();

  it('um só na classe: é ele, ainda que o debugger conte um parâmetro que não está no código', () => {
    const java = 'enum Cor {\n  AZUL(1);\n  int dobro = 0;\n  Cor(int n) {\n    dobro = n * 2;\n  }\n  static Cor de(int n) {\n    return new Cor(n);\n  }\n}\n';
    assert.equal(first(java, 'Cor.<init>(String,int,int)'), 'Cor(int n) {');
    assert.equal(first('class Conta {\n  int saldo = 1;\n  Conta(int s) {\n    saldo = s;\n  }\n}\n', 'new Conta'), 'Conta(int s) {');
    assert.equal(first('class A {\n  int x = 1;\n}\n', 'A.<init>()'), undefined);
    assert.equal(first(java, 'Cor.de(int)'), undefined);
  });

  it('com vários, decidem os parâmetros: no Java, os tipos; no C#, os nomes', () => {
    const java = 'class P {\n  int x = 1;\n  P() {\n  }\n  P(String s, int n) {\n  }\n  P(Map<String, Integer> m, int n) {\n  }\n  P(int... v) {\n  }\n}\n';
    assert.equal(first(java, 'P.<init>()'), 'P() {');
    assert.equal(first(java, 'Main$P.<init>(String,int)'), 'P(String s, int n) {');
    assert.equal(first(java, 'Main$P.<init>(Map,int)'), 'P(Map<String, Integer> m, int n) {');
    assert.equal(first(java, 'Main$P.<init>(int[])'), 'P(int... v) {');
    const cs = 'class P\n{\n    int x = 1;\n    static P()\n    {\n    }\n    public P()\n    {\n    }\n    public P(List<int> xs) : base(new P(1, 2))\n    {\n    }\n    public P(string s)\n    {\n    }\n    ~P()\n    {\n    }\n}\n';
    assert.equal(first(cs, 'Vars.dll!Exemplos.P.P() Line 3'), 'public P()');
    assert.equal(first(cs, 'Vars.dll!Exemplos.P.P(System.Collections.Generic.List<int> xs) Line 3'), 'public P(List<int> xs) : base(new P(1, 2))');
    // int e int[] usam as mesmas palavras: sem saber, nenhum.
    assert.equal(first('class P {\n  int x = 1;\n  P(int n) {\n  }\n  P(int[] n) {\n  }\n}\n', 'P.<init>(int)'), undefined);
  });

  it('o new de outra função e o destrutor não são construtores, e o que vem depois dos dois-pontos pode estar na linha de baixo', () => {
    const cs = 'class P : B\n{\n    int x = Total;\n    public P(int n)\n        : base(n)\n    {\n        Total++;\n    }\n    ~P()\n    {\n        Total--;\n    }\n    static P Novo()\n    {\n        return new P(1)\n        {\n        };\n    }\n}\n';
    assert.match(constructorText(cs, 'Vars.dll!P.P(int n) Line 3') ?? '', /base\(n\)[^]*Total\+\+;/);
    const cpp = 'template <typename T>\nclass Pilha {\n  int topo = 0;\npublic:\n  Pilha(int c) : v(c), n(c) {\n    criadas++;\n  }\n  ~Pilha() {\n    criadas--;\n  }\n};\nConta::Conta(int s) {\n  total += s;\n}\n';
    assert.equal(first(cpp, 'Pilha<int>::Pilha(int)'), 'Pilha(int c) : v(c), n(c) {');
    assert.equal(first(cpp, 'Conta::Conta(int)'), 'Conta::Conta(int s) {');
    const dart = "class Caixa {\n  int n = 0;\n  Caixa(int a) {\n    n = a;\n  }\n  Caixa.vazia() {\n    total++;\n  }\n}\n";
    assert.equal(first(dart, 'new Caixa'), 'Caixa(int a) {');
    assert.equal(first(dart, 'new Caixa.vazia'), 'Caixa.vazia() {');
  });

  it('no Dart, os parâmetros saem da classe, e não de um new escrito antes dela', () => {
    const dart = "void main() {\n  var todas = [\n    Conta('ana', 1),\n  ];\n}\n\nclass Conta {\n  String dono;\n  int saldo = 0;\n  Conta(this.dono, int bonus);\n  Conta.nova({\n    required this.dono,\n    int extra = 0,\n  }) : saldo = extra {\n  }\n}\n";
    assert.equal(constructorHeader(dart, 'new Conta')?.trim(), 'Conta(this.dono, int bonus)');
    assert.equal(constructorHeader(dart, 'new Conta.nova')?.trim(), 'Conta.nova({\n    required this.dono,\n    int extra = 0,\n  })');
    assert.equal(constructorHeader(dart, 'soma'), undefined);
  });
});
