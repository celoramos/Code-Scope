import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { explainJavac, javacProblem } from '../src/model/javacErrors';

/*
 * O plugin JetBrains compila o arquivo aberto com o javac antes de rodar. As saídas são as do javac de
 * verdade (JDK 21 e 25), para os erros de quem está começando.
 */

interface Case {
  source: string;
  jdk21: string;
  jdk25?: string;
}
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'javac', 'erros.json'), 'utf8')) as Record<string, Case>;
const FILE = 'C:/aula/A.java';

const said = (name: string, language: 'pt' | 'en', jdk: 'jdk21' | 'jdk25' = 'jdk21') => {
  const { source, ...output } = cases[name];
  const problem = javacProblem(output[jdk] ?? output.jdk21, FILE);
  assert.ok(problem, name);
  return explainJavac(problem, source.split('\n'), FILE, language);
};

const EXPECTED: [name: string, line: number, pt: RegExp][] = [
  ['semicolon', 3, /Falta o ; no fim/],
  ['paren', 3, /abriu um \( e não fechou/],
  ['parenif', 4, /abriu um \( e não fechou/],
  ['chave', 7, /Falta fechar um bloco: coloque o }/],
  ['chaveExtra', 5, /fora de uma função.*}/],
  ['texto', 3, /texto começou com aspas/],
  ['aspasSimples', 3, /aspas duplas/],
  ['nome', 4, /^idad não existe aqui/],
  ['tipo', 3, /guarda int, e o valor é String/],
  ['tipo2', 3, /guarda int, e o valor é double/],
  ['tipo3', 3, /guarda String, e o valor é int/],
  ['tipo4', 3, /guarda boolean, e o valor é int/],
  ['semvalor', 4, /x ainda não recebeu nenhum valor/],
  ['import', 3, /import java\.util\.Scanner;/],
  ['string', 3, /string não existe.*String\?/],
  ['metodo', 3, /printn não existe em PrintStream/],
  ['metodo2', 4, /tamanho não existe em String/],
  ['length', 4, /length\(\)/],
  ['args', 3, /soma.*\(int, int\).*\(int\)/],
  ['args2', 3, /guarda int, e o valor é String/],
  ['ret', 9, /promete devolver um valor, mas falta o return/],
  ['retvoid', 6, /void/],
  ['dup', 4, /x já foi criada antes.*sem o tipo/],
  ['cond', 4, /para comparar.*==/i],
  ['cond2', 4, /sim ou não/],
  ['eqtexto', 4, /== não funciona entre String e int/],
  ['elsesem', 4, /else não tem um if/],
  ['constante', 4, /x é final/],
  ['inalcancavel', 5, /nunca chega nesta linha/],
  ['unreach2', 7, /nunca chega nesta linha/],
  ['estatico', 3, /static.*ola/],
  ['nomenum', 3, /não pode começar com número/],
  ['espaco', 3, /não pode ter espaço.*nomeCompleto/],
  ['curva', 3, /aspas retas/],
  ['breakfora', 3, /break só funciona dentro de um laço.*chaves/],
  ['classe', 1, /B\.java/],
  ['semclasse', 4, /array.*length.*sem parênteses/],
  ['vetor', 4, /array.*length.*sem parênteses/],
  ['naostmt', 4, /guarde o resultado/i],
  ['excecao', 3, /throws InterruptedException/],
  ['char', 3, /aspas duplas/],
  ['fora', 2, /fora de uma função/],
  ['emgrande', 3, /grande demais.*long/],
  ['forvirg', 3, /for \(int i = 0; i < 3; i\+\+\)/],
  ['palavra', 3, /class já é uma palavra da linguagem/],
  ['semtipo', 3, /^x não existe aqui/],
  ['semtipometodo', 5, /void/],
  ['elseif', 5, /else if \(/],
  ['generic', 3, /Integer no lugar de int/],
  ['retorno', 3, /não devolve/],
  ['pacote', 3, /java\.utl não existe/],
  ['deref', 4, /int é um valor simples/],
  ['strsub', 3, /- não funciona entre String e String/],
];

describe('erros do javac, em palavras simples', () => {
  it('toda saída gravada tem uma explicação conferida', () => {
    assert.deepEqual(EXPECTED.map(([name]) => name).sort(), Object.keys(cases).sort());
  });

  for (const [name, line, pt] of EXPECTED) {
    it(name, () => {
      for (const jdk of ['jdk21', 'jdk25'] as const) {
        const view = said(name, 'pt', jdk);
        assert.equal(view.line, line);
        assert.match(view.sentences[0], pt);
        assert.match(view.raw, /^javac: /);
        assert.match(view.title, new RegExp(`linha ${line}\\.`));
        assert.equal(view.code, cases[name].source.split('\n')[line - 1].trim());
      }
      const en = said(name, 'en');
      assert.doesNotMatch(en.sentences[0], /undefined|[ãçõáéíóú]/, en.sentences[0]);
      assert.notEqual(en.sentences[0], said(name, 'pt').sentences[0]);
    });
  }

  it('a mensagem original vem inteira, com o símbolo que o javac não achou', () => {
    assert.equal(said('nome', 'pt').raw, 'javac: cannot find symbol; symbol: variable idad; location: class A');
  });

  it('erro em outro arquivo: diz qual é', () => {
    const output = 'C:\\aula\\No.java:3: error: \';\' expected\n    int x = 5\n             ^\n1 error\n';
    const problem = javacProblem(output, FILE);
    assert.ok(problem);
    assert.equal(problem.file, 'C:\\aula\\No.java');
    const view = explainJavac(problem, ['class No {', '', '    int x = 5', '}'], FILE, 'pt');
    assert.equal(view.title, 'O Java achou um erro em outro arquivo: No.java, linha 3.');
    assert.match(view.sentences[0], /Falta o ;/);
  });

  it('com erros nos dois arquivos, vale o do arquivo aberto', () => {
    const output = `C:/aula/No.java:3: error: ';' expected\n  x\n  ^\n${FILE}:7: error: ';' expected\n  y\n  ^\n2 errors\n`;
    assert.equal(javacProblem(output, 'c:\\aula\\A.java')?.line, 7);
  });

  it('aviso não é erro, e saída sem erro não vira explicação', () => {
    const warning = `${FILE}:3: warning: [removal] stop() in Thread has been deprecated and marked for removal\n        t.stop();\n         ^\n1 warning\n`;
    assert.equal(javacProblem(warning, FILE), undefined);
    assert.equal(javacProblem('', FILE), undefined);
    assert.equal(javacProblem(`${warning}${FILE}:5: error: ';' expected\n x\n ^\n`, FILE)?.line, 5);
  });

  it('uma mensagem que não se conhece não chuta', () => {
    const problem = javacProblem(`${FILE}:3: error: some brand new message\n x\n ^\n1 error\n`, FILE);
    assert.ok(problem);
    assert.match(explainJavac(problem, ['a', 'b', 'c'], FILE, 'pt').sentences[0], /não entendeu esta linha/);
  });
});
