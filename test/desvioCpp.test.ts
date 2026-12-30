import * as assert from 'node:assert/strict';
import { detourTo } from '../src/model/detour';
import { walk, type Call, type Stop } from './gdbMemoria';

/*
 * C++: v.push_back({"Ana", 20}) cria valores temporários, e o gcc marca com a linha do } da função o código que cuida deles. O
 * F10 passa por essa linha no meio do comando, no gdb e no CodeLLDB. No fim, o que destrói um array de objetos leva a linha
 * em que ele foi criado. Paradas gravadas com o gcc 16.2.
 */

const LONGE = 'O debugger mostra a linha';
const temporarios = (line: number) => `${LONGE} ${line}, mas o programa não chegou ao fim da função: o C++ só está cuidando de valores temporários.`;
const volta = (line: number) => `A linha ${line} ainda não terminou: o programa parou no meio dela.`;
const FIM = 'A função já fez tudo o que tinha para fazer: antes de sair, o C++ destrói as variáveis dela.';

describe('C++: o } no meio de um comando', () => {
  const cpp = `struct Aluno {
  std::string nome;
  int idade;
};
int main() {
  int n = 1;
  std::vector<Aluno> v;
  v.push_back({"Ana", 20});
  int m = n + 1;
  return 0;
}
`;
  const main = (line: number, m = '32759'): Stop => [[{ fn: 'main', line, vars: { n: ['int', line === 6 ? '16' : '1'], m: ['int', m] } }]];

  it('não é o fim da função, e o que vem depois ainda não existe', async () => {
    const { frames, snapshots } = await walk(cpp, [main(6), main(7), main(11), main(8), main(11), main(8), main(9), main(10, '2'), main(11, '2')], { file: '/c/a.cpp' });
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), [
      'n foi criada valendo 1.',
      temporarios(11),
      'Nada mudou neste passo.',
      temporarios(11),
      volta(8),
      'A linha 8 terminou.',
      'm foi criada valendo 2.',
      'O return encerra a função aqui.',
    ]);
    // O painel continua na linha em que o programa está.
    assert.deepEqual(snapshots.map((s) => s.line), [6, 7, 7, 8, 8, 8, 9, 10, 11]);
    assert.deepEqual(snapshots[2].pointers, [{ name: 'n', value: 1 }]);
    assert.deepEqual(snapshots.map((s) => s.ends), [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, true]);
  });

  it('o que o comando mudou aparece no meio dele', async () => {
    const at = (line: number, n: string): Stop => [[{ fn: 'main', line, vars: { n: ['int', n] } }]];
    const { frames } = await walk(cpp.replace('std::vector<Aluno> v;', 'n = conta({"Ana", 20});'), [at(7, '1'), at(11, '1'), at(7, '1'), at(11, '5'), at(7, '5'), at(8, '5')], { file: '/c/a.cpp' });
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), [temporarios(11), volta(7), `n mudou de 1 para 5. ${temporarios(11)}`, volta(7), 'A linha 7 terminou.']);
  });

  it('no corpo de um laço, a volta continua sendo contada', async () => {
    const laco = `int main() {
  std::vector<Aluno> v;
  for (int i = 0; i < 2; i++)
    v.push_back({"Ana", i});
  return 0;
}
`;
    const at = (line: number, i: string): Stop => [[{ fn: 'main', line, vars: { i: ['int', i] } }]];
    const { frames, snapshots } = await walk(laco, [at(2, '7'), at(3, '7'), at(6, '0'), at(4, '0'), at(6, '0'), at(4, '0'), at(3, '0'), at(6, '1'), at(4, '1'), at(6, '1'), at(4, '1'), at(3, '1'), at(5, '2')], { file: '/c/a.cpp' });
    const story = frames.slice(1).map((f) => f.explanation.join(' '));
    assert.equal(story[1], temporarios(6));
    assert.deepEqual(snapshots[2].pointers, []);
    assert.equal(story[2], 'i foi criada valendo 0. A condição do laço na linha 3 é verdadeira: o programa entra no corpo do laço.');
    assert.equal(story[4], volta(4));
    assert.match(story[5], /^Fim de uma volta do laço: o programa voltou para a linha 3\./);
    assert.equal(story[7], 'A condição do laço na linha 3 é verdadeira: o programa entra no corpo do laço.');
    assert.deepEqual(frames.map((f) => f.loopsEnded), [...Array(12).fill([]), [{ line: 3, rounds: 2 }]]);
  });

  it('a condição da linha de antes não é contada nem dita de novo', async () => {
    const c = `int main() {
  int v[2] = {4, 1};
  std::vector<Aluno> t;
  if (v[0] > 3)
    t.push_back({"Ana", 20});
  return 0;
}
`;
    const at = (line: number): Stop => [[{ fn: 'main', line, vars: { v: ['int [2]', '4,1'] } }], { ask: { '(v[0] > 3)': ['bool', 'true'] } }];
    const { frames } = await walk(c, [at(3), at(4), at(7), at(5), at(7), at(5), at(6)], { file: '/c/a.cpp' });
    assert.match(frames[1].explanation.join(' '), /A condição da linha 4 vai dar verdadeiro: o programa vai entrar no if\.$/);
    assert.deepEqual(frames.slice(2).map((f) => f.explanation.join(' ')), [temporarios(7), 'A condição da linha 4 foi verdadeira: o programa entrou no if.', temporarios(7), volta(5), 'A linha 5 terminou.']);
    assert.deepEqual(frames.map((f) => f.stats.comparisons), [0, 1, 1, 1, 1, 1, 1]);
    assert.deepEqual(frames.map((f) => f.prediction?.kind), [undefined, 'enter', undefined, undefined, undefined, undefined, undefined]);
  });

  it('num método de uma linha só, é a mesma chamada', async () => {
    const metodo = `struct Turma {
  std::vector<Aluno> alunos;
  void matricula(int idade) {
    alunos.push_back({"Ana", idade});
  }
};
int main() {
  Turma t;
  t.matricula(20);
  return 0;
}
`;
    const quem: Call = { fn: 'main', line: 9, vars: {} };
    const at = (line: number): Stop => [[{ fn: 'Turma::matricula', line, vars: { idade: ['int', '20'] } }, quem]];
    const { frames } = await walk(metodo, [[[quem]], at(4), at(5), at(4), at(5), at(4), at(5), [[{ ...quem, line: 10 }]]], { file: '/c/a.cpp' });
    assert.deepEqual(frames.slice(2).map((f) => f.explanation.join(' ')), [
      'Nada mudou neste passo.',
      volta(4),
      'Nada mudou neste passo.',
      volta(4),
      'Nada mudou neste passo.',
      'Turma::matricula terminou. A chamada de main continua de onde parou.',
    ]);
  });

  it('outra chamada da mesma função continua sendo outra', async () => {
    const c = 'int dobro(int x) {\n  int y = x * 2;\n  return y;\n}\nint main(void) {\n  int s = dobro(1) + dobro(2);\n  return s;\n}\n';
    const at = (line: number, x: string, y: string): Stop => [[{ fn: 'dobro', line, vars: { x: ['int', x], y: ['int', y] } }, { fn: 'main', line: 6, vars: {} }]];
    const { frames } = await walk(c, [at(2, '1', '0'), at(3, '1', '2'), at(4, '1', '2'), at(2, '2', '2')]);
    assert.deepEqual(frames[3].explanation, ['dobro terminou. O programa entrou nela de novo, agora com x = 2.']);
  });

  it('em inglês', async () => {
    const { frames } = await walk(cpp, [main(7), main(11), main(8), main(11), main(8), main(9)], { file: '/c/a.cpp', language: 'en' });
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), [
      'The debugger shows line 11, but the program has not reached the end of the function: C++ is only taking care of temporary values.',
      'Nothing changed in this step.',
      'The debugger shows line 11, but the program has not reached the end of the function: C++ is only taking care of temporary values.',
      'Line 8 is not finished yet: the program stopped in the middle of it.',
      'Line 8 finished.',
    ]);
  });
});

describe('C++: as variáveis destruídas no fim', () => {
  const cpp = `int main() {
  Aluno a[2] = {{"Ana", 1}, {"Bia", 2}};
  int n = 5;
  return 0;
}
`;
  const at = (line: number, n = '5'): Stop => [[{ fn: 'main', line, vars: { n: ['int', n] } }]];

  it('depois do return, a linha do array não é outra chamada', async () => {
    const { frames, snapshots } = await walk(cpp, [at(3, '0'), at(4), at(2), at(5, '9'), at(2, '9'), at(5, '9')], { file: '/c/a.cpp' });
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), ['n foi criada valendo 5.', FIM, FIM, FIM, FIM]);
    // O que se lê ali já foi destruído: ficam os valores do return.
    assert.deepEqual(snapshots.slice(1).map((s) => [s.line, s.pointers[0].value]), Array(5).fill([4, 5]));
  });

  it('sem return, o programa volta do }', async () => {
    const { frames } = await walk(cpp.replace('  return 0;\n', '  n++;\n'), [at(4), at(5, '6'), at(2, '6'), at(5, '0')], { file: '/c/a.cpp' });
    assert.deepEqual(frames.slice(1).map((f) => f.explanation.join(' ')), ['n avançou de 5 para 6.', FIM, FIM]);
  });
});

describe('dá para chegar ao } direto desta linha?', () => {
  /** A linha marcada com >: de onde o programa sai para o } da função. */
  const from = (body: string) => {
    const lines = ['void f(int n) {', ...body.split('\n'), '}'];
    const line = lines.findIndex((l) => l.startsWith('>')) + 1;
    return detourTo(lines.map((l) => l.replace(/^>/, ' ')).join('\n'), lines.length, { line, code: lines[line - 1].slice(1).trim() });
  };

  const goes: Record<string, string> = {
    'o último comando': '  int x = 1;\n>  usa(x);',
    'o return no meio': '>  if (n) return;\n  usa(n);',
    'o return num bloco': '  if (n) {\n>    return;\n  }\n  usa(n);',
    'o último de um if': '  if (n) {\n>    usa(n);\n  } else {\n    usa(2);\n  }',
    'o último do else if': '  if (n > 1) {\n    usa(1);\n  } else if (n) {\n>    usa(n);\n  } else\n    usa(2);',
    'o if falso no fim': '>  if (n)\n    usa(n);',
    'o laço que acabou': '  int x = 0;\n>  for (int i = 0; i < n; i++)\n    x += i;',
    'o while de baixo': '  do {\n    n--;\n>  } while (n);',
    'o break do último switch': '  switch (n) {\n    case 1:\n      usa(1);\n>      break;\n    default:\n      usa(2);\n  }',
    'o break do último laço': '  while (n) {\n    if (n == 3)\n>      break;\n    n--;\n  }',
    'só há declaração sem valor depois': '>  usa(n);\n  int x;\n  using namespace std;',
    'laço de uma linha': '>  while (n) n--;',
    'dentro do catch, no fim': '  try {\n    usa(n);\n  } catch (int e) {\n>    usa(e);\n  }',
  };
  for (const [name, body] of Object.entries(goes)) it(`sim: ${name}`, () => assert.equal(from(body), undefined));

  const stays: Record<string, string> = {
    'há outro comando depois': '>  usa(n);\n  usa(2);',
    'há um return depois': '>  usa(n);\n  return;',
    'há uma variável com construtor depois': '>  usa(n);\n  std::string s;',
    'o corpo de um laço volta para o cabeçalho': '  for (int i = 0; i < n; i++)\n>    usa(i);',
    'o corpo de um do volta para o while': '  do {\n>    usa(n);\n  } while (n--);',
    'há outro comando no mesmo bloco': '  if (n) {\n>    usa(n);\n    usa(2);\n  }',
    'há outro comando depois do if': '  if (n) {\n>    usa(n);\n  }\n  usa(2);',
    'o break sai do laço, e ainda há o que rodar': '  while (n) {\n>    break;\n  }\n  usa(2);',
    'o continue volta para o cabeçalho': '  while (n--) {\n    if (n == 3)\n>      continue;\n    usa(n);\n  }',
    'o comando ocupa duas linhas, e há outro depois': '>  usa(n,\n      2);\n  usa(3);',
  };
  for (const [name, body] of Object.entries(stays)) it(`não: ${name}`, () => assert.equal(from(body), 'command'));

  it('a função de uma linha só não tem meio', () => {
    assert.equal(detourTo('int f(int n) { return n; }\nint main() {\n  f(1);\n  return 0;\n}\n', 1, { line: 1, code: 'int f(int n) { return n; }' }), undefined);
  });
});
