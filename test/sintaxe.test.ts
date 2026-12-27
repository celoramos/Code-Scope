import * as assert from 'node:assert/strict';
import { blockingJava, findProblem } from '../src/core/brokenProgram';
import { ProgramOutput } from '../src/core/programOutput';
import { makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import { explainBlocked, explainSyntax, explainTwin, explainWaiting, javaProblem, nodeProblem, pythonProblem, type SyntaxProblem } from '../src/model/syntaxErrors';
import { openPanel, texts, visible } from './panel';

/*
 * O programa que nem começa: um parêntese aberto, um dois-pontos a menos. As mensagens abaixo são as que o
 * Python 3.12 e o Node 24 escreveram para cada arquivo.
 */

const python = (source: string, line: number, message: string, type = 'SyntaxError'): SyntaxProblem | undefined =>
  pythonProblem(`Traceback (most recent call last):\n  File "runpy.py", line 9, in run\n    x()\n  File "c:\\p\\a.py", line ${line}\n    ${source.split('\n')[line - 1]?.trim()}\n         ^\n${type}: ${message}\n`);
const node = (source: string, line: number, message: string): SyntaxProblem | undefined =>
  nodeProblem(`C:\\p\\a.js:${line}\n${source.split('\n')[line - 1] ?? ''}\n    ^\n\nSyntaxError: ${message}\n    at wrapSafe (node:internal/modules/cjs/loader:1804:18)\n\nNode.js v24.22.2\n`);
const said = (p: SyntaxProblem | undefined, source: string, language: 'pt' | 'en' = 'pt') => {
  assert.ok(p, 'não leu a mensagem');
  return explainSyntax(p, source.split('\n'), language).sentences.join(' ');
};

describe('erro de sintaxe: ler a mensagem', () => {
  it('Python: a linha e a mensagem do fim do traceback, mesmo chegando picado', () => {
    assert.deepEqual(python('x = 1\nprint("oi"', 2, "'(' was never closed"), { file: 'c:\\p\\a.py', line: 2, type: 'SyntaxError', message: "'(' was never closed", language: 'python' });
    assert.equal(pythonProblem('0.01s - Debugger warning: frozen modules\n'), undefined);
    // Um erro com o programa já andando não é de sintaxe.
    assert.equal(pythonProblem('  File "a.py", line 2, in <module>\n    x()\nNameError: name \'x\' is not defined\n'), undefined);
  });

  it('Node: a linha do aluno vem antes da pilha', () => {
    assert.deepEqual(node('let x = 1;\nconsole.log("a", x;', 2, 'missing ) after argument list'), { file: 'C:\\p\\a.js', line: 2, type: 'SyntaxError', message: 'missing ) after argument list', language: 'javascript' });
    assert.equal(nodeProblem('ReferenceError: x is not defined\n'), undefined);
  });
});

describe('erro de sintaxe: dizer o que falta', () => {
  const PY: [source: string, line: number, message: string, expected: RegExp, type?: string][] = [
    ['x = 1\nprint("oi"\ny = 2', 2, "'(' was never closed", /abriu um \( e não fechou.*\)/i],
    ['x = [1, 2\nprint(x)', 1, "'[' was never closed", /abriu um \[ e não fechou.*\]/i],
    ['x = 3\nif x > 2\n    print(x)', 2, "expected ':'", /falta o : no fim da linha/i],
    ['for i in range(3)\n    print(i)', 1, "expected ':'", /falta o : no fim/i],
    ['if x == 1:\n    print(1)\nelse if x == 2:\n    print(2)', 3, "expected ':'", /elif/],
    ['x = 3\nif x > 2:\nprint(x)', 3, "expected an indented block after 'if' statement on line 2", /depois do if da linha 2.*4 espaços/i, 'IndentationError'],
    ["def f():\nprint(1)", 2, "expected an indented block after function definition on line 1", /depois da linha 1.*4 espaços/i, 'IndentationError'],
    ['x = 1\n  y = 2', 2, 'unexpected indent', /apague os espaços do começo/i, 'IndentationError'],
    ['if True:\n        x = 1\n    y = 2', 3, 'unindent does not match any outer indentation level', /mesma quantidade de espaços/i, 'IndentationError'],
    ['if True:\n\tx = 1\n        y = 2', 3, 'inconsistent use of tabs and spaces in indentation', /mistura Tab e espaços/i, 'TabError'],
    ['x = 3\nif x = 3:\n    print(x)', 2, "invalid syntax. Maybe you meant '==' or ':=' instead of '='?", /para comparar.*==/i],
    ['"abc" = 3', 1, "cannot assign to literal here. Maybe you meant '==' instead of '='?", /à esquerda do =/i],
    ['x == 1 = 2', 1, 'cannot assign to comparison', /à esquerda do =/i],
    ['print("oi)', 1, 'unterminated string literal (detected at line 1)', /aspas.*não.*fech/i],
    ['x = 1)', 1, "unmatched ')'", /sobrando um \)/i],
    ['print "oi"', 1, "Missing parentheses in call to 'print'. Did you mean print(...)?", /print\(/],
    ['print("a" "b", 1 2)', 1, 'invalid syntax. Perhaps you forgot a comma?', /vírgula/i],
    ['return 3', 1, "'return' outside function", /return só funciona dentro de uma função/i],
    ['break', 1, "'break' outside loop", /break só funciona dentro de um laço/i],
    ['2nome = 1', 1, 'invalid decimal literal', /não pode começar com número/i],
    ['print(“oi”)', 1, "invalid character '“' (U+201C)", /aspas retas/i],
    ['whille True:\n    pass', 1, 'invalid syntax', /whille.*while/],
    ['else:\n    x = 1', 1, 'invalid syntax', /else.*if/],
    ['x = 5\nif x > 3 {\n  print(x)\n}', 2, 'invalid syntax', /não usa chaves/i],
    ['nome completo = 1', 1, 'invalid syntax', /não pode ter espaço.*nome_completo/i],
    ['x = 1\ny = x++', 2, 'invalid syntax', /x = x \+ 1/],
    ['if idade > 18 && tem_carteira:', 1, 'invalid syntax', /use and.*&&/i],
    ['if idade > 18 || tem_carteira:', 1, 'invalid syntax', /use or.*\|\|/i],
    ['if !pronto:', 1, 'invalid syntax', /use not.*!/i],
    ['mensagem = "a && b"', 1, 'invalid syntax', /não entendeu/i],
    ['class = 3', 1, 'invalid syntax', /class já é uma palavra da linguagem/i],
    ['x = 3 +', 1, 'invalid syntax', /não entendeu/i],
  ];
  for (const [source, line, message, expected, type] of PY) {
    it(`Python: ${source.split('\n')[line - 1].trim()}`, () => assert.match(said(python(source, line, message, type), source), expected));
  }

  const JS: [source: string, line: number, message: string, expected: RegExp][] = [
    ['let x = 1;\nconsole.log("a", x;', 2, 'missing ) after argument list', /abriu um \( e não fechou/i],
    ['let x = 1;\nif (x > 0 {\n  x = 2;\n}', 2, "Unexpected token '{'", /abriu um \( e não fechou/i],
    ['for (let i = 0; i < 3; i++ {\n}', 1, "Unexpected token '{'", /abriu um \( e não fechou/i],
    ['let x = [1, 2;', 1, "Unexpected token ';'", /abriu um \[ e não fechou/i],
    ['function f() {\n  return 1;\n\nf();\n', 5, 'Unexpected end of input', /acabou.*linha 1.*abriu.*\{/i],
    ['let s = "oi;', 1, 'Invalid or unexpected token', /aspas.*não.*fech/i],
    ['let 2x = 1;', 1, 'Invalid or unexpected token', /não pode começar com número/i],
    ['let x = 1;\nlet x = 2;', 2, "Identifier 'x' has already been declared", /x já foi criada.*sem o let/i],
    ['x = 1;\n}', 2, "Unexpected token '}'", /sobrando um \}/i],
    ['const x;', 1, 'Missing initializer in const declaration', /const.*precisa.*valor/i],
    ['let nome completo = 1;', 1, "Unexpected identifier 'completo'", /não pode ter espaço.*nomeCompleto/i],
    ['let class = 1;', 1, "Unexpected token 'class'", /class já é uma palavra da linguagem/i],
    ['if (true) {\n  let x = 1;\n} else x > 2 {\n}', 3, "Unexpected token '{'", /else if \(/],
    ['let x = 3 +;', 1, "Unexpected token ';'", /não entendeu/i],
  ];
  for (const [source, line, message, expected] of JS) {
    it(`JavaScript: ${(source.split('\n')[line - 1] || '(fim do arquivo)').trim()}`, () => assert.match(said(node(source, line, message), source), expected));
  }

  const JAVA: [source: string, message: string, expected: RegExp][] = [
    ['int x = 1', 'Syntax error, insert ";" to complete BlockStatements', /falta o ; no fim da linha/i],
    ['System.out.println("oi";', 'Syntax error, insert ")" to complete Expression', /abriu um \( e não fechou/i],
    ['}', 'Syntax error, insert "}" to complete ClassBody', /falta fechar.*\}/i],
    ['total = 3;', 'total cannot be resolved to a variable', /total não existe aqui.*int total/i],
    ['int x = "3";', 'Type mismatch: cannot convert from String to int', /guarda int.*String/i],
    ['String s = "oi;', 'String literal is not properly closed by a double-quote', /aspas.*não.*fech/i],
    ['int x = 2;', 'Duplicate local variable x', /x já foi criada/i],
    ['System.out.println(x);', 'The local variable x may not have been initialized', /x ainda não recebeu nenhum valor/i],
    ['Scanner s;', 'Scanner cannot be resolved to a type', /falta a linha import java\.util\.Scanner;/i],
    ['Strin s;', 'Strin cannot be resolved to a type', /Strin não existe.*String/i],
    ['dobro(2);', 'The method dobro(int) is undefined for the type Ola', /dobro não existe em Ola/i],
    ['int f() { }', 'This method must return a result of type int', /devolver int.*falta o return/i],
    ['foo bar', 'Syntax error on token "foo", delete this token', /não entendeu/i],
  ];
  for (const [source, message, expected] of JAVA) {
    it(`Java: ${message}`, () => assert.match(said(javaProblem('/p/A.java', 1, message), source), expected));
  }

  it('toda frase existe nos dois idiomas, e a mensagem original vai junto', () => {
    for (const [source, line, message, , type] of PY) {
      const p = python(source, line, message, type);
      assert.ok(p);
      const lines = source.split('\n');
      const [pt, en] = [explainSyntax(p, lines, 'pt'), explainSyntax(p, lines, 'en')];
      assert.notDeepEqual(pt.sentences, en.sentences);
      assert.equal(pt.sentences.length, en.sentences.length);
      assert.equal(pt.raw, `${type ?? 'SyntaxError'}: ${message}`);
      assert.equal(pt.line, line);
    }
  });
});

describe('erro de sintaxe: descobrir por que o programa não começou', () => {
  const checked: string[] = [];
  const check = (answer: string) => (file: string) => {
    checked.push(file);
    return Promise.resolve(answer);
  };

  it('Python diz tudo no próprio erro; o Node só diz a linha quando conferido', async () => {
    checked.length = 0;
    const py = await findProblem('  File "/p/a.py", line 2\n    x\nSyntaxError: invalid syntax\n', '/p/a.py', check(''));
    assert.equal(py?.line, 2);
    assert.deepEqual(checked, []);
    const js = await findProblem('Uncaught SyntaxError SyntaxError: missing ) after argument list\n    at wrapSafe', '/p/a.js', check('/p/a.js:3\nx(\n ^\n\nSyntaxError: missing ) after argument list\n'));
    assert.equal(js?.line, 3);
    assert.deepEqual(checked, ['/p/a.js']);
  });

  it('programa que terminou por outro motivo não é erro de sintaxe', async () => {
    assert.equal(await findProblem('', '/p/a.js', check('')), undefined);
    assert.equal(await findProblem('Uncaught Error Error: oi\n', '/p/a.js', check('')), undefined);
    // JSON.parse também lança SyntaxError, com o arquivo certo: a conferência não acha nada.
    assert.equal(await findProblem('Uncaught SyntaxError SyntaxError: Unexpected token\n', '/p/a.js', check('')), undefined);
  });

  it('o erro chega picado e fica fora da tela do programa', () => {
    const out = new ProgramOutput();
    assert.equal(out.add('stderr', '  File "/p/a.py", li'), false);
    out.add('stderr', 'ne 2\r\nSyntaxError: x');
    assert.equal(out.take(), undefined);
    assert.equal(out.errors, '  File "/p/a.py", line 2\nSyntaxError: x');
    out.clear();
    assert.equal(out.errors, '');
  });
});

describe('Java: o erro está em outro arquivo', () => {
  const error = (file: string, line: number, message = 'x') => ({ file, line, message });

  it('o que segura o programa: primeiro o próprio arquivo, depois a mesma pasta, na ordem das linhas', () => {
    const [own, near, near2, far] = [error('/p/Bom.java', 9), error('/p/Outro.java', 7), error('/p/Outro.java', 3), error('/q/Longe.java', 1)];
    assert.equal(blockingJava([far, near, own], '/p/Bom.java')?.line, 9);
    assert.equal(blockingJava([far, near, near2], '/p/Bom.java')?.line, 3);
    assert.equal(blockingJava([far], '/p/Bom.java')?.file, '/q/Longe.java');
    assert.equal(blockingJava([], '/p/Bom.java'), undefined);
    // No Windows, o editor e a extensão escrevem o mesmo caminho de dois jeitos.
    assert.equal(blockingJava([near, error('C:\\p\\Bom.java', 4)], 'c:\\p\\Bom.java')?.line, 4);
  });

  it('diz qual arquivo, qual linha e o que falta, e como rodar mesmo assim', () => {
    const problem = javaProblem('/p/Outro.java', 3, 'Syntax error, insert ";" to complete BlockStatements');
    const lines = ['class Outro {', '  void f() {', '    int x = 1', '  }', '}'];
    const pt = explainBlocked(problem, lines, '/p/Bom.java', 'pt');
    assert.equal(pt.title, 'O Java achou um erro em outro arquivo: Outro.java, linha 3.');
    assert.equal(pt.code, 'int x = 1');
    assert.deepEqual(pt.sentences, ['Falta o ; no fim da linha.', 'Se Bom.java não usa Outro.java, ele roda mesmo assim.']);
    assert.match(pt.fix ?? '', /Continue/);
    const en = explainBlocked(problem, lines, '/p/Bom.java', 'en');
    assert.equal(en.title, 'Java found an error in another file: Outro.java, line 3.');
    assert.match(en.fix ?? '', /Continue/);
  });

  it('erro do próprio arquivo que o painel não sabe explicar: sem dizer que é outro nem que roda', () => {
    const view = explainBlocked(javaProblem('/p/Bom.java', 1, 'The declared package "a" does not match the expected package ""'), ['package a;'], '/p/Bom.java', 'pt');
    assert.equal(view.title, 'O Java achou um erro na linha 1.');
    assert.equal(view.sentences.length, 1);
    assert.match(view.fix ?? '', /Continue/);
  });
});

describe('dois arquivos Java com o mesmo nome', () => {
  it('diz em que pasta está o da pessoa, em que pasta está o que abriu e o que fazer', () => {
    const pt = explainTwin('C:\\aulas\\aula1\\Main.java', 'c:/aulas/aula2/Main.java', 'pt');
    assert.equal(pt.title, 'Há dois arquivos Main.java, e o Java abriu o outro.');
    assert.deepEqual(pt.sentences, ['O seu está em aula1. O que abriu está em aula2.', 'O Java procura o programa pelo nome da classe, e o nome é o mesmo nos dois.']);
    assert.match(pt.fix ?? '', /Abra só a pasta aula1 .*Abrir Pasta/);
    assert.equal(pt.raw, 'c:/aulas/aula2/Main.java');
    const en = explainTwin('/aulas/aula1/Main.java', '/aulas/aula2/Main.java', 'en');
    assert.equal(en.title, 'There are two Main.java files, and Java opened the other one.');
    assert.match(en.fix ?? '', /Open only the aula1 folder/);
  });

  it('com a mesma pasta src nos dois, mostra o que muda no caminho', () => {
    const view = explainTwin('/aulas/aula1/src/Main.java', '/aulas/aula2/src/Main.java', 'pt');
    assert.equal(view.sentences[0], 'O seu está em aula1/src. O que abriu está em aula2/src.');
    assert.match(view.fix ?? '', /Abra só a pasta aula1 /);
    // Uma pasta dentro da outra: o nome da de dentro basta, e a de fora também tem nome.
    assert.equal(explainTwin('/aulas/Main.java', '/aulas/aula2/Main.java', 'pt').sentences[0], 'O seu está em aulas. O que abriu está em aulas/aula2.');
  });

  it('quando o Java não abre nenhum dos dois, não diz que abriu', () => {
    const pt = explainTwin('/aulas/aula1/Main.java', '/aulas/aula2/Main.java', 'pt', false);
    assert.equal(pt.title, 'Há dois arquivos Main.java, e o Java não sabe qual abrir.');
    assert.equal(pt.sentences[0], 'O seu está em aula1. O outro está em aula2.');
    assert.doesNotMatch(JSON.stringify(explainTwin('/aulas/aula1/Main.java', '/aulas/aula2/Main.java', 'en', false)), /opened/);
  });

  it('o editor parado numa pergunta: explica sem afirmar que ela apareceu', () => {
    const pt = explainWaiting('/p/Main.java', 'pt');
    assert.equal(pt.title, 'O programa ainda não abriu.');
    assert.match(pt.sentences[0], /^Se o editor perguntou "Build failed, do you want to continue\?"/);
    assert.match(pt.fix ?? '', /Continue/);
    assert.equal(pt.raw, '');
    assert.match(explainWaiting('/p/Main.java', 'en').sentences[0], /^If the editor asked/);
  });
});

describe('painel: o programa que não começou', () => {
  const problem = { file: '/p/a.py', line: 2, code: 'print("oi"', title: 'O programa não começou: há um erro na linha 2.', sentences: ['Você abriu um ( e não fechou.'], raw: "SyntaxError: '(' was never closed" };
  const text = (doc: Document, id: string) => doc.getElementById(id)?.textContent?.trim();

  it('mostra a linha, o que falta e a mensagem original, e o botão de rodar continua', () => {
    const { doc, post, errors } = openPanel();
    post({ type: 'controls', run: 'a.py', live: false, playing: false });
    post({ type: 'broken', problem });
    assert.equal(visible(doc, 'broken'), true);
    assert.equal(text(doc, 'broken-title'), problem.title);
    assert.match(text(doc, 'broken-code') ?? '', /2\s*print\("oi"/);
    assert.deepEqual(texts(doc, '#broken-text li'), problem.sentences);
    assert.equal(text(doc, 'broken-raw'), problem.raw);
    assert.equal(visible(doc, 'run-first'), true);
    assert.equal(doc.getElementById('broken')?.getAttribute('role'), 'alert');
    assert.deepEqual(errors, []);
  });

  it('o que fazer muda quando o erro é de outro arquivo, e volta ao normal no erro seguinte', () => {
    const { doc, post } = openPanel();
    const usual = text(doc, 'broken-fix');
    assert.ok(usual);
    post({ type: 'broken', problem: { ...problem, fix: 'Escolha Continue na pergunta do editor.' } });
    assert.equal(text(doc, 'broken-fix'), 'Escolha Continue na pergunta do editor.');
    post({ type: 'broken', problem });
    assert.equal(text(doc, 'broken-fix'), usual);
  });

  it('some quando o programa começa', () => {
    const { doc, post, stop } = openPanel();
    post({ type: 'broken', problem });
    post({ type: 'reset' });
    assert.equal(visible(doc, 'broken'), false);
    post({ type: 'broken', problem });
    stop({ line: 1, file: '/p/a.py', arrays: [], pointers: [] });
    assert.equal(visible(doc, 'broken'), false);
  });
});

describe('= no lugar de ==, onde roda sem erro', () => {
  const snap = (line: number, over: Partial<Snapshot> = {}): Snapshot => ({ line, file: '/p/a.js', arrays: [], pointers: [], ...over });
  const note = (code: string, file = '/p/a.js') => {
    const h = new History();
    // O primeiro passo só apresenta o programa.
    h.push({ ...snap(1), file });
    h.push({ ...snap(2, { code }), file });
    const step = h.current();
    assert.ok(step);
    return makeFrame(step).explanation.join(' ');
  };

  it('avisa que o if guarda em vez de comparar', () => {
    assert.match(note('if (x = 2) {'), /guarda 2 em x.*x === 2/);
    assert.match(note("} else if (nome = 'Ana') {"), /guarda 'Ana' em nome.*nome === 'Ana'/);
    assert.match(note('if (ok = true) {', '/p/A.java'), /guarda true em ok.*ok == true/);
    assert.match(note('while (n = 0)', '/p/a.c'), /guarda 0 em n.*n == 0/);
  });

  it('comparação de verdade e o jeito do C de ler e testar ficam quietos', () => {
    for (const code of ['if (x == 2) {', 'if (x === 2) {', 'if (x <= 2) {', 'if (x >= 2) {', 'if (x != 2) {', 'while ((c = getchar()) != EOF)', 'if (p = malloc(4))', 'for (int i = 0; i < 3; i++) {']) assert.doesNotMatch(note(code, '/p/a.c'), /guarda .* em /, code);
  });
});
