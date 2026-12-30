import * as assert from 'node:assert/strict';
import type { Snapshot } from '../src/model/snapshot';
import { axeJs, openPanel, texts, visible } from './panel';

/* O painel do primeiro dia: um botão para rodar, um para andar, variáveis em caixas e a tela do programa. */

const snap = (over: Partial<Snapshot>): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });
// Os objetos vêm do jsdom, que tem os próprios Object e Array.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
const click = (doc: Document, id: string) => (doc.getElementById(id) as HTMLButtonElement).click();
const text = (doc: Document, id: string) => doc.getElementById(id)?.textContent?.trim();
const live = { type: 'controls', live: true, playing: false } as const;

describe('painel: botões de rodar e andar', () => {
  it('antes de rodar, um botão começa o programa aberto no editor', () => {
    const { doc, post, sent, errors } = openPanel();
    assert.equal(visible(doc, 'run-first'), false);
    post({ type: 'controls', run: 'ola.py', live: false, playing: false });
    assert.equal(visible(doc, 'run-first'), true);
    assert.match(text(doc, 'run-file') ?? '', /ola\.py/);
    click(doc, 'run');
    assert.deepEqual(plain(sent.at(-1)), { type: 'run' });
    assert.deepEqual(errors, []);
  });

  it('enquanto o programa abre, não pede um breakpoint a quem acabou de clicar', () => {
    const { doc, post } = openPanel();
    assert.equal(text(doc, 'empty-title'), 'Aguardando um breakpoint');
    post({ type: 'controls', live: false, playing: false, starting: true });
    assert.equal(text(doc, 'empty-title'), 'Abrindo o programa...');
    assert.equal(visible(doc, 'run-first'), false);
  });

  it('com o debugger calado, a linha de status diz o que está acontecendo, e volta ao normal depois', () => {
    const { doc, post, stop } = openPanel();
    post(live);
    stop(snap({}));
    post({ ...live, slow: true });
    assert.equal(text(doc, 'status'), 'O debugger está demorando para responder. Se ele não voltar, pare o programa e rode de novo.');
    post(live);
    assert.equal(text(doc, 'status'), '');
  });

  it('sem um editor que saiba andar (a página salva), os botões não aparecem', () => {
    const { doc, stop } = openPanel();
    stop(snap({ enters: 'soma' }));
    assert.equal(visible(doc, 'controls'), false);
  });

  it('próxima linha, entrar na função e rodar devagar', () => {
    const { doc, post, sent, stop } = openPanel();
    post(live);
    stop(snap({ code: 'x = soma(1, 2)', enters: 'soma' }));
    assert.equal(text(doc, 'next'), 'Próxima linha');
    assert.equal(text(doc, 'into'), 'Entrar em soma()');
    assert.equal(text(doc, 'play'), 'Rodar devagar');
    for (const id of ['next', 'into', 'play']) click(doc, id);
    assert.deepEqual(plain(sent.slice(-3)), [{ type: 'next' }, { type: 'step-into' }, { type: 'play' }]);
    post({ ...live, playing: true });
    assert.equal(text(doc, 'play'), 'Pausar');
    stop(snap({ line: 2 }));
    assert.equal(visible(doc, 'into'), false);
  });

  it('revendo um passo antigo, a próxima linha anda no histórico e não oferece entrar', () => {
    const { doc, post, stop, goto } = openPanel();
    post(live);
    stop(snap({ enters: 'soma' }));
    stop(snap({ line: 2 }));
    goto(1);
    assert.equal(visible(doc, 'next'), true);
    assert.equal(visible(doc, 'into'), false);
    post({ type: 'controls', live: false, playing: false });
    assert.equal(visible(doc, 'next'), true);
  });

  it('no fim, o mesmo botão roda de novo, sem perder o foco do teclado', () => {
    const { doc, post, sent, stop } = openPanel();
    post(live);
    stop(snap({}));
    const next = doc.getElementById('next') as HTMLButtonElement;
    next.focus();
    post({ type: 'session', state: 'ended' });
    post({ type: 'controls', run: 'ola.py', live: false, playing: false });
    assert.equal(text(doc, 'next'), 'Rodar de novo');
    assert.equal(doc.activeElement, next);
    next.click();
    assert.deepEqual(plain(sent.at(-1)), { type: 'run' });
    assert.equal(visible(doc, 'play'), false);
  });

  it('no fim, a linha parada deixa de ser a próxima', () => {
    const { doc, stop } = openPanel();
    stop(snap({ line: 2, code: 'print(1)', finished: {} }));
    assert.deepEqual(texts(doc, '.code-label'), ['Última']);
  });
});

describe('painel: variáveis em caixas', () => {
  it('nome em cima, valor na caixa e o tipo embaixo', () => {
    const { doc, stop } = openPanel();
    stop(snap({ pointers: [{ name: 'idade', value: 18 }], scalars: [{ name: 'nome', value: "'Ana'" }, { name: 'cor', value: 'Cor.AZUL' }] }));
    const rows = [...doc.querySelectorAll('.var')].map((v) => [...v.querySelectorAll('.var-name, .var-value, .var-kind')].map((c) => c.textContent));
    assert.deepEqual(rows, [['idade', '18', 'inteiro'], ['nome', "'Ana'", 'texto'], ['cor', 'Cor.AZUL']]);
    assert.equal(doc.getElementById(doc.getElementById('vars')?.getAttribute('aria-labelledby') ?? '')?.textContent, 'Variáveis');
  });

  it('a que nasceu e a que mudou ficam marcadas', () => {
    const { doc, stop } = openPanel('en');
    stop(snap({}));
    stop(snap({ line: 2, pointers: [{ name: 'idade', value: 18 }] }));
    assert.equal(doc.querySelector('.var')?.className, 'var is-changed is-born');
    stop(snap({ line: 3, pointers: [{ name: 'idade', value: 19 }] }));
    assert.equal(doc.querySelector('.var')?.className, 'var is-changed');
    assert.deepEqual(texts(doc, '.var-kind'), ['whole number']);
  });
});

describe('painel: a tela do programa', () => {
  it('só aparece depois que o programa escreve, com o texto novo marcado', () => {
    const { doc, stop } = openPanel();
    stop(snap({}));
    assert.equal(visible(doc, 'screen'), false);
    stop(snap({ line: 2, printed: 'Oi\n' }));
    stop(snap({ line: 3, printed: 'Tudo <b>bem</b>?\n' }));
    assert.equal(visible(doc, 'screen'), true);
    assert.equal(doc.getElementById('screen-text')?.textContent, 'Oi\nTudo <b>bem</b>?\n');
    assert.deepEqual(texts(doc, '#screen-text .is-fresh'), ['Tudo <b>bem</b>?\n']);
    assert.equal(visible(doc, 'screen-hidden'), false);
  });

  it('o que chega depois da parada entra na tela sem redesenhar o passo', () => {
    const { doc, stop, post } = openPanel();
    stop(snap({}));
    const row = doc.querySelector('.code-line');
    post({ type: 'output', output: { before: '', fresh: 'tarde\n', hidden: 3 } });
    assert.equal(doc.getElementById('screen-text')?.textContent, 'tarde\n');
    assert.match(text(doc, 'screen-hidden') ?? '', /3 linhas/);
    assert.equal(doc.querySelector('.code-line'), row);
  });
});

describe('painel: o programa espera a pessoa digitar', () => {
  it('mostra a pergunta do programa e manda a resposta', () => {
    const { doc, post, sent, stop } = openPanel();
    post(live);
    stop(snap({ code: 'nome = input("Qual é o seu nome? ")' }));
    assert.equal(visible(doc, 'ask'), false);
    post({ type: 'waiting', on: true, question: 'Qual é o seu nome?', canType: true });
    assert.equal(visible(doc, 'ask'), true);
    assert.match(text(doc, 'ask-title') ?? '', /esperando você digitar/);
    assert.equal(doc.querySelector('label[for="ask-input"]')?.textContent, 'Qual é o seu nome?');
    const input = doc.getElementById('ask-input') as HTMLInputElement;
    input.value = 'Ana';
    (doc.getElementById('ask-form') as HTMLFormElement).requestSubmit();
    assert.deepEqual(plain(sent.at(-1)), { type: 'type', text: 'Ana' });
    assert.equal(input.value, '');
    assert.equal(visible(doc, 'ask'), false);
  });

  it('sem terminal reconhecido, manda digitar no terminal em vez de mostrar um campo que não funciona', () => {
    const { doc, post, stop } = openPanel();
    stop(snap({}));
    post({ type: 'waiting', on: true, canType: false });
    assert.equal(visible(doc, 'ask-form'), false);
    assert.match(text(doc, 'ask-terminal') ?? '', /terminal/);
  });

  it('o passo seguinte tira a pergunta', () => {
    const { doc, post, stop } = openPanel();
    stop(snap({}));
    post({ type: 'waiting', on: true, canType: true });
    assert.equal(doc.querySelector('label[for="ask-input"]')?.textContent, 'Sua resposta');
    stop(snap({ line: 2 }));
    assert.equal(visible(doc, 'ask'), false);
  });
});

describe('painel: o que fica à vista', () => {
  it('o teste de mesa rola só a própria tabela: o código e a explicação não saem da tela', () => {
    const { doc, stop } = openPanel();
    const win = doc.defaultView as unknown as { Element: typeof Element };
    const scrolled: string[] = [];
    win.Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.tagName);
    };
    const box = doc.querySelector('.trace-scroll') as HTMLElement;
    const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top }) as DOMRect;
    win.Element.prototype.getBoundingClientRect = function (this: Element) {
      return this === box ? rect(100, 300) : this.tagName === 'TR' ? rect(380, 400) : rect(100, 120);
    };
    stop(snap({ pointers: [{ name: 'i', value: 0 }] }));
    assert.deepEqual(scrolled, []);
    assert.equal(box.scrollTop, 100);
  });

  it('sem variável nenhuma, não repete o que a explicação já disse', () => {
    const { doc, stop } = openPanel();
    stop(snap({}));
    assert.equal(text(doc, 'status'), '');
  });

  it('salvar, comparar e buscar ficam em "Mais opções", fechado', () => {
    const { doc, stop } = openPanel();
    stop(snap({}));
    const more = doc.getElementById('more') as HTMLDetailsElement;
    assert.equal(more.open, false);
    for (const id of ['save-image', 'save-gif', 'save-session', 'compare-session', 'find']) assert.ok(more.querySelector(`#${id}`), id);
    for (const id of ['predict-toggle', 'details-toggle']) assert.equal(more.querySelector(`#${id}`), null, id);
  });
});

describe('painel do primeiro dia: leitor de tela', () => {
  it('o axe-core não acha problema de ARIA nem de rótulo', async function () {
    this.timeout(60_000);
    const { doc, post, stop } = openPanel();
    const win = doc.defaultView as unknown as { eval(code: string): unknown; axe: typeof import('axe-core') };
    win.eval(axeJs);
    const check = async () => {
      const found = await win.axe.run(doc.body, { runOnly: { type: 'tag', values: ['cat.aria', 'cat.forms', 'cat.name-role-value', 'cat.structure'] } });
      assert.deepEqual(plain(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`)), []);
    };
    post({ type: 'controls', run: 'ola.py', live: false, playing: false });
    await check();
    post(live);
    stop(snap({ code: 'nome = input("Nome? ")', enters: 'soma', printed: 'Oi\n', pointers: [{ name: 'idade', value: 18 }], scalars: [{ name: 'nome', value: "'Ana'" }] }));
    post({ type: 'waiting', on: true, question: 'Nome?', canType: true });
    await check();
  });
});
