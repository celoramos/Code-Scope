import * as assert from 'node:assert/strict';
import { blockOf, breaksOut } from '../src/model/block';
import { explainFlow } from '../src/model/flow';

/* switch, match e break: o break de um switch não interrompe laço nenhum. */

const at = (source: string, line: number, column?: number) => breaksOut(source.split('\n'), line, column);

describe('break', () => {
  it('sai do switch ou do laço, o que estiver mais perto', () => {
    const java = ['for (int d : dias) {', '  switch (d) {', '    case 1:', '      x = 2;', '      break;', '    default: {', '      y = 1;', '      break;', '    }', '  }', '  if (x > 3) {', '    break;', '  }', '}'].join('\n');
    assert.equal(at(java, 5), 'switch');
    assert.equal(at(java, 8), 'switch');
    assert.equal(at(java, 12), 'loop');
    assert.equal(at(java, 4), undefined);
  });

  it('laço dentro do switch, e chave na linha de baixo', () => {
    const c = ['switch (op)', '{', '  case 1:', '    while (1)', '    {', '      break;', '    }', '    break;', '}'].join('\n');
    assert.equal(at(c, 6), 'loop');
    assert.equal(at(c, 8), 'switch');
  });

  it('tudo numa linha, com a coluna da parada', () => {
    const line = "case 'dom': r.push('folga'); break;";
    assert.equal(at(`switch (dia) {\n${line}\n}`, 2, line.indexOf('break') + 1), 'switch');
    assert.equal(at(`switch (dia) {\n${line}\n}`, 2, line.indexOf('r.push') + 1), undefined);
    const loop = 'while (true) { if (++k > 2) break; }';
    assert.equal(at(loop, 1, loop.indexOf('break') + 1), 'loop');
    const bare = 'for (const x of v) if (x > 3) break;';
    assert.equal(at(`switch (a) {\ncase 1:\n${bare}\n}`, 3, bare.indexOf('break') + 1), 'loop');
  });

  it('Go: for e switch sem parênteses', () => {
    const go = ['for i := 0; i < 3; i++ {', '  switch i {', '  case 1:', '    break', '  }', '  break', '}'].join('\n');
    assert.equal(at(go, 4), 'switch');
    assert.equal(at(go, 6), 'loop');
  });

  it('do while, laço sem chaves e texto que parece código', () => {
    assert.equal(at('switch (a) {\ncase 1:\n  do {\n    break;\n  } while (x);\n}', 4), 'loop');
    assert.equal(at('switch (a) {\ncase 1:\n  while (x)\n    if (y)\n      break;\n}', 5), 'loop');
    assert.equal(at('while (x) {\n  log("switch (a) {");\n  break;\n}', 3), 'loop');
  });

  it('a frase diz de onde saiu', () => {
    const next = { line: 9, code: 'fim();' };
    assert.equal(explainFlow({ line: 5, code: 'break;', breaks: 'switch' }, next), 'O break encerrou o switch: os cases de baixo não rodam.');
    assert.equal(explainFlow({ line: 5, code: 'break;', breaks: 'switch' }, next, 'en'), 'The break ended the switch: the cases below do not run.');
    assert.equal(explainFlow({ line: 5, code: 'break;', breaks: 'loop' }, next), 'O break interrompeu o laço.');
    // Parado no break, no meio da linha.
    assert.equal(explainFlow({ line: 5, code: "case 'a': x(); break;", here: { from: 16, code: 'break' }, breaks: 'switch' }, next), 'O break encerrou o switch: os cases de baixo não rodam.');
    // O break do switch volta para o laço de fora: as duas coisas aconteceram, e a volta é a que se vê.
    assert.equal(explainFlow({ line: 5, code: 'break;', breaks: 'switch' }, { line: 1, code: 'for (int d : dias) {' }), 'O break encerrou o switch: os cases de baixo não rodam.');
  });

  it('switch: para onde ele foi', () => {
    assert.equal(explainFlow({ line: 2, code: 'switch (dia) {' }, { line: 6, code: "case 'sab': r.push('folga');" }), 'O switch olhou quanto vale dia e foi direto para a linha 6.');
    assert.equal(explainFlow({ line: 2, code: 'switch (v[i] % 3)' }, { line: 6, code: 'x = 2;' }, 'en'), 'The switch looked at the value of v[i] % 3 and went straight to line 6.');
    assert.equal(explainFlow({ line: 2, code: 'switch x {' }, { line: 4, code: 'case 1:' }), 'O switch olhou quanto vale x e foi direto para a linha 4.');
    // Go: switch sem valor testa cada case como um if.
    assert.equal(explainFlow({ line: 2, code: 'switch {' }, { line: 4, code: 'y = 1' }), undefined);
  });

  it('match do Python: cada case é testado, de cima para baixo', () => {
    const from = (line: number, code: string) => ({ line, code });
    assert.equal(explainFlow(from(10, 'match x:'), from(11, 'case 0:')), 'O match vai comparar x com cada case, de cima para baixo, e entra no primeiro que combinar.');
    const first = { ...from(11, "case 0:"), block: { from: 12, to: 12 } };
    assert.equal(explainFlow(first, from(13, "case int() | float():")), "O case da linha 11 não combinou: o programa tenta o próximo.");
    assert.equal(explainFlow({ ...from(11, "case 0: return 'zero'"), block: { from: 11, to: 11, inline: true } }, from(12, "case int(): return 'num'")), 'O case da linha 11 não combinou: o programa tenta o próximo.');
    const zero = { ...from(11, 'case 0:'), block: blockOf(['', '', '', '', '', '', '', '', '', 'match x:', '  case 0:', "    r = 'zero'", 'fim()'], 11, 'python') };
    assert.equal(explainFlow(zero, from(12, "r = 'zero'")), 'O case da linha 11 combinou: o programa entrou nele.');
    assert.equal(explainFlow(zero, from(13, 'fim()')), 'O case da linha 11 não combinou, e não há outro: o programa saiu do match.');
    // Uma variável chamada match ou case, e o case do switch, não são isso.
    assert.equal(explainFlow(from(11, 'match = 3'), from(12, 'x')), undefined);
    assert.equal(explainFlow(from(11, "case 'a':"), from(12, 'x();')), undefined);
  });
});
