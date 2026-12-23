import * as assert from 'node:assert/strict';
import { InputWatch } from '../src/core/inputWatch';
import { ProgramOutput } from '../src/core/programOutput';
import { ProgramPhase } from '../src/core/programPhase';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';

/*
 * "Ver rodando": um clique no lugar de breakpoint, F5 e F10. Quem está no primeiro dia não sabe
 * o que é um breakpoint, e o painel não pode depender disso para mostrar alguma coisa.
 */

describe('ver rodando: a tela do programa', () => {
  it('junta os pedaços que o debugger manda e entrega uma vez só', () => {
    const out = new ProgramOutput();
    out.add('stdout', 'Olá,');
    out.add('stdout', ' Ana\r\n');
    assert.equal(out.take(), 'Olá, Ana\n');
    assert.equal(out.take(), undefined);
  });

  it('não mistura avisos do debugger, erros nem telemetria', () => {
    const out = new ProgramOutput();
    out.add('stderr', 'Debugger warning: frozen modules');
    out.add('console', 'Uncaught');
    out.add('telemetry', '{}');
    out.add(undefined, 'attached');
    out.add('important', 'x');
    assert.equal(out.take(), undefined);
  });

  it('tira as cores do terminal e corta um texto enorme pelo começo', () => {
    const out = new ProgramOutput();
    out.add('stdout', '\x1b[31mvermelho\x1b[0m\n');
    assert.equal(out.take(), 'vermelho\n');
    out.add('stdout', `${'x'.repeat(9000)}fim`);
    const text = out.take() ?? '';
    assert.equal(text.length, 4000);
    assert.ok(text.endsWith('fim'));
  });

  it('a pergunta do input é o fim da linha que ficou aberta', () => {
    const out = new ProgramOutput();
    out.add('stdout', 'Bem-vinda\nQual é o seu nome? ');
    assert.equal(out.question, 'Qual é o seu nome?');
    out.add('stdout', '\n');
    assert.equal(out.question, undefined);
  });
});

describe('ver rodando: o programa está parado, andando ou acabou?', () => {
  it('um pedido de passo põe o programa para andar, e a parada devolve', () => {
    const p = new ProgramPhase();
    assert.equal(p.moving, false);
    p.request('next');
    assert.equal(p.moving, true);
    p.event('stopped');
    assert.equal(p.moving, false);
    p.request('variables');
    assert.equal(p.moving, false);
  });

  it('sabe se o programa acabou sozinho ou se a pessoa parou', () => {
    const alone = new ProgramPhase();
    alone.request('next');
    alone.event('terminated');
    assert.equal(alone.finished, true);
    // O VS Code manda disconnect depois do terminated: não foi a pessoa.
    alone.request('disconnect');
    assert.equal(alone.finished, true);
    // Erro sem pausa: o programa não chegou ao fim.
    const broke = new ProgramPhase();
    broke.request('continue');
    broke.event('exited', 1);
    broke.event('terminated');
    assert.equal(broke.finished, false);
    const stopped = new ProgramPhase();
    stopped.request('terminate');
    stopped.event('terminated');
    assert.equal(stopped.finished, false);
  });
});

describe('ver rodando: o programa espera alguém digitar', () => {
  function setup() {
    const log: string[] = [];
    let asking = true;
    let timer: { fn: () => void; ms: number } | undefined;
    const watch = new InputWatch({
      asking: () => asking,
      changed: (on) => log.push(on ? 'pergunta' : 'some'),
      wait: (fn, ms) => {
        const mine = { fn, ms };
        timer = mine;
        return () => {
          if (timer === mine) timer = undefined;
        };
      },
    });
    const tick = () => {
      const t = timer;
      timer = undefined;
      t?.fn();
      return t?.ms;
    };
    return { log, watch, tick, setAsking: (on: boolean) => (asking = on) };
  }

  it('só pergunta depois de um instante sem parada: a linha rápida não pisca o campo', () => {
    const { log, watch, tick } = setup();
    watch.moved();
    watch.stopped();
    assert.equal(tick(), undefined);
    watch.moved();
    tick();
    assert.deepEqual(log, ['pergunta']);
    watch.stopped();
    assert.deepEqual(log, ['pergunta', 'some']);
  });

  it('uma conta demorada não é uma pergunta; a pergunta que chega depois conta', () => {
    const { log, watch, tick, setAsking } = setup();
    setAsking(false);
    watch.moved();
    tick();
    assert.deepEqual(log, []);
    setAsking(true);
    watch.printed();
    tick();
    assert.deepEqual(log, ['pergunta']);
  });

  it('depois da resposta, dá mais tempo para o programa andar antes de perguntar outra vez', () => {
    const { log, watch, tick } = setup();
    watch.moved();
    const first = tick() ?? 0;
    watch.typed();
    assert.deepEqual(log, ['pergunta', 'some']);
    assert.ok((tick() ?? 0) > first);
    assert.deepEqual(log, ['pergunta', 'some', 'pergunta']);
  });

  it('saída com o programa parado não abre pergunta', () => {
    const { log, watch, tick } = setup();
    watch.printed();
    assert.equal(tick(), undefined);
    assert.deepEqual(log, []);
  });
});

describe('ver rodando: o passo final', () => {
  const snap = (over: Partial<Snapshot>): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });
  function lastFrame(snapshots: Snapshot[], language: 'pt' | 'en' = 'pt') {
    const history = new History();
    snapshots.forEach((s) => history.push(s));
    const step = history.current();
    assert.ok(step);
    return makeFrame(step, { ...DEFAULT_FRAME_OPTIONS, language });
  }

  it('o que a última linha escreveu aparece, mesmo sem outra parada', () => {
    const steps = [snap({ code: 'nome = "Ana"' }), snap({ line: 2, code: 'print("Oi,", nome)', printed: 'Começo\n', finished: { printed: 'Oi, Ana\n' } })];
    const frame = lastFrame(steps);
    assert.deepEqual(frame.output, { before: 'Começo\n', fresh: 'Oi, Ana\n', hidden: 0 });
    assert.equal(frame.finished, true);
    assert.equal(frame.explanation.at(-1), 'O programa seguiu da linha 2 até o fim e terminou.');
    assert.equal(lastFrame(steps, 'en').explanation.at(-1), 'The program went on from line 2 to the end and finished.');
  });
});
