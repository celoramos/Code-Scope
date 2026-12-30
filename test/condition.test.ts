import * as assert from 'node:assert/strict';
import { evaluateCondition } from '../src/debug/conditionEval';
import type { Session } from '../src/debug/dapCollector';
import { combine, explainCondition, isSafe, parseCondition, substitute } from '../src/model/condition';
import type { Snapshot } from '../src/model/snapshot';

const busca: Snapshot = {
  file: 'BuscaLinear.java',
  line: 9,
  code: 'if (valores[i] == alvo) {',
  arrays: [{ name: 'valores', values: ['12', '7', '3', '25'], length: 4 }],
  pointers: [
    { name: 'i', value: 3 },
    { name: 'alvo', value: 25 },
    { name: 'n', value: 4 },
  ],
};

describe('condições', () => {
  it('acha a condição do if, do while, do else if e do meio do for', () => {
    assert.equal(parseCondition('if (valores[i] == alvo) {', 'c')?.text, 'valores[i] == alvo');
    assert.equal(parseCondition('} else if (ordenado[meio] < alvo) {', 'c')?.text, 'ordenado[meio] < alvo');
    assert.equal(parseCondition('while (atual != null) {', 'c')?.text, 'atual != null');
    assert.equal(parseCondition('for (int i = 0; i < numeros.length - 1; i++) {', 'c')?.text, 'i < numeros.length - 1');
    assert.equal(parseCondition('for (int v : valores) {', 'c'), undefined);
    assert.equal(parseCondition('elif ordenado[meio] < alvo:', 'python')?.keyword, 'elif');
    assert.equal(parseCondition('if i == 3: raise ValueError("a: b")', 'python')?.text, 'i == 3');
    assert.equal(parseCondition('while v[a:b] and d[":"]: # nota: fim', 'python')?.text, 'v[a:b] and d[":"]');
    assert.equal(parseCondition('if(a > b):', 'python')?.text, '(a > b)');
    assert.equal(parseCondition('if m := busca(x): usa(m)', 'python')?.text, 'm := busca(x)');
    assert.equal(parseCondition('for i in range(10):', 'python'), undefined);
    assert.equal(parseCondition('soma = soma + 1;', 'c'), undefined);
  });

  it('quebra em && e ||, e em and e or no Python, fora de parênteses', () => {
    assert.deepEqual(parseCondition('while (i < n && (a || b)) {', 'c'), {
      keyword: 'while',
      text: 'i < n && (a || b)',
      parts: ['i < n', 'a || b'],
      ops: ['&&'],
    });
    assert.deepEqual(parseCondition('if inicio <= fim and not achou:', 'python')?.parts, ['inicio <= fim', 'not achou']);
  });

  it('só avalia o que não muda nada no programa', () => {
    assert.ok(isSafe('i < n'));
    assert.ok(isSafe('valores[i] == alvo'));
    assert.ok(isSafe('palavra.equals("sol")'));
    assert.ok(isSafe('len(fila) > 0'));
    assert.ok(!isSafe('i++ < n'));
    assert.ok(!isSafe('(x = 3) > 0'));
    assert.ok(!isSafe('lista.remove(0) != null'));
    assert.ok(!isSafe('pegar(i) > 0'));
  });

  // Cada parte é avaliada dentro do programa: a que muda algo rodaria duas vezes, uma no painel e outra na linha.
  const insegura = (motivo: string, partes: string[]) =>
    it(`não avalia ${motivo}`, () => {
      assert.deepEqual(partes.filter((p) => isSafe(p)), []);
    });
  insegura('atribuição com deslocamento', ['n >>= 1', 'n <<= 1', 'n >>>= 1', '(bits >>= 1) != 0']);
  insegura('função com nome terminado em letra acentuada', ['lê()', 'lê() > 0', 'há(x)', 'fila.avançará()', 'próximo_é (i)']);
  insegura('chamada sem nome antes do parêntese', ['acoes[i]()', '(*compara)(a, b) > 0', '(a || b)(x)', 'acao?.()', 'fila.OfType<int>()', 'proximo<int>(x) > 0', 'novo<Mapa<int, int>>(x) > 0', 'consome(char)', 'consome(char)(x)']);
  insegura('chamada escondida num texto interpolado', ['x === `${fila.shift()}`', 'x === `${a}${fila.shift({})}`', 'x == f"{fila.pop()}"', "x == rf'{fila.pop()}'", 'x == $"{fila.Dequeue()}"', 'x == $@"{fila.Dequeue()}"', 'consome`x` > 0']);
  insegura('get() sem argumento, que na Queue do Python tira o item e espera por um', ['fila.get() > 3', 'fila.get( ) is not None']);
  insegura('delete', ['delete mapa[chave]']);

  it('continua avaliando comparação, conta, conversão e texto parecido com chamada', () => {
    const seguras = [
      'a >= b', 'a <= b', 'a === b', 'a !== b', 'a != b', '(n >> 1) >= 1', '1 << k <= n', 'n & (1 << i)',
      '(a + b) > (c + d)', '!(a > b)', '(a < b || c > (d))', '(double)(soma) / n >= 7', '(unsigned long)(x) > 3', 'i < (n)',
      'números[posição] == máximo', 'índices.includes(posição)', 'mapa.get(chave) > 1', 'grau.get(v, 0) == 0',
      'texto == "lê()"', "texto == 'n >>= 1'", 'texto == `fila.shift()`', 'chave === `${x},${y}`', 'nome == f"{prefixo}1"', 'visitados.has(`${x},${y}`)',
    ];
    assert.deepEqual(seguras.filter((p) => !isSafe(p)), []);
  });

  it('troca os nomes pelos valores do passo', () => {
    assert.equal(substitute('valores[i] == alvo', busca), '25 == 25');
    assert.equal(substitute('i < valores.length - 1', busca), '3 < 4 - 1');
    assert.equal(substitute('outra > 0', busca), undefined);
  });

  it('tamanho de uma linha da matriz vira o número, não o texto da linha', () => {
    const grade: Snapshot = {
      file: 'Matriz.java',
      line: 10,
      arrays: [
        {
          name: 'grade',
          values: ['[1, 2, 3]', '[4, 5]'],
          length: 2,
          rows: [
            { name: 'grade[0]', values: ['1', '2', '3'], length: 3 },
            { name: 'grade[1]', values: ['4', '5'], length: 2 },
          ],
        },
      ],
      pointers: [
        { name: 'i', value: 1 },
        { name: 'j', value: 0 },
      ],
    };
    assert.equal(substitute('j < grade[i].length', grade), '0 < 2');
    assert.equal(substitute('j < len(grade[i])', grade), '0 < 2');
    assert.equal(substitute('j < grade[0].size()', grade), '0 < 3');
  });

  describe('o caminho até um campo ou uma posição vira o valor que está no fim dele', () => {
    const turma = (file: string): Snapshot => ({
      file,
      line: 1,
      arrays: [
        { name: 'alunos', values: ['Aluno (Ana)', 'Aluno (Bia)', 'null'], length: 3, refs: ['@1', '@2', null] },
        { name: 'notas', values: ['100', '200', '300'], length: 3 },
        {
          name: 'grade',
          values: ['[1, 2, 3]', '[4, 5]'],
          length: 2,
          rows: [
            { name: 'grade[0]', values: ['1', '2', '3'], length: 3 },
            { name: 'grade[1]', values: ['4', '5'], length: 2 },
          ],
        },
      ],
      pointers: [
        { name: 'i', value: 1 },
        { name: 'j', value: 0 },
      ],
      scalars: [
        { name: 'maior', value: '7.5' },
        { name: 'nome', value: '"Bia"' },
      ],
      heap: [
        { id: '@1', type: 'Aluno', fields: [{ name: 'nome', value: '"Ana"' }, { name: 'nota', value: '7.5' }, { name: 'notas', value: '[1, 2, 3]' }] },
        { id: '@2', type: 'Aluno', fields: [{ name: 'nome', value: '"Bia"' }, { name: 'nota', value: '9.0' }, { name: 'notas', value: '[4, 5, 6, …]' }, { name: 'dupla', value: 'Aluno', ref: '@1' }] },
      ],
      refs: [
        { name: 'c', ref: '@1' },
        { name: 'this', ref: '@2' },
        { name: 'self', ref: '@2' },
      ],
    });
    const values = (file: string, part: string) => substitute(part, turma(file));

    it('o campo do objeto que está numa posição', () => {
      assert.equal(values('A.java', 'alunos[i].nota > maior'), '9.0 > 7.5');
      assert.equal(values('a.py', 'alunos[i].nota > alunos[i - 1].nota'), '9.0 > 7.5');
      assert.equal(values('a.cpp', 'alunos[i]->nota > maior'), '9.0 > 7.5');
      assert.equal(values('a.js', 'alunos[i]?.dupla.nome === nome'), '"Ana" === "Bia"');
      assert.equal(values('A.cs', 'alunos[2] != null && alunos[2].nota > maior'), 'null != null && null.nota > 7.5');
    });

    it('o método chama pelo nome de quem está na posição, e o do texto, pelo texto', () => {
      assert.equal(values('A.java', 'alunos[i].getNota() > maior'), 'Aluno (Bia).getNota() > 7.5');
      assert.equal(values('A.java', 'alunos[i].nota() > maior'), 'Aluno (Bia).nota() > 7.5');
      assert.equal(values('A.java', 'alunos[i].nome.equals("Bia")'), '"Bia".equals("Bia")');
    });

    it('a posição da matriz', () => {
      assert.equal(values('A.java', 'grade[i][j] > maior'), '4 > 7.5');
      assert.equal(values('a.py', 'grade[i][j] == grade[j][i]'), '4 == 2');
    });

    it('a posição do array que mora no objeto, mesmo com uma variável de mesmo nome', () => {
      assert.equal(values('A.java', 'c.notas[i] > maior'), '2 > 7.5');
      assert.equal(values('A.java', 'this.notas[j] > notas[j]'), '4 > 100');
      assert.equal(values('a.rb', '@notas[j] > maior'), '4 > 7.5');
      // O que o painel não leu fica como está escrito.
      assert.equal(values('A.java', 'this.notas[i + 2] > maior'), 'this.notas[1 + 2] > 7.5');
      assert.equal(values('A.java', 'outro.notas[i] > maior'), 'outro.notas[1] > 7.5');
      assert.equal(values('A.java', 'i < outro.notas.length'), '1 < outro.notas.length');
      assert.equal(values('A.java', 'i < c.notas.length'), '1 < 3');
      assert.equal(values('A.java', 'i < this.notas.length'), '1 < [4, 5, 6, …].length');
    });

    it('a letra de um texto', () => {
      assert.equal(values('a.py', "nome[i] == 'i'"), "'i' == 'i'");
      assert.equal(values('a.c', "alunos[i].nome[3] == 0"), "'\\0' == 0");
    });

    it('o campo privado do JavaScript e a função com nome de variável', () => {
      const s = turma('a.js');
      s.heap?.[1].fields.push({ name: '#saldo', value: '30' });
      s.scalars?.push({ name: 'saldo', value: '2.5' });
      assert.equal(substitute('this.#saldo > saldo', s), '30 > 2.5');
      assert.equal(substitute('saldo(j) > saldo', s), 'saldo(0) > 2.5');
    });

    it('o que está entre aspas não é código', () => {
      assert.equal(values('A.java', 'nome.equals("notas[0]")'), '"Bia".equals("notas[0]")');
    });
  });

  it('nome dentro de texto entre aspas continua como está', () => {
    const s: Snapshot = { file: 'a.js', line: 1, arrays: [], pointers: [], scalars: [{ name: 'nome', value: '"ana"' }] };
    assert.equal(substitute('nome == "nome"', s), '"ana" == "nome"');
    assert.equal(substitute("nome == 'it\\'s nome'", s), "\"ana\" == 'it\\'s nome'");
    assert.equal(substitute('nome == `nome`', s), '"ana" == `nome`');
  });

  it('junta como a linguagem: && antes de ||', () => {
    assert.equal(combine([true, false], ['&&']), false);
    assert.equal(combine([false, true], ['||']), true);
    assert.equal(combine([false, undefined, true], ['&&', '||']), true);
    assert.equal(combine([true, undefined], ['&&']), undefined);
  });

  it('não pergunta nada ao programa quando a condição muda uma variável', async () => {
    const asked: string[] = [];
    const session: Session = {
      async customRequest(_command: string, args?: any) {
        asked.push(args.expression);
        return { result: 'true' };
      },
    };
    const info = await evaluateCondition(session, 1, parseCondition('while (n >>= 1) {', 'c')!, busca);
    assert.deepEqual(asked, []);
    assert.equal(info.result, undefined);
  });

  it('respeita o curto-circuito: arr[i] não é perguntado quando i < n já deu falso', async () => {
    const asked: string[] = [];
    const session: Session = {
      async customRequest(command: string, args?: any) {
        assert.equal(command, 'evaluate');
        asked.push(args.expression);
        return { result: args.expression === 'i < n' ? 'false' : 'true' };
      },
    };
    const parsed = parseCondition('while (i < n && valores[i] != alvo) {', 'c')!;
    const info = await evaluateCondition(session, 1, parsed, busca);
    assert.deepEqual(asked, ['i < n']);
    assert.equal(info.result, false);
    assert.equal(info.parts[1].skipped, true);
    assert.deepEqual(explainCondition(info, 'pt'), [
      'A condição da linha 9 vai dar falso: o laço termina.',
      'Como i < n deu falso, o resto da condição nem é testado: o resultado já está decidido.',
    ]);
  });
});
