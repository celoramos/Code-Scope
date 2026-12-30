import * as assert from 'node:assert/strict';
import { notYetBound } from '../src/model/loopNames';
import { explainCondition, parseCondition, substitute } from '../src/model/condition';
import { rubyBraced, luaBraced } from '../src/model/braced';
import { blockOf } from '../src/model/block';
import { callChanges } from '../src/model/calls';
import { compute } from '../src/model/compute';
import { makeFrame } from '../src/model/frame';
import { loopsAt } from '../src/model/loops';
import type { Language } from '../src/model/messages';
import { VALUE_NAMES } from '../src/model/pointers';
import type { HeapObject, Snapshot } from '../src/model/snapshot';
import { sameError, sameStop, stillPanicking, stopsAgain } from '../src/model/sameStop';
import { rubyAdapter } from '../src/debug/adapters';
import { collectStep, toSource } from '../src/core/collectStep';
import { fakeDebugger, seen, stepOf, type FakeProgram, type Raw } from './debuggerFalso';

/*
 * Defeitos que só apareceram rodando programas inteiros em PHP, Ruby, Rust, Dart e Lua no VS Code. Cada
 * caso repete as paradas que o debugger real fez.
 */

/** Várias paradas seguidas, como no uso: cada uma lida com a anterior na mão. */
async function walk(stops: FakeProgram[]): Promise<{ past: Snapshot[]; says: (k?: number, language?: Language) => string[] }> {
  const past: Snapshot[] = [];
  for (const p of stops) past.push((await stepOf({ ...p, previous: past.at(-1) })).snapshot);
  const says = (k = past.length - 1, language: Language = 'pt') =>
    makeFrame({ snapshot: past[k], prev: past[k - 1], older: past[k - 2], past: past.slice(0, k + 1), index: k + 1, total: past.length }, { language, beginnerMode: true, valueNames: VALUE_NAMES }).explanation;
  return { past, says };
}

describe('Rust: a condição é calculada com os valores do painel', () => {
  const rust = (source: string, line: number, locals: Raw[], extra: Partial<FakeProgram> = {}): FakeProgram => ({ type: 'lldb', file: '/x/a.rs', source, line, frame: 'a::main', scopes: { Local: locals }, ...extra });
  const int = (name: string, n: number, type = 'int'): Raw => ({ name, type, value: String(n), evaluateName: name });
  const vec = (name: string, items: number[]): Raw => ({ name, type: 'alloc::vec::Vec<int> *', value: `size=${items.length}`, evaluateName: name, kids: items.map((n, i) => int(`[${i}]`, n)) });

  it('não pergunta ao debugger, que faz conta de ponteiro com v[i] quando v é uma referência', async () => {
    const source = 'fn main() {\n    if v[i] == x {\n        fim();\n    }\n}\n';
    const { snapshot, asked } = await stepOf(rust(source, 2, [vec('v', [3, 4, 5]), int('i', 1), int('x', 4)], { evaluate: { 'v[i] == x': 'false' } }));
    assert.equal(snapshot.condition?.result, true);
    assert.equal(snapshot.condition?.parts[0].values, '4 == 4');
    assert.deepEqual(asked.filter((a) => a.startsWith('evaluate')), []);
  });

  it('contas, sinais, conversões, textos e o curto-circuito', () => {
    for (const [text, value] of [
      ['7 % 2 == 1', true],
      ['7 / 2 == 3', true],
      ['7.0 / 2.0 == 3.5', true],
      ['-7 / 2 == -3', true],
      ['2 + 3 * 4 > 13', true],
      ['(2 + 3) * 4 > 19', true],
      ['*3 < 4', true],
      ['&"a" == "a"', true],
      ['"a" != "a"', false],
      ["'x' == 'x'", true],
      ['3 as f64 / 2.0 > 1.4', true],
      ['7.9 as i32 == 7', true],
      ['5 as usize < 5', false],
      ['!true', false],
      ['!(1 == 2)', true],
      ['true', true],
      ['true == false', false],
    ] as const)
      assert.equal(compute(text), value, text);
  });

  it('na dúvida não afirma nada', () => {
    for (const text of ['x == 1', 'v.len() > 0', '1 / 0 == 1', '"a" < "b"', '"a" == 1', '0.1 == 0.10000001', 'Cor::Azul == Cor::Azul', '5', '', '1 +', '(1 == 1', '9007199254740993 == 9007199254740992', '"a…" == "a…"', '1 == 1 == 1', 'a.b > 3']) assert.equal(compute(text), undefined, text);
  });

  it('o campo de um objeto entra na conta', () => {
    const heap: HeapObject[] = [
      { id: 'a', type: 'Conta', fields: [{ name: 'saldo', value: '100' }, { name: 'dona', value: 'Pessoa', ref: 'b' }] },
      { id: 'b', type: 'Pessoa', fields: [{ name: 'idade', value: '20' }] },
    ];
    const s: Snapshot = { line: 1, file: '/x/a.rs', arrays: [], pointers: [{ name: 'valor', value: 30 }, { name: 'saldo', value: 1 }], scalars: [], heap, refs: [{ name: 'self', ref: 'a' }] };
    assert.equal(substitute('self.saldo >= valor', s), '100 >= 30');
    assert.equal(substitute('self.dona.idade > 18', s), '20 > 18');
    // O saldo local não é o campo de outro objeto.
    assert.equal(substitute('outro.saldo >= valor', s), 'outro.saldo >= 30');
    assert.equal(substitute('self.saldo() >= valor', s), 'self.saldo() >= 30');
  });

  it('if com o corpo na mesma linha', () => {
    assert.equal(parseCondition('if total == 2 { break; }', 'go')?.text, 'total == 2');
    assert.equal(parseCondition('} else if x > 3 { return 1 } else { 0 }', 'go')?.text, 'x > 3');
    assert.equal(parseCondition('if f := func() bool { return true }; f() {', 'go')?.text, 'f()');
    assert.equal(parseCondition('if p == (Ponto{1, 2}) {', 'go')?.text, 'p == (Ponto{1, 2})');
    assert.equal(parseCondition('if let Some(p) = x { f(p); }', 'go'), undefined);
    assert.equal(parseCondition('for x in v { f(x); }', 'go'), undefined);
  });

  it('break na mesma linha: a condição dá falso e depois verdadeiro', async () => {
    const source = 'fn main() {\n    let mut total = 0;\n    loop {\n        total += 1;\n        if total == 2 { break; }\n    }\n    fim();\n}\n';
    const { says } = await walk([rust(source, 5, [int('total', 1)]), rust(source, 4, [int('total', 1)]), rust(source, 5, [int('total', 2)]), rust(source, 7, [int('total', 2)])]);
    assert.deepEqual(says(1), ['A condição da linha 5 foi falsa: o programa pulou o bloco do if.']);
    assert.match(says(2).join(' '), /A condição da linha 5 vai dar verdadeiro/);
    assert.deepEqual(says(3), ['A condição da linha 5 foi verdadeira: o programa entrou no if.']);
  });

  it('if let com o corpo na mesma linha: o nome usado dentro das chaves também não existe ainda', () => {
    assert.deepEqual([...notYetBound('if let Some(p) = &a.prox { mostra(p.valor); }')], ['p']);
    assert.deepEqual([...notYetBound('if let Ponto { x, y } = p { mostra(x, y); }')], ['x', 'y']);
    assert.deepEqual([...notYetBound('if let Some(p) = p { mostra(p); }')], [], 'o p de fora já existe');
  });

  it('if let: o nome ainda não existe na linha do teste', async () => {
    const source = 'struct No { v: i32 }\nfn main() {\n    if let Some(p) = &a.prox {\n        fim(p);\n    }\n    while let Some((x, y)) = fila.pop() {\n        fim(x);\n    }\n    let q = 2;\n}\n';
    const lixo: Raw = { name: 'p', type: 'a::No *', value: '0x1:No ... read memory failed', memoryReference: '0x1', kids: [int('v', 7)] };
    const { past } = await walk([rust(source, 3, [lixo, int('n', 1)]), rust(source, 4, [{ ...lixo, value: '{v:7}' }, int('n', 1)]), rust(source, 6, [int('x', 32767), int('y', 5), int('n', 1)])]);
    assert.deepEqual(past[0].refs ?? [], []);
    assert.deepEqual(past[0].pointers.map((p) => p.name), ['n']);
    assert.equal(past[1].refs?.[0].name, 'p');
    assert.deepEqual(past[2].pointers.map((p) => p.name), ['n']);
  });

  it('depois do fim do main não há passo, com ou sem a marca do debugger', async () => {
    const at = (name: string, line: number) => ({ name, line, source: { name, sourceReference: 1002 } }) as never;
    await assert.rejects(stepOf(rust('fn main() {\n}\n', 6, [], { frames: [at('@<fn() as core::ops::function::FnOnce<()>>::call_once', 6), at('@std::sys::backtrace::__rust_begin_short_backtrace::<fn(), ()>', 8)] })), /não virou passo/);
  });
});

describe('Rust: o struct e o enum como se escrevem', () => {
  it('com espaço depois dos dois-pontos em todos os campos, e sem mexer no que está entre aspas', async () => {
    const enums: [string, string][] = [
      ['Ret{l:3, a:-3}', 'Ret {l: 3, a: -3}'],
      ['Nome{t:"a{b:c", p:Ponto{x:1, y:2}}', 'Nome {t: "a{b:c", p: Ponto {x: 1, y: 2}}'],
      ['Circulo(1.5)', 'Circulo(1.5)'],
    ];
    for (const [value, shown] of enums) {
      const { snapshot } = await stepOf({ type: 'lldb', file: '/x/a.rs', source: 'fn main() {\n    fim();\n}\n', line: 2, frame: 'a::main', scopes: { Local: [{ name: 'f', type: 'a::Forma', value }] } });
      assert.equal(snapshot.scalars?.[0].value, shown);
    }
  });
});

describe('Rust 1.101: usize e isize chegam com o nome do Rust', () => {
  it('continuam sendo inteiros, como o "unsigned long long" de antes', async () => {
    const locals: Raw[] = [
      { name: 'i', type: 'usize', value: '0' },
      { name: 'passo', type: 'isize', value: '-1' },
      { name: 'antes', type: 'unsigned long long', value: '7' },
      { name: 'v', type: 'alloc::vec::Vec<usize, alloc::alloc::Global>', value: 'size=1', kids: [{ name: '[0]', type: 'usize', value: '4' }] },
    ];
    const { snapshot } = await stepOf({ type: 'lldb', file: '/x/a.rs', source: 'fn main() {\n    if v[i] == 4 {\n        fim();\n    }\n}\n', line: 2, frame: 'a::main', scopes: { Local: locals } });
    assert.deepEqual(snapshot.pointers.map((p) => [p.name, p.value]), [['i', 0], ['passo', -1], ['antes', 7]]);
    assert.equal(snapshot.condition?.result, true);
  });
});

describe('Rust no Windows com o MSVC: o CodeLLDB lista a variável e não dá o valor dela', () => {
  const source = 'fn busca(numeros: &Vec<i32>, alvo: i32) -> i32 {\n    let mut i = 0;\n    while i < numeros.len() {\n        if numeros[i] == alvo {\n            return i as i32;\n        }\n        i += 1;\n    }\n    let fim = -1;\n    fim\n}\n';
  const semValor = '<variable not available>';
  const int = (name: string, value: number | string): Raw => ({ name, type: 'int', value: String(value) });
  const vec = (ok = true): Raw => ({ name: 'numeros', type: 'alloc::vec::Vec<int> *', value: ok ? 'size=2' : semValor, kids: ok ? [int('[0]', 3), int('[1]', 4)] : [{ name: 'buf', type: 'x', value: '<parent failed to evaluate: variable not available>' }] });
  const at = (line: number, i: number | string, fim: number | string = semValor, ok = true): FakeProgram => ({ type: 'lldb', file: '/x/a.rs', source, line, frame: 'a::busca', scopes: { Local: [vec(ok), int('alvo', 4), int('i', i), int('fim', fim)] } });

  it('o texto do debugger não vira valor, e a variável que ainda não foi criada não aparece', async () => {
    const { past, says } = await walk([at(2, semValor), at(4, semValor)]);
    assert.deepEqual(seen(past[0]), { alvo: 4, numeros: ['3', '4'] });
    assert.equal(past[0].missing, undefined);
    assert.deepEqual(past[1].missing, ['i'], 'o fim só nasce na linha 9');
    assert.ok(past.every((s) => !/not available|failed to evaluate/.test(JSON.stringify(s))), JSON.stringify(past));
    assert.ok(says(1).includes('O debugger não informou o valor de i nesta linha.'), String(says(1)));
    assert.ok(says(1, 'en').includes('The debugger did not give the value of i on this line.'), String(says(1, 'en')));
  });

  it('não diz que ela saiu de escopo nem que foi criada de novo', async () => {
    const { past, says } = await walk([at(3, 0), at(4, semValor), at(7, 0), at(3, 1), at(4, 1, semValor, false), at(7, 1)]);
    for (const k of [1, 2, 3, 4, 5]) assert.ok(says(k).every((t) => !/escopo|foi criada|tem 2 posições/.test(t)), String(says(k)));
    assert.deepEqual(past[4].missing, ['numeros']);
    assert.ok(says(3).some((t) => /i avançou de 0 para 1/.test(t)), String(says(3)));
  });

  it('fica calado sobre a que a linha não usa', async () => {
    const { past, says } = await walk([at(3, 0), at(10, semValor, -1)]);
    assert.deepEqual(past[1].missing, ['i']);
    assert.ok(says(1).every((t) => !/não informou/.test(t)), String(says(1)));
  });

  it('a de dentro sem valor não esconde a de fora com o mesmo nome', async () => {
    const p = at(3, 0);
    const { snapshot } = await stepOf({ ...p, scopes: { Local: [int('i', semValor), ...p.scopes.Local] } });
    assert.equal(seen(snapshot).i, 0);
    assert.equal(snapshot.missing, undefined);
  });
});

describe('Lua: o debugger joga fora as referências quando o VS Code pede a pilha', () => {
  const program: FakeProgram = { type: 'lua', file: '/x/a.lua', source: 'local n = 1\nprint(n)\n', line: 2, frame: '(main)', scopes: { Local: [{ name: 'n', value: '1', type: 'integer' }] } };
  /** A primeira leitura das variáveis cai depois de a pilha ter sido pedida. */
  const read = (answer: () => unknown, renews = true) => {
    const real = fakeDebugger(program);
    let renewed = 0;
    let first = true;
    const customRequest = async (command: string, args?: unknown) => {
      if (command !== 'variables' || !first) return real.customRequest(command, args);
      first = false;
      if (renews) renewed++;
      return answer();
    };
    return collectStep({ customRequest }, 1, { debugType: 'lua', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(program.source), renewed: () => renewed });
  };
  const refused = () => {
    throw new Error('Error variablesReference');
  };

  it('lê o passo de novo, em vez de perder a parada', async () => {
    assert.deepEqual(seen((await read(refused))!.snapshot), { n: 1 });
  });

  it('não acredita no que veio de uma referência que já é de outra variável', async () => {
    const outra = () => ({ variables: [{ name: 'de_outra', value: '99', type: 'integer', variablesReference: 0 }] });
    assert.deepEqual(seen((await read(outra))!.snapshot), { n: 1 });
  });

  it('não lê duas vezes quando a pilha foi pedida antes das variáveis', async () => {
    const real = fakeDebugger(program);
    let renewed = 0;
    const customRequest = async (command: string, args?: unknown) => {
      if (command === 'stackTrace') renewed++;
      return real.customRequest(command, args);
    };
    const step = await collectStep({ customRequest }, 1, { debugType: 'lua', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(program.source), renewed: () => renewed });
    assert.deepEqual(seen(step!.snapshot), { n: 1 });
    assert.equal(real.asked.filter((a) => a === 'stackTrace').length, 1);
  });

  it('um erro sem a pilha ter sido pedida continua sendo erro', async () => {
    await assert.rejects(read(refused, false), /Error variablesReference/);
  });
});

describe('o objeto que já existia não é criado de novo quando a função volta', () => {
  const source = 'class Conta { public $saldo = 0; }\nfunction busca($x) {\n  return $x;\n}\n$c = new Conta();\n$pos = busca(4);\necho $pos;\n';
  const conta = (saldo: number): Raw => ({ name: '$c', value: 'Conta', type: 'object', kids: [{ name: 'saldo', value: String(saldo), type: 'int' }] });
  const pos: Raw = { name: '$pos', value: '4', type: 'int' };
  const top = (line: number, locals: Raw[]): FakeProgram => ({ type: 'php', file: '/x/a.php', source: `<?php ${source}`, line, frame: '{main}', scopes: { Locals: locals } });
  const inside: FakeProgram = {
    ...top(3, []),
    frames: [
      { name: 'busca', line: 3 },
      { name: '{main}', line: 6 },
    ],
    scopes: { Locals: [{ name: '$x', value: '4', type: 'int' }] },
    below: [{ Locals: [conta(0)] }],
  };

  it('a função não via o objeto, e o debugger não dá identidade a ele', async () => {
    const { says } = await walk([top(6, [conta(0)]), inside, top(7, [conta(0), pos])]);
    assert.deepEqual(says().filter((t) => /objeto/.test(t)), []);
    assert.ok(says().some((t) => /\$pos/.test(t)));
  });

  it('e o que a linha mudou nele continua sendo contado', async () => {
    const { says } = await walk([top(6, [conta(0)]), inside, top(7, [conta(5), pos])]);
    assert.ok(says().some((t) => /\$c\.saldo mudou de 0 para 5/.test(t)), String(says()));
  });

  it('o objeto que a linha criou de verdade é contado', async () => {
    const { says } = await walk([top(6, []), inside, top(7, [conta(0), pos])]);
    assert.ok(says().some((t) => /Um objeto Conta novo foi criado/.test(t)), String(says()));
  });
});

describe('Ruby: o que o rdbg mostra a mais', () => {
  const cls = (type: string): Raw => ({ name: '#class', value: type, type: 'Class', kids: [] });
  const value = (name: string, text: string, type: string): Raw => ({ name, value: text, type, indexedVariables: 0, namedVariables: 1, kids: [cls(type)] });
  const int = (name: string, n: number) => value(name, String(n), 'Integer');
  const main = value('%self', 'main', 'Object');
  const ruby = (source: string, line: number, locals: Raw[], extra: Partial<FakeProgram> = {}): FakeProgram => ({ type: 'rdbg', file: '/x/a.rb', source, line, frame: '<main>', scopes: { 'Local variables': [main, ...locals] }, ...extra });

  const fat = 'def fatorial(n)\n  return 1 if n <= 1\n  n * fatorial(n - 1)\nend\nf = fatorial(2)\nputs f\n';
  const call = (line: number, n: number, extra: Raw[] = [], evaluate = {}) =>
    ruby(fat, line, [int('n', n), ...extra], { frames: [{ name: 'Object#fatorial', line }, { name: '<main>', line: 5 }], below: [{ 'Local variables': [main, value('f', 'nil', 'NilClass')] }], evaluate });

  it('_return é o valor devolvido, e não uma variável', async () => {
    const { past, says } = await walk([call(3, 2), call(4, 2, [int('_return', 2)]), ruby(fat, 6, [int('f', 2)])]);
    assert.deepEqual(past[1].pointers.map((p) => p.name), ['n']);
    assert.deepEqual(past[1].returned, { value: '2', pending: true });
    // A linha parada é o end: dizer que chegou a um return seria falso.
    assert.deepEqual(says(1), ['fatorial chegou ao fim. Sem um return, o Ruby devolve o valor da última linha que rodou: 2.']);
    assert.ok(says(2)[0].startsWith('fatorial terminou e devolveu 2.'), says(2)[0]);
    const { past: raised } = await walk([call(3, 2, [value('_raised', '#<ZeroDivisionError: divided by 0>', 'ZeroDivisionError')])]);
    assert.deepEqual([raised[0].pointers.map((p) => p.name), raised[0].scalars, raised[0].caught], [['n'], [], undefined]);
  });

  it('return com if no fim da linha: vale o que a condição deu', async () => {
    const { past, says } = await walk([call(2, 2, [], { '!!(n <= 1)': value('', 'false', 'FalseClass'), 'n <= 1': value('', 'false', 'FalseClass') }), call(3, 2)]);
    assert.match(explainCondition(past[0].condition, 'pt').join(' '), /A condição da linha 2 vai dar falso/);
    assert.deepEqual(says(1), ['A condição da linha 2 foi falsa: o programa pulou o bloco do if.']);
  });

  it('until repete enquanto a condição é falsa', async () => {
    const source = 'total = 0\nuntil total == 1\n  total += 1\nend\nputs total\n';
    const ask = (v: boolean) => ({ evaluate: { 'total == 1': value('', String(v), v ? 'TrueClass' : 'FalseClass') } });
    const { past, says } = await walk([ruby(source, 1, []), ruby(source, 2, [int('total', 0)], ask(false)), ruby(source, 3, [int('total', 0)]), ruby(source, 2, [int('total', 1)], ask(true)), ruby(source, 5, [int('total', 1)])]);
    assert.equal(past[1].condition?.keyword, 'until');
    assert.equal(says(1).at(-1), 'A condição da linha 2 vai dar falso. O until repete até ela ser verdadeira: o laço roda.');
    assert.deepEqual(says(2), ['A condição do until na linha 2 ainda é falsa: o programa entra no corpo do laço.']);
    assert.equal(says(3).at(-1), 'A condição da linha 2 vai dar verdadeiro. O until repete até ela ser verdadeira: o laço termina.');
    assert.deepEqual(says(4), ['A condição do until na linha 2 ficou verdadeira: o laço terminou.']);
    assert.equal(says(2, 'en')[0], 'The until condition on line 2 is still false: the program enters the loop body.');
  });

  it('unless entra quando a condição é falsa', async () => {
    const source = 'x = 1\nunless x > 3\n  puts x\nend\nputs 2 unless x == 1\nputs 3\n';
    const ask = (e: string, v: boolean) => ({ evaluate: { [e]: value('', String(v), v ? 'TrueClass' : 'FalseClass') } });
    const { past, says } = await walk([ruby(source, 2, [int('x', 1)], ask('x > 3', false)), ruby(source, 3, [int('x', 1)]), ruby(source, 5, [int('x', 1)], ask('x == 1', true)), ruby(source, 6, [int('x', 1)])]);
    assert.match(explainCondition(past[0].condition, 'pt').join(' '), /A condição da linha 2 vai dar falso\. O unless é o contrário do if: o programa vai entrar nele\./);
    assert.deepEqual(says(1), ['A condição da linha 2 foi falsa: o programa entrou no unless.']);
    assert.match(says(2).join(' '), /A condição da linha 5 vai dar verdadeiro\. O unless é o contrário do if: o programa vai pular o bloco dele\./);
    assert.deepEqual(says(3), ['A condição da linha 5 foi verdadeira: o programa pulou o bloco do unless.']);
  });

  it('em outra linguagem, until(...) é uma função qualquer', async () => {
    const { snapshot } = await stepOf({ type: 'pwa-node', file: '/x/a.js', source: 'until(x > 3);\n', line: 1, scopes: { Local: [{ name: 'x', value: '1', type: 'number' }] } });
    assert.equal(snapshot.condition, undefined);
    assert.equal(snapshot.block, undefined);
  });

  it('a função guardada numa variável na linha parada não esconde as outras', async () => {
    const source = 'nada = nil\nf = ->(x) { x + 1 }\nputs f.call(1)\n';
    const nil = (name: string) => value(name, 'nil', 'NilClass');
    const { past, says } = await walk([ruby(source, 2, [nil('nada'), nil('f')]), ruby(source, 3, [nil('nada'), value('f', '#<Proc:0x01 a.rb:2 (lambda)>', 'Proc')])]);
    assert.deepEqual(past.map((s) => s.scalars?.map((v) => v.name)), [['nada'], ['nada']]);
    assert.match(says(1).join(' '), /A função f foi criada/);
  });

  it('bloco: só o que está entre as barras é dele', async () => {
    const source = 'soma = 0\n[1, 2].each do |k|\n  soma += k\nend\ndobros = [1, 2].map { |x| x * 2 }\nputs soma\n';
    const block = (line: number, soma: number, locals: Raw[]): FakeProgram => ruby(source, line, [int('soma', soma), ...locals], { frames: [{ name: 'block in <main>', line }, { name: '<main>', line: line > 4 ? 5 : 2 }], below: [{ 'Local variables': [main, int('soma', soma)] }] });
    const { past, says } = await walk([ruby(source, 2, [int('soma', 0)]), block(3, 0, [int('k', 1)]), block(4, 1, [int('k', 1), int('_return', 1)]), block(3, 1, [int('k', 2)]), block(5, 3, [int('x', 1)])]);
    assert.deepEqual(past[1].calls?.[1].args, ['k']);
    assert.match(says(1)[0], /com k = 1\. /);
    assert.ok(says(2).some((t) => /soma/.test(t)) && says(2).every((t) => !/terminou/.test(t)), String(says(2)));
    assert.match(says(3).join(' '), /entrou nela de novo, agora com k = 2/);
    assert.deepEqual(past[4].calls?.[1].args, ['x']);
  });

  it('o rótulo do objeto não é uma lista', async () => {
    const source = 'class Conta\nend\nputs 1\nputs 2\n';
    const lista: Raw = { name: '@itens', value: '[]', type: 'Array', indexedVariables: 0, namedVariables: 1 };
    const conta = (name: string): Raw => ({ name, value: `#<Conta:0x0001 @itens=[], @saldo=0>`, type: 'Conta', kids: [cls('Conta'), lista, int('@saldo', 0)] });
    const { says } = await walk([ruby(source, 3, [conta('a')]), ruby(source, 4, [conta('b')])]);
    assert.ok(says().every((t) => !/\[\]/.test(t)), String(says()));
  });
});

describe('Lua, Rust e Dart: a variável do laço', () => {
  const lua = (line: number, locals: Raw[]): FakeProgram => ({ type: 'lua', file: '/x/a.lua', source: 'for i = 1, 2 do\n  print(i)\nend\nfor k, v in ipairs(t) do\n  print(v)\nend\nrepeat\n  n = n - 1\nuntil n == 0\nprint(n)\n', line, frame: '(main)', scopes: { Local: locals } });
  const int = (name: string, n: number): Raw => ({ name, value: String(n), type: 'integer', evaluateName: name });

  it('volta para a linha do for sem sair de escopo', async () => {
    const { says } = await walk([lua(2, [int('i', 1)]), lua(1, []), lua(2, [int('i', 2)]), lua(1, []), lua(4, [])]);
    assert.ok([1, 2, 3].every((k) => says(k).every((t) => !/escopo|foi criada/.test(t))), String([1, 2, 3].map((k) => says(k))));
    assert.match(says(2).join(' '), /i avançou de 1 para 2/);
    assert.ok(says(4).some((t) => /i saiu de escopo/.test(t)), String(says(4)));
  });

  it('os dois nomes do ipairs, o for do Rust e o do Dart', async () => {
    const pairs = await walk([lua(5, [int('k', 1), int('v', 7)]), lua(4, [])]);
    assert.deepEqual(pairs.past[1].pointers.map((p) => p.name).sort(), ['k', 'v']);
    const rs = (line: number, locals: Raw[]): FakeProgram => ({ type: 'lldb', file: '/x/a.rs', source: 'fn main() {\n    for (i, x) in v.iter().enumerate() {\n        f(x);\n    }\n}\n', line, frame: 'a::main', scopes: { Local: locals.map((v) => ({ ...v, type: 'int' })) } });
    assert.deepEqual((await walk([rs(3, [int('i', 0), int('x', 7)]), rs(2, [])])).past[1].pointers.map((p) => p.name).sort(), ['i', 'x']);
    const dart = (line: number, locals: Raw[]): FakeProgram => ({ type: 'dart', file: '/x/a.dart', source: 'void main() {\n  for (var k in [1, 2]) {\n    f(k);\n  }\n}\n', line, scopes: { Locals: locals } });
    assert.deepEqual((await walk([dart(3, [int('k', 1)]), dart(2, [])])).past[1].pointers.map((p) => p.name), ['k']);
  });

  it('o laço que está começando não herda a variável de outro', async () => {
    const { past } = await walk([lua(2, [int('i', 2)]), lua(4, [])]);
    assert.deepEqual(past[1].pointers, []);
  });

  it('repeat ... until: o teste no fim', async () => {
    const ask = (n: number): FakeProgram => ({ ...lua(9, [int('n', n)]), evaluate: { 'n == 0': { name: '', value: String(n === 0), type: 'boolean' } } });
    const { says } = await walk([lua(8, [int('n', 2)]), ask(1), lua(8, [int('n', 1)]), ask(0), lua(10, [int('n', 0)])]);
    assert.equal(says(1).at(-1), 'A condição da linha 9 vai dar falso. O until repete até ela ser verdadeira: o laço roda mais uma vez.');
    assert.deepEqual(says(2), ['A condição do until na linha 9 ainda é falsa: o programa entra no corpo do laço.']);
    assert.equal(says(3).at(-1), 'A condição da linha 9 vai dar verdadeiro. O until repete até ela ser verdadeira: o laço termina.');
    assert.deepEqual(says(4), ['A condição do until na linha 9 ficou verdadeira: o laço terminou.']);
  });
});

describe('blocos do until e do unless', () => {
  it('Lua: repeat com o until no fim', () => {
    const l = luaBraced('repeat\n  a = a - 1\nuntil a < 0 -- fim\nrepeat a = a - 1 until a < 0\nfunction f() repeat g() until x end\n').split('\n');
    assert.equal(parseCondition(l[2], 'c')?.text, 'a < 0');
    assert.deepEqual(blockOf(l, 3, 'c'), { from: 1, to: 2, tail: true });
    assert.equal(l.join('\n').split('{').length, l.join('\n').split('}').length);
  });

  it('Ruby: until e unless, no começo e no fim da linha', () => {
    const r = rubyBraced('until a > 3\n  a += 1\nend\nreturn 1 unless a\n').split('\n');
    assert.deepEqual([parseCondition(r[0], 'c')?.keyword, parseCondition(r[0], 'c')?.text], ['until', 'a > 3']);
    assert.deepEqual(blockOf(r, 1, 'c'), { from: 2, to: 3 });
    assert.deepEqual([parseCondition(r[3], 'c')?.keyword, parseCondition(r[3], 'c')?.text], ['unless', 'a']);
    assert.deepEqual(blockOf(r, 4, 'c'), { from: 4, to: 4, inline: true });
  });
});

describe('texto com quebra de linha', () => {
  it('cabe numa linha da frase', async () => {
    const nome = (value: string, type: string): Raw => ({ name: 'nome', value, type });
    const locals: [string, string, Raw][] = [
      ['php', '/x/a.php', { ...nome('"a\nb"', 'string'), name: '$nome' }],
      ['dart', '/x/a.dart', nome('"a\nb"', '')],
      ['lldb', '/x/a.rs', nome('"a\nb"', '&str')],
    ];
    for (const [type, file, v] of locals) {
      const { snapshot } = await stepOf({ type, file, source: 'x\n', line: 1, scopes: { Local: [v], Locals: [v] } });
      assert.equal(snapshot.scalars?.[0]?.value, '"a\\nb"', type);
    }
  });
});

describe('breakpoint dentro de um laço, andando linha a linha', () => {
  const source = 'let soma = 0;\nfor (const k of [1, 2]) {\n  soma += k;\n}\nfim(soma);\nfim(soma);\n';
  const at = (line: number, soma: number, k?: number, extra: Partial<FakeProgram> = {}): FakeProgram => {
    const n = (name: string, v: number): Raw => ({ name, value: String(v), type: 'number' });
    return { type: 'pwa-node', file: '/x/a.js', source, line, scopes: { Local: [n('soma', soma), ...(k === undefined ? [] : [n('k', k)])] }, ...extra };
  };
  const bp = { reason: 'breakpoint', stepped: true };

  it('o passo que cai no breakpoint é um passo como os outros', async () => {
    for (const where of [2, 3]) {
      const on = (line: number) => (line === where ? bp : { reason: 'step', stepped: true });
      const { past, says } = await walk([at(1, 0), at(2, 0, undefined, on(2)), at(3, 0, 1, on(3)), at(2, 1, undefined, on(2)), at(3, 1, 2, on(3)), at(2, 3, undefined, on(2)), at(5, 3, undefined, on(5))]);
      assert.deepEqual(past.filter((s) => s.jumped), []);
      assert.ok(says(3).some((t) => /Fim de uma volta do laço/.test(t)), String(says(3)));
      assert.deepEqual(loopsAt(past).ended, [{ line: 2, rounds: 2 }]);
    }
  });

  it('no while (true) e no do while, que voltam direto para a primeira linha do corpo', async () => {
    const lap = async (type: string, file: string, code: string, from: number) => {
      const stop = (line: number, i: number, extra: Partial<FakeProgram> = {}): FakeProgram => ({ type, file, source: code, line, scopes: { Local: [{ name: 'i', value: String(i), type: 'int' }], Locals: [{ name: 'i', value: String(i), type: 'int' }] }, ...extra });
      const { past } = await walk([stop(from, 1), stop(3, 1, bp)]);
      return past[1].jumped;
    };
    assert.equal(await lap('java', '/x/A.java', 'int i = 0;\nwhile (true) {\n  i++;\n  if (i == 2) { break; }\n}\n', 4), undefined);
    assert.equal(await lap('java', '/x/A.java', 'int i = 0;\ndo {\n  i++;\n} while (i < 3);\nfim();\n', 4), undefined);
    assert.equal(await lap('go', '/x/a.go', 'i := 0\nfor {\n\ti++\n\tusa(i)\n}\n', 4), undefined);
    assert.equal(await lap('debugpy', '/x/a.py', 'i = 0\nwhile True:\n    i += 1\n    usa(i)\nfim()\n', 4), undefined);
    assert.equal(await lap('java', '/x/A.java', 'int i = 0;\nif (i == 0) {\n  i++;\n  usa(i);\n}\n', 4), true, 'fora de um laço, voltar para cima é outra chamada');
  });

  it('com o Continuar, ou voltando para cima fora de um laço, o painel avisa que pulou linhas', async () => {
    const { past } = await walk([at(2, 0), at(3, 0, 1, { reason: 'breakpoint' })]);
    assert.equal(past[1].jumped, true);
    const back = await walk([at(6, 0), at(5, 0, undefined, bp)]);
    assert.equal(back.past[1].jumped, true);
  });
});

describe('uma função e o bloco dela terminam no mesmo passo', () => {
  it('quem continua depois do bloco é a função dele', () => {
    const f = (name: string, line: number, kind?: 'anonymous') => ({ name, line, vars: [], ...(kind ? { kind } : {}) });
    const s = (line: number, calls: Snapshot['calls']): Snapshot => ({ line, file: '/x/a.rb', arrays: [], pointers: [], calls });
    const changes = callChanges(s(16, [f('main', 29), f('busca', 14), f('<lambda>', 16, 'anonymous')]), s(24, [f('main', 30), f('fatorial', 24)]));
    assert.deepEqual(changes.map((c) => (c.kind === 'return' ? ['terminou', c.name, c.to] : ['começou', c.name])), [['terminou', '<lambda>', 'busca'], ['terminou', 'busca', 'main'], ['começou', 'fatorial']]);
  });
});

describe('o debugger que para várias vezes na mesma linha', () => {
  const s = (extra: Partial<Snapshot> = {}): Snapshot => ({ line: 5, file: '/x/a.dart', arrays: [], pointers: [{ name: 'i', value: 1 }], scalars: [], calls: [{ name: 'main', line: 5, vars: [{ name: 'i', value: '1' }] }], ...extra });

  it('é a mesma parada quando nada do que o painel mostra mudou', () => {
    assert.equal(sameStop(s(), s({ jumped: true })), true);
    assert.equal(sameStop(s(), s({ line: 6 })), false);
    assert.equal(sameStop(s(), s({ pointers: [{ name: 'i', value: 2 }] })), false);
    assert.equal(sameStop(s(), s({ calls: [{ name: 'main', line: 5, vars: [] }, { name: 'f', line: 5, vars: [] }] })), false);
    assert.equal(sameStop(s(), s({ returned: { value: '1', pending: true } })), false);
    assert.equal(sameStop(s(), s({ exception: { type: 'E', message: '' } })), false);
    assert.equal(sameStop(undefined, s()), false);
  });

  it('PHP: o mesmo erro fatal para duas vezes; o de outra volta do laço é outro', () => {
    const fails = (extra: Partial<Snapshot> = {}) => s({ exception: { type: 'DivisionByZeroError', message: 'Division by zero' }, ...extra });
    assert.equal(sameError(fails(), fails()), true);
    assert.equal(sameError(s(), fails()), false);
    assert.equal(sameError(fails(), fails({ pointers: [{ name: 'i', value: 2 }] })), false);
    // Depois do panic do Rust, o próximo passo ainda para dentro dele. Num catch_unwind, o programa segue em outra linha.
    const rust = (more: Partial<Snapshot> = {}) => s({ file: '/p/ola.rs', ...more });
    const panic = rust({ exception: { type: 'panic', message: 'x' } });
    assert.equal(stillPanicking(panic, rust()), true);
    assert.equal(stillPanicking(panic, rust({ line: 99 })), false);
    assert.equal(stillPanicking(rust(), rust()), false);
    assert.equal(stillPanicking(undefined, rust()), false);
    assert.equal(stillPanicking({ ...panic, file: '/p/ola.cpp' }, rust({ file: '/p/ola.cpp' })), false);
    assert.equal(sameError(s(), s()), false);
  });

  it('Ruby: só o return, o next e o break de dentro de um bloco param duas vezes', () => {
    const again = (code: string) => stopsAgain(rubyAdapter.repeatsStops, s({ code }), s({ code }));
    assert.equal(again('      return i'), true);
    assert.equal(again('next if n.odd?'), true);
    assert.equal(again('puts "oi"'), false, 'cada volta de 3.times { puts "oi" } é um passo');
    assert.equal(again('retorno = 1'), false);
    assert.equal(stopsAgain(true, s(), s()), true);
    assert.equal(stopsAgain(undefined, s(), s()), false);
    assert.equal(stopsAgain(true, s(), s({ line: 6 })), false);
  });
});
