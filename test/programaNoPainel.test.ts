import * as assert from 'node:assert/strict';
import { ProgramPanel } from '../src/core/programPanel';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import type { ToWebview } from '../src/webview/scopeViewProvider';

/*
 * Os botões do painel sem editor nenhum: o VS Code e o plugin JetBrains ligam a mesma lógica, cada um ao seu
 * debugger. Aqui o debugger é uma lista do que foi pedido a ele, e o relógio só anda quando o teste manda.
 */

type Message<T extends ToWebview['type']> = Extract<ToWebview, { type: T }>;

function setup(over: { source?: string; keyboard?: boolean } = {}) {
  const history = new History();
  const posts: ToWebview[] = [];
  const steps: string[] = [];
  const typed: string[] = [];
  const timers = new Set<{ fn: () => void; ms: number }>();
  let running = false;
  let program: string | undefined = 'ola.py';
  let shown = 0;
  const panel = new ProgramPanel({
    history,
    running: () => running,
    post: (msg) => posts.push(msg),
    show: () => shown++,
    speed: () => 'normal',
    program: () => program,
    step: (kind) => steps.push(kind),
    source: () => over.source,
    keyboard: () => Promise.resolve(over.keyboard === false ? undefined : (line) => typed.push(line)),
    wait: (fn, ms) => {
      const timer = { fn, ms };
      timers.add(timer);
      return () => timers.delete(timer);
    },
  });
  const last = <T extends ToWebview['type']>(type: T) => posts.filter((m) => m.type === type).at(-1) as Message<T> | undefined;
  /** O debugger parou, o painel leu as variáveis e desenhou o passo. */
  const stop = (snap: Partial<Snapshot>) => {
    panel.event('stopped');
    panel.stopped();
    const snapshot: Snapshot = { line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...snap };
    panel.beforeStep(snapshot);
    history.push(snapshot);
    const step = history.current();
    assert.ok(step);
    panel.shown(makeFrame(step, DEFAULT_FRAME_OPTIONS));
    panel.readDone();
    return snapshot;
  };
  const start = () => {
    panel.starting = true;
    running = true;
    history.clear();
    panel.sessionStarted(true);
  };
  const end = (exitCode: number) => {
    panel.event('exited', exitCode);
    panel.event('terminated');
    running = false;
    panel.sessionEnded();
  };
  const tick = async () => {
    for (const timer of [...timers]) {
      timers.delete(timer);
      timer.fn();
    }
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { panel, history, posts, steps, typed, last, stop, start, end, tick, setProgram: (p?: string) => (program = p), redraws: () => shown };
}

describe('botões do painel, em qualquer editor', () => {
  it('oferece rodar o arquivo aberto; rodando, oferece andar', () => {
    const t = setup();
    t.panel.sendControls();
    assert.deepEqual(t.last('controls'), { type: 'controls', run: 'ola.py', live: false, playing: false, page: true });
    t.start();
    assert.equal(t.last('controls')?.starting, true);
    assert.equal(t.last('controls')?.run, undefined);
    t.stop({ line: 1 });
    assert.deepEqual(t.last('controls'), { type: 'controls', live: true, playing: false, page: true });
    t.end(0);
    t.setProgram(undefined);
    t.panel.sendControls();
    assert.equal(t.last('controls')?.run, undefined);
  });

  it('um clique, um passo: o que chega antes da parada não vira dois', () => {
    const t = setup();
    t.start();
    t.stop({ line: 1 });
    assert.equal(t.panel.message({ type: 'next' }), true);
    t.panel.request('next');
    t.panel.message({ type: 'next' });
    assert.deepEqual(t.steps, ['over']);
    t.panel.event('stopped');
    t.panel.stopped();
    t.panel.message({ type: 'step-into' });
    assert.deepEqual(t.steps, ['over'], 'as variáveis ainda estão sendo lidas');
    t.stop({ line: 2 });
    t.panel.message({ type: 'step-into' });
    assert.deepEqual(t.steps, ['over', 'into']);
    assert.equal(t.panel.message({ type: 'back' }), false);
  });

  it('revendo o passado, Próxima linha anda no histórico e não no programa', () => {
    const t = setup();
    t.start();
    t.stop({ line: 1 });
    t.stop({ line: 2 });
    t.history.back();
    t.panel.message({ type: 'next' });
    assert.deepEqual(t.steps, []);
    assert.equal(t.redraws(), 1);
  });

  it('avisa quando o debugger demora a responder, e o aviso some quando a leitura acaba', async () => {
    const t = setup();
    t.start();
    const slow = async (ends: () => void) => {
      t.panel.stopped();
      assert.equal(t.last('controls')?.slow, undefined);
      await t.tick();
      assert.equal(t.last('controls')?.slow, true);
      ends();
      assert.equal(t.last('controls')?.slow, undefined);
    };
    await slow(() => t.stop({ line: 1 }));
    await slow(() => t.panel.readDone());
    // Depois de uma leitura comum, o relógio dela não avisa mais nada.
    t.stop({ line: 2 });
    await t.tick();
    assert.equal(t.last('controls')?.slow, undefined);
    await slow(() => t.end(0));
  });

  it('o play entra nas funções e para num erro', async () => {
    const t = setup();
    t.start();
    t.stop({ line: 1, enters: 'dobro' });
    t.panel.message({ type: 'play' });
    assert.deepEqual(t.steps, ['into']);
    assert.equal(t.last('controls')?.playing, true);
    t.stop({ line: 5, exception: { type: 'IndexError', message: 'x' } });
    await t.tick();
    assert.deepEqual(t.steps, ['into']);
    assert.equal(t.last('controls')?.playing, false);
  });

  it('o que o programa escreve entra no passo da linha que escreveu', () => {
    const t = setup();
    t.start();
    t.stop({ line: 1 });
    t.panel.request('next');
    t.panel.printed('stdout', 'oi\r\n');
    assert.equal(t.last('output'), undefined, 'o programa ainda está andando');
    assert.equal(t.stop({ line: 2 }).printed, 'oi\n');
    t.panel.printed('stdout', 'atrasado\n');
    assert.equal(t.last('output')?.output?.fresh, 'oi\natrasado\n');
    t.panel.printed('console', 'aviso do debugger\n');
    assert.equal(t.history.last()?.printed, 'oi\natrasado\n');
  });

  it('o programa que chegou ao fim ganha o último passo; o que a pessoa parou ou que falhou, não', () => {
    const whole = setup();
    whole.start();
    whole.stop({ line: 1 });
    whole.panel.request('next');
    whole.panel.printed('stdout', 'tchau\n');
    whole.end(0);
    assert.deepEqual(whole.history.last()?.finished, { printed: 'tchau\n' });
    assert.equal(whole.redraws(), 1);
    const failed = setup();
    failed.start();
    failed.stop({ line: 1 });
    failed.end(1);
    assert.equal(failed.history.last()?.finished, undefined);
    const stopped = setup();
    stopped.start();
    stopped.stop({ line: 1 });
    stopped.panel.request('disconnect');
    stopped.end(0);
    assert.equal(stopped.history.last()?.finished, undefined);
  });

  it('avisa que o programa está esperando, leva a resposta e a mostra na tela', async () => {
    const t = setup();
    t.start();
    t.stop({ line: 1, code: 'nome = input("Nome? ")' });
    t.panel.request('next');
    t.panel.printed('stdout', 'Nome? ');
    await t.tick();
    assert.deepEqual(t.last('waiting'), { type: 'waiting', on: true, question: 'Nome?', canType: true });
    t.panel.message({ type: 'type', text: 'Ana\n' });
    await t.tick();
    assert.deepEqual(t.typed, ['Ana ']);
    assert.equal(t.last('waiting')?.on, false);
    assert.equal(t.stop({ line: 2 }).printed, 'Nome? Ana \n');
  });

  it('numa máquina lenta, a pergunta que chega depois do campo entra nele', async () => {
    const t = setup();
    t.start();
    t.stop({ line: 1, code: 'nome = input("Nome? ")' });
    t.panel.request('next');
    await t.tick();
    assert.deepEqual(t.last('waiting'), { type: 'waiting', on: true, question: undefined, canType: true });
    t.panel.printed('stdout', 'Nome? ');
    await t.tick();
    assert.deepEqual(t.last('waiting'), { type: 'waiting', on: true, question: 'Nome?', canType: true });
  });

  it('a pergunta pode estar numa função que o passo rodou inteira', async () => {
    const t = setup({ source: 'def ler():\n    return input("Idade? ")\nidade = ler()\n', keyboard: false });
    t.start();
    t.stop({ line: 3, code: 'idade = ler()' });
    t.panel.request('next');
    t.panel.printed('stdout', 'Idade? ');
    await t.tick();
    assert.deepEqual(t.last('waiting'), { type: 'waiting', on: true, question: 'Idade?', canType: false });
    t.panel.message({ type: 'type', text: '18' });
    await t.tick();
    assert.deepEqual(t.typed, []);
  });

  it('a pergunta escrita numa linha aparece quando a linha seguinte lê a resposta', async () => {
    const t = setup();
    t.start();
    t.stop({ line: 1, code: 'System.out.print("Nome? ");', file: '/p/Ola.java' });
    t.panel.request('next');
    t.panel.printed('stdout', 'Nome? ');
    assert.equal(t.stop({ line: 2, code: 'String nome = sc.nextLine();', file: '/p/Ola.java' }).printed, 'Nome? ');
    t.panel.request('next');
    await t.tick();
    assert.deepEqual(t.last('waiting'), { type: 'waiting', on: true, question: 'Nome?', canType: true });
    // Respondida no terminal, sem passar pelo painel: o que vem depois começa em outra linha.
    assert.equal(t.stop({ line: 3 }).printed, '\n');
  });

  it('um texto sem fim de linha não vira pergunta de uma linha que só demora', async () => {
    const t = setup({ source: 'System.out.print("Carregando");\nespera();\nString nome = sc.nextLine();\n' });
    t.start();
    t.stop({ line: 1, code: 'System.out.print("Carregando");', file: '/p/Ola.java' });
    t.panel.request('next');
    t.panel.printed('stdout', 'Carregando');
    t.stop({ line: 2, code: 'espera();', file: '/p/Ola.java' });
    t.panel.request('next');
    await t.tick();
    assert.equal(t.last('waiting'), undefined);
  });

  it('o erro que não deixou começar volta quando o painel reabre, até o programa rodar', () => {
    const t = setup();
    const problem = { file: '/p/ola.py', line: 2, title: 'x', sentences: [], raw: '' };
    t.panel.showBroken(() => problem);
    assert.equal(t.last('broken')?.problem, problem);
    t.posts.length = 0;
    t.panel.resend();
    assert.equal(t.last('broken')?.problem, problem);
    t.posts.length = 0;
    t.start();
    t.panel.resend();
    assert.equal(t.last('broken'), undefined);
  });

  it('diz a quem abriu o programa se ele parou em alguma linha', () => {
    const t = setup();
    t.start();
    t.panel.printed('stderr', 'SyntaxError: x\n');
    assert.equal(t.panel.everStopped, false);
    assert.equal(t.panel.errors, 'SyntaxError: x\n');
    t.stop({ line: 1 });
    assert.equal(t.panel.everStopped, true);
  });
});
