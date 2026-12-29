import * as assert from 'node:assert/strict';
import type { ConditionInfo } from '../src/model/condition';
import { makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import { loopsAt } from '../src/model/loops';
import type { Snapshot } from '../src/model/snapshot';
import { openPanel, texts, visible } from './panel';

/* Adivinhar antes: além do valor da variável, "vai entrar no if?" e "quantas voltas o laço vai dar?". */

const file = '/p/laco.py';
const snap = (line: number, over: Partial<Snapshot> = {}): Snapshot => ({ line, file, arrays: [], pointers: [], ...over });
const condition = (keyword: ConditionInfo['keyword'], line: number, text: string, result: boolean): ConditionInfo => ({ keyword, line, text, parts: [{ text, value: result }], ops: [], result });
/** for n in range(...): na linha 2, com o corpo nas linhas 3 e 4. */
const header = (over: Partial<Snapshot> = {}) => snap(2, { code: 'for n in range(1, 4):', block: { from: 3, to: 4 }, ...over });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe('voltas de um laço', () => {
  const round = [header(), snap(3), snap(4)];

  it('conta uma volta a cada vez que o programa entra no corpo', () => {
    const past = [snap(1), ...round, ...round, ...round, header()];
    assert.deepEqual(loopsAt(past), { ended: [] });
    assert.deepEqual(loopsAt([...past, snap(5)]), { ended: [{ line: 2, rounds: 3 }] });
  });

  it('avisa quando o laço está começando, e só nessa parada', () => {
    assert.deepEqual(loopsAt([snap(1), header()]), { starting: 2, ended: [] });
    assert.deepEqual(loopsAt([snap(1), ...round, header()]), { ended: [] });
    // O js-debug para mais de uma vez no cabeçalho.
    assert.deepEqual(loopsAt([snap(1), header(), header()]), { ended: [] });
  });

  it('um laço que nem começou deu zero voltas, e um break conta a volta em que saiu', () => {
    assert.deepEqual(loopsAt([header(), snap(5)]).ended, [{ line: 2, rounds: 0 }]);
    assert.deepEqual(loopsAt([...round, header(), snap(3), snap(5)]).ended, [{ line: 2, rounds: 2 }]);
  });

  it('com um laço dentro do outro, cada um tem a própria conta', () => {
    const outer = snap(1, { code: 'while a:', block: { from: 2, to: 4 } });
    const past = [outer, header({ block: { from: 3, to: 3 } }), snap(3), header({ block: { from: 3, to: 3 } }), snap(3), header({ block: { from: 3, to: 3 } })];
    assert.deepEqual(loopsAt([...past, snap(4)]).ended, [{ line: 2, rounds: 2 }]);
    assert.deepEqual(loopsAt([...past, snap(4), outer, snap(9)]).ended, [{ line: 1, rounds: 1 }]);
    // Os dois acabam no mesmo passo.
    assert.deepEqual(loopsAt([...past, snap(9)]).ended, [{ line: 2, rounds: 2 }, { line: 1, rounds: 1 }]);
  });

  it('a função que o laço chama não encerra a conta', () => {
    const calls = (...names: string[]) => ({ calls: names.map((name) => ({ name, line: 1, vars: [] })) });
    const main = calls('main');
    const past = [header(main), snap(3, main), snap(20, calls('main', 'dobro')), snap(4, main), header(main), snap(5, main)];
    assert.deepEqual(loopsAt(past).ended, [{ line: 2, rounds: 1 }]);
    // O return de dentro do laço leva o laço embora.
    const inside = calls('main', 'busca');
    assert.deepEqual(loopsAt([header(inside), snap(3, inside), snap(30, main)]).ended, [{ line: 2, rounds: 1 }]);
  });

  it('o laço da biblioteca continua aberto enquanto roda a função do aluno que ele chamou', () => {
    const calls = (...names: string[]) => ({ calls: names.map((name) => ({ name, line: 1, vars: [], ...(/^(sort|insertion)$/.test(name) ? { library: true as const } : {}) })) });
    const inside = calls('main', 'sort', 'insertion');
    const round = [header(inside), snap(3, inside), snap(20, calls('main', 'antes'))];
    const past = [...round, ...round, header(inside), snap(5, calls('main', 'sort'))];
    assert.deepEqual(past.flatMap((_, k) => loopsAt(past.slice(0, k + 1)).ended), [{ line: 2, rounds: 2 }]);
  });

  it('com paradas puladas, não inventa a conta', () => {
    assert.deepEqual(loopsAt([...round, snap(5, { jumped: true })]).ended, []);
    assert.deepEqual(loopsAt([...round, header({ skipped: 2 }), snap(5)]).ended, []);
    // A primeira parada foi no meio do laço: as voltas de antes ninguém viu.
    assert.deepEqual(loopsAt([snap(3), snap(4), header()]), { ended: [] });
    assert.deepEqual(loopsAt([snap(3), snap(4), header(), snap(3), header(), snap(5)]).ended, []);
  });

  it('no fim do programa, vale quando a condição deu falsa', () => {
    const last = header({ code: 'while n < 4:', condition: condition('while', 2, 'n < 4', false), finished: {} });
    assert.deepEqual(loopsAt([...round, last]).ended, [{ line: 2, rounds: 1 }]);
    assert.deepEqual(loopsAt([...round, header({ finished: {} })]).ended, []);
  });

  it('laço de uma linha só e do-while ficam de fora', () => {
    assert.deepEqual(loopsAt([snap(2, { code: 'for (;;) x++;', block: { from: 2, to: 2, inline: true } })]), { ended: [] });
    assert.deepEqual(loopsAt([snap(4, { code: '} while (x);', block: { from: 2, to: 3, tail: true } })]), { ended: [] });
  });
});

describe('o que o painel pergunta', () => {
  const frameOf = (...past: Snapshot[]) => {
    const h = new History();
    past.forEach((s) => h.push(s));
    const step = h.current();
    assert.ok(step);
    return makeFrame(step);
  };

  it('no if, se o programa vai entrar; no laço que continua, se vai dar mais uma volta', () => {
    const f = frameOf(snap(1, { code: 'if idade >= 18:', condition: condition('if', 1, 'idade >= 18', false), block: { from: 2, to: 2 } }));
    assert.deepEqual(f.prediction, { kind: 'enter', keyword: 'if', text: 'idade >= 18', answer: false });
    const loop = (result: boolean) => snap(2, { code: 'while n < 4:', condition: condition('while', 2, 'n < 4', result), block: { from: 3, to: 3 } });
    assert.deepEqual(frameOf(loop(true)).prediction, { kind: 'rounds', line: 2 });
    assert.deepEqual(frameOf(loop(true), snap(3), loop(false)).prediction, { kind: 'again', line: 2, text: 'n < 4', answer: false });
  });

  it('a frase que entrega a resposta vem marcada, para o painel esperar o palpite', () => {
    const f = frameOf(snap(1, { code: 'x = 1' }), snap(2, { code: 'if x > 3:', condition: condition('if', 2, 'x > 3', false), scalars: [{ name: 'x', value: '1' }] }));
    assert.equal(f.conditionNotes.length, 1);
    assert.ok(f.explanation.includes(f.conditionNotes[0]));
  });
});

describe('painel: adivinhar antes', () => {
  const click = (doc: Document, id: string) => (doc.getElementById(id) as HTMLButtonElement).click();
  const text = (doc: Document, id: string) => doc.getElementById(id)?.textContent?.trim() ?? '';
  const live = { type: 'controls', live: true, playing: false } as const;
  const iff = snap(2, { code: 'if x > 3:', condition: condition('if', 2, 'x > 3', false), scalars: [{ name: 'x', value: '1' }], block: { from: 3, to: 3 } });

  it('sim ou não: a resposta só aparece depois do palpite, na mesma hora', () => {
    const { doc, stop, errors } = openPanel();
    click(doc, 'predict-toggle');
    stop(snap(1, { code: 'x = 1' }));
    stop(iff);
    assert.equal(text(doc, 'predict-choice-question'), 'Vai entrar no if? x > 3');
    assert.equal(visible(doc, 'condition'), false);
    assert.equal(texts(doc, '#explanation li').some((t) => /fals/.test(t)), false);
    click(doc, 'predict-yes');
    assert.equal(visible(doc, 'predict-choice'), false);
    assert.equal(visible(doc, 'condition'), true);
    assert.equal(texts(doc, '#explanation li').some((t) => /fals/.test(t)), true);
    assert.match(text(doc, 'predict-status'), /^Quase: a condição é falsa.*0 de 1/);
    assert.deepEqual(errors, []);
  });

  it('desligado, a condição aparece como sempre', () => {
    const { doc, stop } = openPanel();
    stop(iff);
    assert.equal(visible(doc, 'condition'), true);
    assert.equal(visible(doc, 'predict'), false);
  });

  it('voltas: o palpite espera o laço acabar, e no meio não pergunta de novo sobre ele', () => {
    const { doc, stop } = openPanel();
    click(doc, 'predict-toggle');
    const loop = (result: boolean) => snap(2, { code: 'while n < 4:', condition: condition('while', 2, 'n < 4', result), block: { from: 3, to: 3 } });
    stop(loop(true));
    assert.equal(text(doc, 'predict-question'), 'Quantas voltas este laço vai dar?');
    (doc.getElementById('predict-input') as HTMLInputElement).value = '2';
    click(doc, 'predict-save');
    assert.match(text(doc, 'predict-status'), /Palpite guardado: 2 voltas/);
    stop(snap(3));
    stop(loop(true));
    assert.equal(visible(doc, 'predict-choice'), false);
    stop(snap(3));
    stop(loop(false));
    stop(snap(4));
    assert.match(text(doc, 'predict-status'), /^Acertou! O laço da linha 2 deu 2 voltas\. 1 de 1/);
  });

  it('com os botões de andar, a pergunta não fala em F10 e o foco vai para "Próxima linha"', () => {
    const { doc, post, stop, sent } = openPanel();
    click(doc, 'predict-toggle');
    post(live);
    stop(snap(1, { code: 'x = 1' }));
    assert.equal(text(doc, 'predict-question'), 'Antes de ir para a próxima linha: quanto vai valer x?');
    (doc.getElementById('predict-input') as HTMLInputElement).value = '1';
    click(doc, 'predict-save');
    assert.equal(doc.activeElement?.id, 'next');
    assert.deepEqual(plain(sent.filter((m) => m.type === 'focus-editor')), []);
    stop(snap(2, { scalars: [{ name: 'x', value: '1' }] }));
    assert.match(text(doc, 'predict-status'), /Acertou! x ficou 1/);
  });
});
