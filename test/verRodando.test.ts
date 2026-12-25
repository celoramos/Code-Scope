import * as assert from 'node:assert/strict';
import { canRun, runConfig } from '../src/core/runConfig';
import { InputWatch } from '../src/core/inputWatch';
import { Player, readingTime } from '../src/core/player';
import { ProgramOutput } from '../src/core/programOutput';
import { nextOutside, outsideProgram, ProgramPhase, sameRun } from '../src/core/programPhase';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import { seenEditor } from '../src/core/seenEditor';
import { run } from './gdb';

/*
 * "Ver rodando": um clique no lugar de breakpoint, F5 e F10. Quem está no primeiro dia não sabe
 * o que é um breakpoint, e o painel não pode depender disso para mostrar alguma coisa.
 */

describe('ver rodando: a configuração de um clique', () => {
  it('Python para na primeira linha e manda para o painel o que o print escreve', () => {
    assert.deepEqual(runConfig('/p/ola.py', 'print("oi")'), {
      type: 'debugpy',
      request: 'launch',
      name: 'Code Scope: ola.py',
      program: '/p/ola.py',
      console: 'integratedTerminal',
      redirectOutput: true,
      stopOnEntry: true,
      justMyCode: true,
    });
  });

  it('JavaScript também, sem entrar no código do Node', () => {
    const config = runConfig('C:\\p\\ola.mjs', 'console.log(1)');
    assert.equal(config?.type, 'node');
    assert.equal(config?.name, 'Code Scope: ola.mjs');
    assert.equal(config?.stopOnEntry, true);
    assert.deepEqual(config?.skipFiles, ['<node_internals>/**', '**/node_modules/**']);
  });

  it('Java usa o terminal só quando o programa lê do teclado: no console ele não aceita digitar', () => {
    const quiet = 'class Ola { public static void main(String[] a) { System.out.println(1); } }';
    assert.equal(runConfig('/p/Ola.java', quiet)?.console, 'internalConsole');
    assert.equal(runConfig('/p/Ola.java', `${quiet}\n// Scanner s; s.nextInt()`)?.console, 'internalConsole');
    assert.equal(runConfig('/p/Ola.java', 'class Ola {\n  int n = entrada.nextInt();\n}')?.console, 'integratedTerminal');
    assert.equal(runConfig('/p/Ola.java', quiet)?.mainClass, '/p/Ola.java');
  });

  it('Java escreve em UTF-8 no console, que lê UTF-8: sem isto, "Olá" chega quebrado no Windows', () => {
    const quiet = runConfig('/p/Ola.java', 'class Ola {}');
    assert.equal(quiet?.encoding, 'UTF-8');
    assert.match(String(quiet?.vmArgs), /-Dstdout\.encoding=UTF-8/);
    // No terminal, quem manda é a codificação do próprio terminal.
    const asks = runConfig('/p/Ola.java', 'int n = entrada.nextInt();');
    assert.equal(asks?.encoding, undefined);
    assert.equal(asks?.vmArgs, undefined);
  });

  it('linguagem que precisa compilar ou de projeto fica com o breakpoint e o F5', () => {
    for (const file of ['/p/a.c', '/p/a.cpp', '/p/a.cs', '/p/a.go', '/p/a.txt', '/p/py', '']) {
      assert.equal(canRun(file), false, file);
      assert.equal(runConfig(file, ''), undefined, file);
    }
    for (const file of ['/p/a.py', '/p/A.java', '/p/a.js', '/p/a.cjs', '/p/a.mjs', '/p/A.PY']) assert.equal(canRun(file), true, file);
  });
});

describe('ver rodando: play devagar', () => {
  function setup(answers: boolean[] = []) {
    const log: string[] = [];
    let timer: { fn: () => void; ms: number } | undefined;
    const player = new Player({
      advance: () => {
        log.push('anda');
        return answers.shift() ?? true;
      },
      changed: (playing) => log.push(playing ? 'tocando' : 'parado'),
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
    return { log, player, tick, waiting: () => timer !== undefined };
  }

  it('anda na hora do clique e depois espera a pessoa ler cada passo', () => {
    const { log, player, tick } = setup();
    player.toggle();
    assert.deepEqual(log, ['tocando', 'anda']);
    player.shown(3000);
    assert.equal(tick(), 3000);
    assert.deepEqual(log, ['tocando', 'anda', 'anda']);
  });

  it('não pede outro passo enquanto o anterior não aparece', () => {
    const { player, waiting } = setup();
    player.toggle();
    assert.equal(waiting(), false);
  });

  it('pausar cancela o passo que ia vir', () => {
    const { log, player, tick } = setup();
    player.toggle();
    player.shown(3000);
    player.toggle();
    assert.equal(tick(), undefined);
    assert.deepEqual(log, ['tocando', 'anda', 'parado']);
  });

  it('para sozinho quando não há mais para onde ir', () => {
    const { log, player, tick } = setup([true, false]);
    player.toggle();
    player.shown(1000);
    tick();
    assert.deepEqual(log, ['tocando', 'anda', 'anda', 'parado']);
    assert.equal(player.playing, false);
  });

  it('um passo mostrado com o play desligado não liga nada', () => {
    const { log, player, waiting } = setup();
    player.shown(1000);
    player.stop();
    assert.equal(waiting(), false);
    assert.deepEqual(log, []);
  });

  it('o passo que já está esperando recomeça a contar quando outro aparece', () => {
    const { log, player, tick } = setup();
    player.toggle();
    player.shown(1000);
    player.shown(2000);
    assert.equal(tick(), 2000);
    assert.deepEqual(log, ['tocando', 'anda', 'anda']);
  });

  it('o tempo cresce com o texto, com piso e teto, e segue a velocidade das animações', () => {
    const short = readingTime(['i foi de 0 para 1.'], 'normal');
    const long = readingTime(['x'.repeat(120)], 'normal');
    assert.ok(short >= 1500 && short < long, `${short} ${long}`);
    assert.equal(readingTime([''], 'normal'), 1500);
    assert.equal(readingTime(['x'.repeat(5000)], 'normal'), 7000);
    assert.equal(readingTime(['x'.repeat(5000)], 'slow'), 14000);
    assert.equal(readingTime(['x'.repeat(5000)], 'fast'), 3500);
    // Sem animação não quer dizer sem tempo para ler.
    assert.equal(readingTime(['x'.repeat(5000)], 'off'), 7000);
  });
});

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

describe('ver rodando: qual é o arquivo que a pessoa está vendo', () => {
  const editor = (uri: string, isUntitled = false) => ({ document: { isUntitled, uri: { scheme: uri.split(':')[0], toString: () => uri } } });
  const [ola, notas, saida, novo] = [editor('file:///p/ola.py'), editor('file:///p/notas.txt'), editor('output:golang.go.Go.log'), editor('untitled:Untitled-1', true)];

  it('é o editor ativo, salvo ou ainda sem nome', () => {
    assert.equal(seenEditor(ola, [ola, notas], 'file:///p/ola.py'), ola);
    assert.equal(seenEditor(novo, [novo], 'untitled:Untitled-1'), novo);
  });

  it('com a aba Saída como editor ativo, é o arquivo da aba aberta', () => {
    assert.equal(seenEditor(saida, [saida, notas, ola], 'file:///p/ola.py'), ola);
    assert.equal(seenEditor(undefined, [notas, ola], 'file:///p/ola.py'), ola);
  });

  it('sem arquivo na aba aberta, não há como saber', () => {
    assert.equal(seenEditor(saida, [saida, ola], undefined), undefined);
    assert.equal(seenEditor(saida, [saida], 'output:golang.go.Go.log'), undefined);
  });
});

describe('ver rodando: a parada depois do fim do main', () => {
  const frame = (path?: string) => (path === undefined ? {} : { source: { path } });

  it('no encerramento do Java não sobra arquivo do aluno na pilha', () => {
    assert.equal(outsideProgram([frame()]), true);
    assert.equal(outsideProgram([frame('jdt://contents/java.base/java.lang/Thread.java?=x/C:/jdk')]), true);
  });

  it('código da biblioteca chamado pelo aluno ainda é o programa dele', () => {
    assert.equal(outsideProgram([frame(), frame('c:\\aulas\\Ola.java')]), false);
    assert.equal(outsideProgram([frame('jdt://contents/java.base/java.util/ArrayList.java'), frame('/home/ana/Ola.java')]), false);
  });

  it('sem pilha para ler, não dá para dizer que acabou', () => {
    assert.equal(outsideProgram([]), false);
  });

  it('no Node, o quadro sem arquivo e os internos dele também são de fora', () => {
    assert.equal(outsideProgram([frame(), frame('<node_internals>/internal/process/promises'), frame('<node_internals>/internal/process/task_queues')]), true);
  });

  it('a sessão filha, que é a que para no JavaScript, é do mesmo programa', () => {
    const own = {};
    const child = { parentSession: own };
    assert.equal(sameRun(own, own), true);
    assert.equal(sameRun(child, own), true);
    assert.equal(sameRun({ parentSession: child }, own), true);
    assert.equal(sameRun({}, own), false);
    assert.equal(sameRun({ parentSession: {} }, own), false);
    assert.equal(sameRun({}, undefined), false);
  });

  it('o Java segue até o fim; no JavaScript ainda pode vir um callback, então anda mais um passo, com limite', () => {
    assert.equal(nextOutside('java', 0), 'continue');
    assert.equal(nextOutside('pwa-node', 0), 'stepOver');
    assert.equal(nextOutside('node', 3), 'stepOver');
    assert.equal(nextOutside('pwa-node', 1000), 'continue');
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

  it('o passo diz em que função dá para entrar', () => {
    assert.equal(lastFrame([snap({ enters: 'soma' })]).enters, 'soma');
    // O programa já passou dali: não há mais onde entrar.
    assert.equal(lastFrame([snap({ enters: 'soma', finished: {} })]).enters, undefined);
  });

  it('a coleta anota a função do arquivo que a linha chama', async () => {
    const source = 'int dobro(int n) {\n  return n * 2;\n}\nint main() {\n  int x = dobro(3);\n  return 0;\n}\n';
    const [a, b] = await run(source, [[{ fn: 'main', line: 5, vars: { x: ['int', '0'] } }], [{ fn: 'main', line: 6, vars: { x: ['int', '6'] } }]]);
    assert.equal(a.enters, 'dobro');
    assert.equal(b.enters, undefined);
  });
});
