import * as assert from 'node:assert/strict';
import { genericAdapter } from '../src/debug/adapters';
import { classifyError, explainError, explainHandled } from '../src/model/errors';
import { explainFlow } from '../src/model/flow';
import { makeFrame } from '../src/model/frame';
import { walkedBy } from '../src/model/graph';
import type { Snapshot } from '../src/model/snapshot';
import type { Language } from '../src/model/messages';
import { VALUE_NAMES } from '../src/model/pointers';
import { snapshotOf } from './debuggerFalso';

/* As frases do painel em PHP, Lua, Ruby, Dart e Rust, e o aviso do que ele não sabe desenhar. */

const stop = (file: string, line: number, code: string, extra: Partial<Snapshot> = {}): Snapshot => ({ line, file, code, arrays: [], pointers: [], scalars: [], ...extra });
const frameOf = (past: Snapshot[], language: Language = 'pt') => makeFrame({ snapshot: past[past.length - 1], prev: past.at(-2), past, index: past.length, total: past.length }, { language, beginnerMode: true, valueNames: VALUE_NAMES });
const say = (prev: Snapshot, next: Snapshot, language: Language = 'pt') => frameOf([prev, next], language).explanation;

describe('aviso do que o painel não sabe desenhar', () => {
  const ord = { name: 'ord', type: 'BTreeMap' };

  it('a variável que acabou de aparecer é citada, com o lugar em que o valor está', () => {
    const [first, ...rest] = say(stop('/x/a.rs', 1, 'let ord = novo();'), stop('/x/a.rs', 2, 'fim();', { unread: [ord] }));
    assert.equal(first, 'O painel ainda não sabe desenhar ord (BTreeMap). O valor está em Variáveis, no painel de execução do VS Code.');
    assert.deepEqual(rest, []);
    assert.match(say(stop('/x/a.rs', 1, 'let ord = novo();'), stop('/x/a.rs', 2, 'fim();', { unread: [ord] }), 'en')[0], /^The panel cannot draw ord \(BTreeMap\) yet\./);
  });

  it('nos passos seguintes não diz que nada mudou: diz que nada mudou no que ele mostra', () => {
    assert.deepEqual(say(stop('/x/a.rs', 1, 'x', { unread: [ord] }), stop('/x/a.rs', 2, 'y', { unread: [ord] })), ['Nada mudou no que o painel mostra. Ele ainda não sabe desenhar ord (BTreeMap).']);
    assert.deepEqual(say(stop('/x/a.rs', 1, 'x', { unread: [ord] }), stop('/x/a.rs', 2, 'y', { unread: [ord] }), 'en'), ['Nothing changed in what the panel shows. It cannot draw ord (BTreeMap) yet.']);
  });

  it('na volta de uma função, quem chamou já tinha sido avisado: só a variável nova é citada', () => {
    const main = (line: number) => ({ name: 'main', line, vars: [] });
    const soma = (line: number) => ({ name: 'soma', line, vars: [] });
    const mapa = { name: 'mapa', type: 'BTreeMap' };
    const past = [
      stop('/x/a.rs', 1, 'let ord = novo();', { calls: [main(1)] }),
      stop('/x/a.rs', 2, 'let mapa = soma(1);', { calls: [main(2)], unread: [ord] }),
      stop('/x/a.rs', 9, 'a + 1', { calls: [main(2), soma(9)] }),
      stop('/x/a.rs', 10, '}', { calls: [main(2), soma(10)] }),
      stop('/x/a.rs', 2, 'let mapa = soma(1);', { calls: [main(2)], unread: [ord] }),
    ];
    const notes = (steps: Snapshot[]) => frameOf(steps).explanation.filter((t) => t.startsWith('O painel ainda'));
    assert.deepEqual(past.map((_, k) => notes(past.slice(0, k + 1)).length), [0, 1, 0, 0, 0]);
    // Rust: a volta já para na linha de baixo, com o resultado guardado.
    assert.deepEqual(notes([...past.slice(0, 4), stop('/x/a.rs', 3, 'fim();', { calls: [main(3)], unread: [ord, mapa] })]), ['O painel ainda não sabe desenhar mapa (BTreeMap). O valor está em Variáveis, no painel de execução do VS Code.']);
    // Outra chamada da mesma função é avisada de novo: o ord dela é outro.
    assert.equal(notes([...past, stop('/x/a.rs', 9, 'a + 1', { calls: [main(2), soma(9)], unread: [ord] })]).length, 1);
  });

  it('muitas variáveis: quatro nomes e quantas faltam', () => {
    const unread = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ name }));
    assert.match(say(stop('/x/a.rs', 1, 'x'), stop('/x/a.rs', 2, 'y', { unread }))[0], /desenhar a, b, c, d e 2 mais\./);
  });

  it('com outra variável mudando, a mudança vem primeiro', () => {
    const texts = say(stop('/x/a.rs', 1, 'x'), stop('/x/a.rs', 2, 'y', { unread: [ord], pointers: [{ name: 'i', value: 0 }] }));
    assert.equal(texts.length, 2);
    assert.match(texts[0], /^i /);
  });

  it('modo genérico: o que não entende entra no aviso, em vez de sumir', async () => {
    const s = await snapshotOf({ type: 'kotlin', file: '/x/a.kt', source: 'x\n', line: 1, scopes: { Locals: [{ name: 'i', value: '4', type: 'int' }, { name: 'mapa', value: '{...}', type: 'HashMap', kids: [{ name: 'x', value: '1' }] }] } });
    assert.deepEqual(s.unread, [{ name: 'mapa', type: 'HashMap' }]);
    assert.equal(genericAdapter.saysUnread, true);
  });

  it('modo genérico: valor simples continua valor mesmo quando o debugger diz que ele tem filhos', () => {
    const v = (value: string) => ({ name: 'x', value, variablesReference: 7 });
    assert.deepEqual(genericAdapter.shape(v('4')), { kind: 'integer', value: 4 });
    assert.deepEqual(genericAdapter.shape(v('"Ana"')), { kind: 'scalar', value: '"Ana"' });
    assert.deepEqual(genericAdapter.shape(v('8.5')), { kind: 'scalar', value: '8.5' });
    assert.deepEqual(genericAdapter.shape(v('true')), { kind: 'scalar', value: 'true' });
    assert.deepEqual(genericAdapter.shape(v('Conta { }')), { kind: 'skip' });
  });
});

describe('o que a linha fez, em cada linguagem', () => {
  const ran = (file: string, code: string) => say(stop(file, 1, code), stop(file, 2, 'x'))[0];

  it('escrever na tela', () => {
    for (const [file, code] of [
      ['/x/a.php', 'echo $x, "\\n";'],
      ['/x/a.php', 'print_r($v);'],
      ['/x/a.php', 'var_dump($v);'],
      ['/x/a.rb', 'puts total'],
      ['/x/a.rb', 'puts "oi" # diz oi'],
      ['/x/a.rb', 'p v'],
      ['/x/a.rb', '$stdout.write(1)'],
      ['/x/a.lua', 'print(x) -- mostra'],
      ['/x/a.lua', 'io.write("oi")'],
      ['/x/a.rs', 'println!("{}", x);'],
      ['/x/a.dart', 'stdout.writeln(x);'],
    ])
      assert.equal(ran(file, code), 'A linha escreveu na tela. Nenhuma variável mudou.', code);
  });

  it('criar função', () => {
    assert.match(ran('/x/a.lua', 'local function soma(a, b)'), /^A função soma foi criada/);
    assert.match(ran('/x/a.lua', 'function Conta:deposita(v)'), /^A função Conta:deposita foi criada/);
    assert.match(ran('/x/a.rb', 'def soma(a, b)'), /^A função soma foi criada/);
  });

  it('criar classe e carregar módulo em Ruby', () => {
    assert.match(ran('/x/a.rb', 'class Conta'), /quando alguém usar Conta\.new\(\.\.\.\)/);
    assert.match(ran('/x/a.rb', 'class Conta < Base'), /^A classe Conta foi criada/);
    assert.match(ran('/x/a.rb', "require 'set'"), /set/);
    assert.doesNotMatch(ran('/x/a.rb', "require 'set'"), /^Nada mudou/);
  });

  it('comentário com # ou -- não vira parte do comando', () => {
    assert.match(ran('/x/a.rb', 'x = 3 # x = 4'), /^Nada mudou|recebeu 3/);
    assert.match(say(stop('/x/a.lua', 1, 'x = 3 -- de novo', { pointers: [{ name: 'x', value: 3 }] }), stop('/x/a.lua', 2, 'y', { pointers: [{ name: 'x', value: 3 }] }))[0], /x recebeu 3, o mesmo valor/);
  });
});

describe('caminho do programa em elsif e elseif', () => {
  it('dizem se a condição foi verdadeira', () => {
    assert.match(explainFlow({ line: 3, code: 'elsif x > 2' }, { line: 4 })!, /linha 3 foi verdadeira/);
    assert.match(explainFlow({ line: 3, code: 'elseif x > 2 then' }, { line: 6 })!, /linha 3 foi falsa/);
    assert.match(explainFlow({ line: 3, code: '} elseif ($x > 2) {' }, { line: 4 })!, /linha 3 foi verdadeira/);
  });
});

describe('lista que começa em 1 (Lua)', () => {
  const v = (values: string[], extra: Partial<Snapshot> = {}): Partial<Snapshot> => ({ arrays: [{ name: 'v', values, length: values.length, kind: 'list', first: 1 }], ...extra });

  it('a posição das frases é a que o programa usa', () => {
    const texts = say(stop('/x/a.lua', 1, 'v[2] = 9', v(['7', '8'])), stop('/x/a.lua', 2, 'x', v(['7', '9'])));
    assert.match(texts[0], /v\[2\]|posição 2/);
  });

  it('o valor repetido também', () => {
    const texts = say(stop('/x/a.lua', 1, 'v[1] = 7', v(['7', '8'])), stop('/x/a.lua', 2, 'x', v(['7', '8'])));
    assert.match(texts[0], /^v\[1\] recebeu 7/);
  });

  it('adivinhar: a pergunta e a resposta falam da mesma posição', () => {
    const frame = frameOf([stop('/x/a.lua', 1, 'v[2] = 9', v(['7', '8'], { indexNames: [] }))]);
    assert.deepEqual(frame.prediction, { kind: 'value', target: 'v[2]' });
    assert.equal(frame.answers['v[2]'], '8');
    assert.equal(frame.answers['v[0]'], undefined);
  });

  it('a seta de i = 1 cai no primeiro item', () => {
    const frame = frameOf([stop('/x/a.lua', 1, 'print(v[i])', v(['7', '8'], { indexNames: ['i'], pointers: [{ name: 'i', value: 1 }] }))]);
    assert.equal(frame.arrows.v[0]?.index, 0);
  });
});

describe('erros de cada linguagem', () => {
  it('a mensagem do programa cai na explicação certa', () => {
    for (const [type, message, kind] of [
      ['RuntimeError', 'attempt to index a nil value (local \'x\')', 'null'],
      ['RuntimeError', "attempt to perform 'n//0'", 'zero'],
      ['RuntimeError', 'attempt to compare number with nil', 'type'],
      ['NoMethodError', "undefined method 'nome' for nil", 'null'],
      ['SystemStackError', 'stack level too deep', 'recursion'],
      ['ArgumentError', 'invalid value for Integer(): "x"', 'format'],
      ['panic', 'index out of bounds: the len is 3 but the index is 5', 'index'],
      ['panic', 'called `Option::unwrap()` on a `None` value', 'null'],
      ['RangeError', 'RangeError (length): Invalid value: Not in inclusive range 0..2: 3', 'index'],
      ['_TypeError', 'Null check operator used on a null value', 'null'],
      ['IntegerDivisionByZeroException', '', 'zero'],
      ['FormatException', 'Invalid radix-10 number', 'format'],
      ['Error', 'Call to a member function nome() on null', 'null'],
      ['DivisionByZeroError', 'Division by zero', 'zero'],
      ['Warning', 'Undefined array key 5', 'index'],
      ['Warning', 'Undefined array key "x"', 'key'],
      ['Warning', 'Undefined variable $x', 'name'],
    ])
      assert.equal(classifyError({ type, message }), kind, message);
  });

  it('Lua: a posição pedida e as que existem são as do programa', () => {
    const at = stop('/x/a.lua', 1, 'print(v[9] + 1)', { arrays: [{ name: 'v', values: ['7', '8'], length: 2, kind: 'list', first: 1 }], exception: { type: 'RuntimeError', message: 'attempt to index a nil value' } });
    const error = explainError(at, 'pt');
    assert.deepEqual(error?.missing, { array: 'v', index: 9 });
    assert.match(error?.sentences[0] ?? '', /posição 9, mas v só tem as posições de 1 a 2/);
    assert.ok(error?.sentences.every((s) => !/JavaScript|<=/.test(s)));
    assert.match(error?.sentences[1] ?? '', /Em Lua, .*v\[9\] vale nil/);
  });

  it('Ruby: o erro tratado foi para o rescue', () => {
    const e = explainHandled(stop('/x/a.rb', 2, 'x'), stop('/x/a.rb', 4, 'y', { caught: { name: 'e', type: 'KeyError', message: 'key not found' } }), 'pt');
    assert.match(e?.sentences[0] ?? '', /pulou direto para o rescue/);
  });
});

describe('quem é posição e quem percorre o grafo', () => {
  const names = async (type: string, file: string, source: string, line: number, ints: string[]) =>
    (await snapshotOf({ type, file, source, line, scopes: { 'Local variables': ints.map((name) => ({ name, value: '1', type: 'Integer' })), Local: ints.map((name) => ({ name, value: '1', type: 'integer' })) } })).indexNames?.sort();

  it('Lua: #v não é um comentário, e -- é', async () => {
    assert.deepEqual(await names('lua', '/x/a.lua', 'local v = {}\nif v[#v] > v[meio] then\n  print(1) -- v[fora]\nend\nif i < #v then\n  print(i)\nend\n', 1, ['meio', 'fora', 'i']), ['i', 'meio']);
  });

  it('Ruby: o texto com #{} não esconde o resto da linha', async () => {
    assert.deepEqual(await names('rdbg', '/x/a.rb', 'puts "#{x}: #{v[i]}" if v[j] > 0 # v[fora]\n', 1, ['i', 'j', 'fora', 'x']), ['i', 'j']);
  });

  it('o laço que passa pelas vizinhas diz qual é o nó atual', () => {
    assert.deepEqual(walkedBy('for (const v of grafo[no]) {', 'grafo'), ['no']);
    assert.deepEqual(walkedBy('for _, v in ipairs(grafo[no]) do', 'grafo'), ['no']);
    assert.deepEqual(walkedBy('grafo[no].each do |v|', 'grafo'), ['no']);
    assert.deepEqual(walkedBy('foreach ($grafo[$no] as $v) {', '$grafo'), ['$no']);
    assert.deepEqual(walkedBy('for v in &grafo[no] {', 'grafo'), ['no']);
    assert.deepEqual(walkedBy('for (final v in grafo[no]!) {', 'grafo'), ['no']);
  });
});
