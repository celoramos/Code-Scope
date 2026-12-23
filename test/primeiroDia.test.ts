import * as assert from 'node:assert/strict';
import { ownCall } from '../src/model/callee';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import { readsInput } from '../src/model/input';
import { variableKinds } from '../src/model/kinds';
import { outputView } from '../src/model/output';
import type { Snapshot } from '../src/model/snapshot';

/*
 * O primeiro dia de aula: um programa de três linhas, sem lista nem laço. O painel tem de falar
 * de variável, texto, número, print e input antes de falar de array.
 */

const snap = (over: Partial<Snapshot>): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });

function frames(snapshots: Snapshot[], language: 'pt' | 'en' = 'pt') {
  const history = new History();
  return snapshots.map((s) => {
    history.push(s);
    const step = history.current();
    assert.ok(step);
    return makeFrame(step, { ...DEFAULT_FRAME_OPTIONS, language });
  });
}

const last = (snapshots: Snapshot[], language: 'pt' | 'en' = 'pt') => frames(snapshots, language).at(-1)?.explanation;

describe('primeiro dia: a primeira frase', () => {
  it('sem variável nenhuma, diz que a linha ainda não rodou', () => {
    assert.deepEqual(last([snap({ code: 'idade = 18' })]), ['O programa parou antes da linha 1, que ainda não rodou. Nenhuma variável foi criada até aqui.']);
    assert.deepEqual(last([snap({ code: 'idade = 18' })], 'en'), ['The program stopped before line 1, which has not run yet. No variable has been created so far.']);
  });

  it('com variáveis, diz quais já existem', () => {
    const s = snap({ line: 3, pointers: [{ name: 'idade', value: 18 }], scalars: [{ name: 'nome', value: "'Ana'" }] });
    assert.deepEqual(last([s]), ['O programa parou antes da linha 3, que ainda não rodou. Até aqui existem as variáveis idade e nome.']);
    assert.deepEqual(last([snap({ line: 2, pointers: [{ name: 'idade', value: 18 }] })]), ['O programa parou antes da linha 2, que ainda não rodou. Até aqui existe a variável idade.']);
  });

  it('variável que aponta para objeto também conta', () => {
    const s = snap({ line: 9, refs: [{ name: 'conta', ref: '1' }], heap: [{ id: '1', type: 'Conta', fields: [] }] });
    assert.match(last([s])?.[0] ?? '', /existe a variável conta/);
  });
});

describe('primeiro dia: o tipo de cada variável', () => {
  const kinds = (file: string, scalars: [string, string][], pointers: string[] = []) => variableKinds(snap({ file, scalars: scalars.map(([name, value]) => ({ name, value })), pointers: pointers.map((name) => ({ name, value: 1 })) }));

  it('Python: inteiro, decimal, texto, booleano e None', () => {
    assert.deepEqual(kinds('a.py', [['altura', '1.75'], ['nome', "'Ana'"], ['letra', "'a'"], ['ativo', 'True'], ['nada', 'None'], ['grande', '100000000000000000000']], ['idade']), {
      idade: 'integer',
      altura: 'decimal',
      nome: 'text',
      letra: 'text',
      ativo: 'boolean',
      nada: 'none',
      grande: 'integer',
    });
  });

  it('número entre aspas é texto: é a confusão clássica do input()', () => {
    assert.deepEqual(kinds('a.py', [['idade', "'18'"]]), { idade: 'text' });
  });

  it('JavaScript não separa inteiro de decimal', () => {
    assert.deepEqual(kinds('a.js', [['x', '1.5'], ['y', 'undefined'], ['z', 'NaN'], ['n', '10n'], ['t', '"oi"']], ['i']), { i: 'number', x: 'number', y: 'none', z: 'number', n: 'number', t: 'text' });
  });

  it('aspas simples são uma letra em Java, C, C# e Go', () => {
    assert.deepEqual(kinds('A.java', [['c', "'a'"], ['s', '"a"']]), { c: 'letter', s: 'text' });
    assert.deepEqual(kinds('a.c', [['c', "97 'a'"]]), { c: 'letter' });
  });

  it('função tem tipo próprio, e o que não reconhece fica sem etiqueta', () => {
    assert.deepEqual(variableKinds(snap({ scalars: [{ name: 'f', value: 'soma', callable: true }, { name: 'cor', value: 'Cor.AZUL' }] })), { f: 'function' });
  });

  it('o quadro leva os tipos para o painel', () => {
    assert.deepEqual(frames([snap({ pointers: [{ name: 'idade', value: 18 }] })])[0].kinds, { idade: 'integer' });
  });
});

describe('primeiro dia: ler do teclado', () => {
  it('reconhece a linha que espera a pessoa digitar', () => {
    const cases: [string, string, boolean][] = [
      ['a.py', 'nome = input("Seu nome? ")', true],
      ['a.py', 'idade = int(input())', true],
      ['a.py', '# input() lê do teclado', false],
      ['a.py', 'print("use input() aqui")', false],
      ['a.py', 'meu_input(3)', false],
      ['a.py', 'form.input(3)', false],
      ['A.java', 'int idade = entrada.nextInt();', true],
      ['A.java', 'String nome = scanner.nextLine();', true],
      ['A.java', 'while (it.hasNext()) {', false],
      ['a.c', 'scanf("%d", &idade);', true],
      ['a.c', 'fgets(nome, 20, stdin);', true],
      ['a.cpp', 'cin >> idade;', true],
      ['a.cs', 'string nome = Console.ReadLine();', true],
      ['a.go', 'fmt.Scanln(&idade)', true],
      ['a.mjs', 'const nome = await leitor.question("Nome? ");', true],
      ['a.js', 'const nome = prompt("Nome?");', true],
    ];
    for (const [file, code, expected] of cases) assert.equal(readsInput(code, file), expected, `${file}: ${code}`);
  });

  it('número digitado chega como texto, e o painel avisa como converter', () => {
    const steps = (after: Partial<Snapshot>, code = 'idade = input("Idade? ")', file = '/p/a.py') => [snap({ file, code }), snap({ file, line: 2, code: 'x', ...after })];
    assert.deepEqual(last(steps({ scalars: [{ name: 'idade', value: "'18'" }] })), [
      "idade foi criada valendo '18'.",
      "O que a pessoa digita chega como texto, mesmo quando é um número: '18' tem aspas e não entra em conta. Para virar número, use int(...).",
    ]);
    assert.match(last(steps({ scalars: [{ name: 'idade', value: "'18'" }] }), 'en')?.[1] ?? '', /arrives as text.*use int\(\.\.\.\)/);
    assert.match(last(steps({ scalars: [{ name: 'idade', value: '"18"' }] }, 'const idade = await leitor.question("?");', '/p/a.mjs'))?.[1] ?? '', /use Number\(\.\.\.\)/);
    assert.deepEqual(last(steps({ scalars: [{ name: 'nome', value: "'Ana'" }] })), ["nome foi criada valendo 'Ana'."]);
    assert.deepEqual(last(steps({ pointers: [{ name: 'idade', value: 18 }] }, 'idade = int(input())')), ['idade foi criada valendo 18.']);
  });
});

describe('primeiro dia: a tela do programa', () => {
  it('a frase do print diz o que foi escrito', () => {
    const steps = [snap({ code: 'print("Olá,", nome)' }), snap({ line: 2, code: 'x = 1', printed: 'Olá, Ana\n' })];
    assert.deepEqual(last(steps), ['A linha escreveu na tela: Olá, Ana']);
    assert.deepEqual(last(steps, 'en'), ['The line wrote to the screen: Olá, Ana']);
  });

  it('texto longo ou de várias linhas não vira frase: a tela mostra', () => {
    const steps = (printed?: string) => [snap({ code: 'print(tabela)' }), snap({ line: 2, printed })];
    assert.deepEqual(last(steps('a\nb\n')), ['A linha escreveu na tela. Nenhuma variável mudou.']);
    assert.deepEqual(last(steps(`${'x'.repeat(90)}\n`)), ['A linha escreveu na tela. Nenhuma variável mudou.']);
    assert.deepEqual(last(steps()), ['A linha escreveu na tela. Nenhuma variável mudou.']);
  });

  it('junta o que foi escrito até o passo e separa o que acabou de sair', () => {
    const past = [snap({}), snap({ printed: 'Oi\n' }), snap({}), snap({ printed: 'Tudo bem?\n' })];
    assert.deepEqual(outputView(past), { before: 'Oi\n', fresh: 'Tudo bem?\n', hidden: 0 });
    assert.deepEqual(outputView(past.slice(0, 3)), { before: 'Oi\n', fresh: '', hidden: 0 });
    assert.equal(outputView(past.slice(0, 1)), undefined);
  });

  it('guarda só as últimas linhas, e conta as que ficaram de fora', () => {
    const past = Array.from({ length: 60 }, (_, k) => snap({ printed: `linha ${k}\n` }));
    const view = outputView(past);
    assert.equal(view?.hidden, 20);
    assert.equal(view?.before.split('\n')[0], 'linha 20');
    assert.equal(view?.fresh, 'linha 59\n');
  });
});

describe('primeiro dia: entrar na função que a linha chama', () => {
  const python = 'def soma(a, b):\n    return a + b\n\nclass Conta:\n    def __init__(self):\n        self.x = 1\n    def deposita(self, v):\n        self.x += v\n\nprint(soma(1, 2))\n';

  it('Python: função, método e classe do próprio arquivo', () => {
    assert.equal(ownCall('print(soma(1, 2))', python, true), 'soma');
    assert.equal(ownCall('c.deposita(3)', python, true), 'deposita');
    assert.equal(ownCall('c = Conta()', python, true), 'Conta');
  });

  it('não oferece entrar no que é da linguagem, no texto, no comentário nem na própria def', () => {
    assert.equal(ownCall('print("soma(1, 2)")', python, true), undefined);
    assert.equal(ownCall('x = len(v)  # soma(1)', python, true), undefined);
    assert.equal(ownCall('def soma(a, b):', python, true), undefined);
    assert.equal(ownCall('f = soma', python, true), undefined);
  });

  it('Java, C e JavaScript', () => {
    const java = 'class A {\n  static int dobro(int n) {\n    return n * 2;\n  }\n  public static void main(String[] args) {\n    int x = dobro(3);\n    System.out.println(x);\n  }\n}\n';
    assert.equal(ownCall('int x = dobro(3);', java, false), 'dobro');
    assert.equal(ownCall('System.out.println(x);', java, false), undefined);
    const js = 'const dobro = (n) => {\n  return n * 2;\n};\nfunction ola() {\n}\nconst triplo = (n) => n * 3;\n';
    assert.equal(ownCall('const x = dobro(3);', js, false), 'dobro');
    assert.equal(ownCall('ola();', js, false), 'ola');
    assert.equal(ownCall('triplo(2);', js, false), 'triplo');
    assert.equal(ownCall('function ola() {', js, false), undefined);
  });
});
