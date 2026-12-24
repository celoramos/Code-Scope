import * as assert from 'node:assert/strict';
import { luaBraced, rubyBraced } from '../src/model/braced';
import { blockOf, inCatch } from '../src/model/block';
import { parseCondition } from '../src/model/condition';
import { enclosingFunction } from '../src/model/enclosing';
import { braceFunctions, functionAt, isParameter } from '../src/model/functionAt';

/*
 * Lua e Ruby fecham os blocos com "end". Para ler onde fica o corpo de um if ou em que função está a
 * linha, o texto vira um equivalente com chaves, linha por linha, e passa pelo leitor das outras linguagens.
 */

const lua = `local function soma(a, b)
  if a > 3 and b ~= 2 then
    return a -- fim: { não conta
  elseif a == 0 then
    return b
  else
    b = "end {" .. b
  end
  while a < 3 do
    a = a + 1
  end
  for i = 1, 3 do print(i) end
  repeat a = a - 1 until a < 0
  itens.cada(function(x)
    print(x)
  end)
  return a
end
--[[ function velha()
]]
function Conta:depositar(v)
  self.saldo = self.saldo + v
end
print(soma(1, 2))
`;

const ruby = `# { comentário
def soma(a, b = 2)
  return b if a <= 1
  if a > 3 && b != 2
    a += 1
  elsif a == 0
    b = "end { #{a}"
  else
    b = 0
  end
  while a < 3
    a += 1
  end
  x = if b > 1 then 1 else 2 end
  itens.each do |i|
    puts i
  end
  itens.map { |i| i * 2 }
  a
end
class Conta
  def self.criar
    new
  end
  def saca(v)
    raise "x" unless v > 0
    @saldo -= v
  rescue ArgumentError => e
    puts e.message
  end
  def dobro = @saldo * 2
end
class Ruim < StandardError; end
begin
  soma 1
rescue ZeroDivisionError => e
  puts e
end
case x
when 1
  puts 1
end
puts soma(1, 2)
`;

const names = (source: string) => braceFunctions(source).map((f) => [f.start, f.end]);

describe('blocos com end lidos como chaves', () => {
  it('não muda o número de linhas e fecha tudo o que abre', () => {
    for (const [source, braced] of [
      [lua, luaBraced(lua)],
      [ruby, rubyBraced(ruby)],
    ]) {
      assert.equal(braced.split('\n').length, source.split('\n').length);
      const clean = braced.replace(/"(?:[^"\\]|\\.)*"|\/\/.*$/gm, '');
      assert.equal(clean.split('{').length, clean.split('}').length, braced);
    }
  });

  it('acha as funções e a função de cada linha', () => {
    const l = luaBraced(lua);
    assert.deepEqual(names(l), [
      [14, 16],
      [1, 18],
      [21, 23],
    ]);
    assert.match(enclosingFunction(l, 10, false) ?? '', /^local function soma/);
    assert.equal(enclosingFunction(l, 24, false), undefined);
    const place = functionAt(l, 22, 'depositar', false);
    assert.equal(place?.start, 21);
    assert.ok(place && isParameter(place, 'v'));

    const r = rubyBraced(ruby);
    assert.deepEqual(names(r), [
      [2, 20],
      [22, 24],
      [25, 30],
      [31, 31],
    ]);
    assert.equal(functionAt(r, 27, 'saca', false)?.start, 25);
    assert.equal(enclosingFunction(r, 43, false), undefined);
  });

  it('o corpo do if e do laço, e a condição como está no código', () => {
    const l = luaBraced(lua).split('\n');
    assert.deepEqual(blockOf(l, 2, 'c'), { from: 3, to: 3 });
    assert.deepEqual(blockOf(l, 9, 'c'), { from: 10, to: 11 });
    assert.deepEqual(blockOf(l, 12, 'c'), { from: 12, to: 12, inline: true });
    assert.deepEqual(parseCondition(l[1], 'c')?.parts, ['a > 3', 'b ~= 2']);
    assert.deepEqual(parseCondition(l[3], 'c')?.parts, ['a == 0']);
    assert.equal(parseCondition(l[11], 'c'), undefined);

    const r = rubyBraced(ruby).split('\n');
    assert.deepEqual(blockOf(r, 3, 'c'), { from: 3, to: 3, inline: true });
    assert.deepEqual(parseCondition(r[2], 'c')?.parts, ['a <= 1']);
    assert.deepEqual(parseCondition(r[3], 'c')?.parts, ['a > 3', 'b != 2']);
    assert.deepEqual(blockOf(r, 4, 'c'), { from: 5, to: 5 });
    assert.deepEqual(blockOf(r, 11, 'c'), { from: 12, to: 13 });
    // unless e until testam o contrário, e a palavra fica junto da condição para o painel dizer isso.
    assert.deepEqual([parseCondition(r[25], 'c')?.keyword, parseCondition(r[25], 'c')?.parts], ['unless', ['v > 0']]);
  });

  it('o erro do rescue, no begin e no def', () => {
    const r = rubyBraced(ruby).split('\n');
    assert.equal(inCatch(r, 29, false, 'e'), true);
    assert.equal(inCatch(r, 36, false, 'e'), true);
    assert.equal(inCatch(r, 34, false, 'e'), false);
    assert.equal(inCatch(r, 43, false, 'e'), false);
  });
});
