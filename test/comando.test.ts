import * as assert from 'node:assert/strict';
import { commandAt } from '../src/model/command';

/* As colunas são as que o js-debug deu de verdade: a do valor inicial na declaração, e a do nome na chamada de método. */

const at = (line: string, piece: string, nth = 1) => {
  let k = -1;
  for (let i = 0; i < nth; i++) k = line.indexOf(piece, k + 1);
  return commandAt(line, k + 1)?.code;
};

describe('o comando em volta da coluna', () => {
  it('declaração, chamada de método e argumento', () => {
    assert.equal(at('  const v = [1, 2]; const cont = [0, 0, 0];', '[1'), 'const v = [1, 2]');
    assert.equal(at('  const v = [1, 2]; const cont = [0, 0, 0];', '[0'), 'const cont = [0, 0, 0]');
    assert.equal(at('v = baldes.flat();', 'flat'), 'v = baldes.flat()');
    assert.equal(at('const m = v.indexOf(Math.max(...v.slice(0, 2)));', 'slice'), 'const m = v.indexOf(Math.max(...v.slice(0, 2)))');
    assert.deepEqual(commandAt('a(); b();', 6), { from: 5, code: 'b()' });
  });

  it('corpo de bloco, de laço e de função', () => {
    const loop = 'for (const x of v) cont[x]++;';
    assert.equal(at(loop, 'cont'), 'cont[x]++');
    assert.equal(at(loop, 'v)'), 'for (const x of v)');
    assert.equal(at(loop, 'const'), 'for (const x of v)');
    assert.equal(at('while (true) { if (++k > 2) break; }', 'break'), 'break');
    assert.equal(at('while (true) { if (++k > 2) break; }', '++k'), 'if (++k > 2)');
    assert.equal(at('for (let i = 0; i < 3; i++) s += i;', 'i++'), 'for (let i = 0; i < 3; i++)');
    assert.equal(at('v.forEach((q) => { s += q; });', 's +='), 's += q');
    assert.equal(at('v.forEach((q) => { s += q; });', 'forEach'), 'v.forEach((q) => { s += q; })');
    assert.equal(at('const dobro = v.map((x) => x * 2);', 'x *'), 'x * 2');
    assert.equal(at('const f = (a) => a.map((x) => x * 2), y = 1;', 'map'), 'a.map((x) => x * 2)');
    assert.equal(at('poe(p) { let n = this.raiz; n.$ = true; }', 'n.$'), 'n.$ = true');
    assert.equal(at('if (a) { x(); } else { y(); }', 'y()'), 'y()');
    assert.equal(at('if (a) x(); else y();', 'y()'), 'y()');
    assert.equal(at('try { s = saca(s, 9); } catch (e) { t = 1; }', 't = 1'), 't = 1');
    assert.equal(at('if (a) { x(); } y();', 'y()'), 'y()');
  });

  it('case, objeto, texto e comentário', () => {
    assert.equal(at("case 'dom': r.push('folga'); break;", 'push'), "r.push('folga')");
    assert.equal(at('default: r.push(1);', 'push'), 'r.push(1)');
    assert.equal(at('const o = { liga() { return 1; } };', 'return'), 'return 1');
    assert.equal(at('const o = { a: f(1), b: 2 };', 'f(1'), 'const o = { a: f(1), b: 2 }');
    assert.equal(at("s += '; { ('; k++; // fim; x", 'k++'), 'k++');
    assert.equal(at('const f = function (a) {', 'function'), 'const f = function (a) {');
    assert.equal(at('obj.liga = function () { return 1; };', 'liga'), 'obj.liga = function () { return 1; }');
  });

  it('coluna fora da linha ou no recuo', () => {
    assert.equal(commandAt('  x = 1;', 1)?.code, 'x = 1');
    assert.equal(commandAt('x = 1;', 40), undefined);
    assert.equal(commandAt('', 1), undefined);
    // Parado no fecho da função: não há comando.
    assert.equal(commandAt('const g = () => { x(); };', 23), undefined);
  });
});
