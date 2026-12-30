import assert from 'node:assert/strict';
import { mock } from 'node:test';
import type * as vscode from 'vscode';
import { panicAtEntry } from '../src/debug/exceptionFilters';
import { debugTracker, type DebugListener } from '../src/debug/tracker';

/** O que o painel ouve, na ordem em que ouviu. */
function listen(type: string, more: object = {}) {
  const heard: string[] = [];
  const asked: string[] = [];
  const listener: DebugListener = {
    starting: (session) => heard.push(`começa ${session.type}`),
    stopped: (_session, threadId, reason, text) => heard.push(`parou ${threadId} ${reason}${text ? ` ${text}` : ''}`),
    request: (command) => heard.push(`pedido ${command}`),
    renewed: () => heard.push('renovou'),
    event: (name) => heard.push(`evento ${name}`),
    output: (category, text) => heard.push(`saída ${category} ${text}`),
    terminal: (pid) => heard.push(`terminal ${pid}`),
  };
  const session = { type, ...more, customRequest: (command: string, args?: { threadId: number }) => Promise.resolve(asked.push(args ? `${command} ${args.threadId}` : command)) };
  return { heard, asked, tracker: debugTracker(session as unknown as vscode.DebugSession, listener) };
}

describe('conversa entre o editor e o debugger', () => {
  it('avisa que a sessão começa antes da primeira mensagem do debugger', () => {
    const { heard, tracker } = listen('pwa-node');
    tracker.onWillStartSession?.();
    tracker.onDidSendMessage?.({ type: 'event', event: 'output', body: { category: 'stderr', output: 'SyntaxError' } });
    tracker.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 1, reason: 'exception' } });
    assert.deepEqual(heard, ['começa pwa-node', 'saída stderr SyntaxError', 'evento output', 'evento stopped', 'parou 1 exception']);
  });

  it('conta os pedidos do editor e o terminal que ele abriu', () => {
    const { heard, tracker } = listen('lua');
    tracker.onWillReceiveMessage?.({ type: 'request', command: 'stackTrace', arguments: { levels: 1 } });
    tracker.onWillReceiveMessage?.({ type: 'response', command: 'runInTerminal', body: { shellProcessId: 7 } });
    assert.deepEqual(heard, ['pedido stackTrace', 'renovou', 'terminal 7']);
  });

  it('no Python, o que o processo filho escreve já vem pela sessão do programa, e a dele não repete', () => {
    const said = (type: string, more: object) => {
      const { heard, tracker } = listen(type, more);
      tracker.onDidSendMessage?.({ type: 'event', event: 'output', body: { category: 'stdout', output: '6' } });
      return heard.filter((h) => h.startsWith('saída'));
    };
    const opened = { configuration: { request: 'launch' } };
    const child = { configuration: { request: 'attach' }, parentSession: opened };
    assert.deepEqual(said('debugpy', opened), ['saída stdout 6']);
    assert.deepEqual(said('debugpy', child), []);
    assert.deepEqual(said('debugpy', { configuration: { request: 'attach' }, parentSession: child }), [], 'o neto');
    // Num programa que já estava aberto, cada processo só conta o que ele mesmo escreveu. No JavaScript, sempre.
    assert.deepEqual(said('debugpy', { ...child, parentSession: { configuration: { request: 'attach' } } }), ['saída stdout 6']);
    assert.deepEqual(said('pwa-node', { configuration: { request: 'launch' }, parentSession: opened }), ['saída stdout 6']);
  });

  describe('na tela do programa, só o que ele escreveu', () => {
    const run = (type: string) => {
      const { heard, tracker } = listen(type);
      return {
        tracker,
        prints: (output: string, category = 'stdout') => tracker.onDidSendMessage?.({ type: 'event', event: 'output', body: { category, output } }),
        said: () => heard.filter((h) => h.startsWith('saída')),
      };
    };
    const terminal = { type: 'response', command: 'runInTerminal', body: { shellProcessId: 7 } };

    it('em C, quem tem terminal escreve lá, e o que vem pela sessão é conversa do gdb', () => {
      const { tracker, prints, said } = run('cppdbg');
      tracker.onWillReceiveMessage?.(terminal);
      for (const line of ['=thread-group-added,id="i1"\n', '\n', 'Thread 1 hit Breakpoint 1, main () at troca.c:10\n', '10\t    int x = 3;\n', '[Inferior 1 (process 46564) exited normally]\n']) prints(line);
      assert.deepEqual(said(), []);
    });

    it('em C sem terminal, como no macOS, a sessão traz o que o programa escreveu', () => {
      const { prints, said } = run('cppdbg');
      prints('5 3\n');
      assert.deepEqual(said(), ['saída stdout 5 3\n']);
    });

    it('em Python, o terminal e a sessão recebem a mesma saída', () => {
      const { tracker, prints, said } = run('debugpy');
      tracker.onWillReceiveMessage?.(terminal);
      prints('6\n');
      assert.deepEqual(said(), ['saída stdout 6\n']);
    });

    it('em Go, o que vem antes de o programa começar é do Delve', () => {
      const { tracker, prints, said } = run('go');
      prints('DAP server listening at: 127.0.0.1:55833\n');
      prints('Building .\\main.go\n');
      prints('.\\main.go:5:2: undefined: x\n', 'stderr');
      tracker.onWillReceiveMessage?.({ type: 'request', command: 'configurationDone' });
      prints('Building a house\n');
      assert.deepEqual(said(), ['saída stderr .\\main.go:5:2: undefined: x\n', 'saída stdout Building a house\n']);
    });
  });

  it('o debugger do Lua às vezes fecha sem avisar que o programa acabou', () => {
    const end = { type: 'event', event: 'terminated', body: { restart: false } };
    const lost = listen('lua');
    lost.tracker.onExit?.(0, undefined);
    assert.deepEqual(lost.heard, ['evento terminated']);
    const told = listen('lua');
    told.tracker.onDidSendMessage?.(end);
    told.tracker.onExit?.(0, undefined);
    assert.deepEqual(told.heard, ['evento terminated'], 'avisou duas vezes');
    // Quebrou, ou é de outra linguagem: não dá para dizer que o programa terminou.
    for (const [type, code] of [['lua', 1], ['lua', undefined], ['lldb', 0]] as const) {
      const { heard, tracker } = listen(type);
      tracker.onExit?.(code, undefined);
      assert.deepEqual(heard, []);
    }
  });

  it('Lua: o disconnect de quando o debugger já fechou não é a pessoa parando o programa', () => {
    const ask = (command: string) => ({ type: 'request', command });
    const stop = { type: 'event', event: 'stopped', body: { reason: 'step', threadId: 1 } };
    const run = (type: string, ...commands: string[]) => {
      const { heard, tracker } = listen(type);
      tracker.onDidSendMessage?.(stop);
      heard.length = 0;
      for (const c of commands) tracker.onWillReceiveMessage?.(ask(c));
      return heard;
    };
    // O programa acabou no next. O VS Code pode mandar o disconnect antes de avisar que o debugger fechou.
    assert.deepEqual(run('lua', 'next', 'disconnect'), ['pedido next']);
    // Parado numa linha, ou depois do terminate, foi a pessoa.
    assert.deepEqual(run('lua', 'disconnect'), ['pedido disconnect']);
    assert.deepEqual(run('lua', 'next', 'terminate'), ['pedido next', 'pedido terminate']);
    assert.deepEqual(run('debugpy', 'next', 'disconnect'), ['pedido next', 'pedido disconnect']);
  });

  it('o debugger do Lua às vezes só lê um pedido quando chega outro', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const run = (type: string) => {
        const { asked, tracker } = listen(type);
        const ask = (seq: number, command = 'variables') => tracker.onWillReceiveMessage?.({ type: 'request', seq, command });
        const reply = (seq: number) => tracker.onDidSendMessage?.({ type: 'response', request_seq: seq, command: 'variables' });
        return { asked, ask, reply, tracker };
      };
      const { asked, ask, reply, tracker } = run('lua');
      ask(69);
      ask(70);
      reply(69);
      mock.timers.tick(900);
      assert.deepEqual(asked, [], 'empurrou um pedido que ainda estava no prazo');
      mock.timers.tick(200);
      assert.deepEqual(asked, ['threads'], 'não empurrou o pedido parado');
      reply(70);
      mock.timers.tick(5000);
      assert.deepEqual(asked, ['threads'], 'empurrou sem ter pedido parado');
      // Uma variável enorme demora de verdade: ele não insiste para sempre.
      ask(71);
      for (let second = 0; second < 60; second++) mock.timers.tick(1000);
      const tries = asked.length;
      assert.ok(tries > 2 && tries < 8, `empurrou ${tries} vezes`);
      // A sessão acabou com um pedido sem resposta.
      const closed = run('lua');
      closed.ask(1);
      closed.tracker.onExit?.(0, undefined);
      // Quem abre o programa é este pedido, e ele demora.
      const opening = run('lua');
      opening.ask(1, 'launch');
      const other = run('lldb');
      other.ask(1);
      mock.timers.tick(5000);
      assert.deepEqual([closed.asked, opening.asked, other.asked], [[], [], []]);
      tracker.onExit?.(0, undefined);
    } finally {
      mock.timers.reset();
    }
  });

  const stops = (heard: string[]) => heard.filter((h) => h.startsWith('parou'));

  it('o Dart conta o erro no próprio aviso da parada', () => {
    const { heard, tracker } = listen('dart');
    tracker.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 1, reason: 'exception', text: 'StateError (Bad state: No element)' } });
    assert.deepEqual(stops(heard), ['parou 1 exception StateError (Bad state: No element)']);
  });

  it('o panic do Rust para num breakpoint do debugger, que não é da pessoa', () => {
    const { heard, tracker } = listen('lldb');
    tracker.onDidSendMessage?.({ type: 'response', command: 'setExceptionBreakpoints', body: { breakpoints: [{ id: 1 }] } });
    tracker.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 7, reason: 'breakpoint', hitBreakpointIds: [2] } });
    tracker.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 7, reason: 'breakpoint', hitBreakpointIds: [1] } });
    assert.deepEqual(stops(heard), ['parou 7 breakpoint', 'parou 7 exception']);
  });

  it('no Windows, a marca de parada do próprio CodeLLDB não é erro do programa', () => {
    const { heard, tracker } = listen('lldb');
    const stop = (description: string) => tracker.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 7, reason: 'exception', description } });
    stop('Exception 0x80000003 encountered at address 0x7ff7a5a21aca');
    stop('Exception 0xc0000005 encountered at address 0x0: Access violation reading location 0x0');
    assert.deepEqual(stops(heard), ['parou 7 step', 'parou 7 exception']);
  });

  it('no Windows, o breakpoint do panic do Rust vai para a entrada da função', () => {
    const marked = { filters: [], filterOptions: [{ filterId: 'rust_panic' }] };
    const skip = (on: boolean) => ['evaluate', { expression: `settings set target.skip-prologue ${on}`, context: '_command' }];
    assert.deepEqual(panicAtEntry(marked, 'lldb', 'win32'), [skip(false), ['setExceptionBreakpoints', marked], skip(true)]);
    assert.ok(panicAtEntry({ filters: ['rust_panic'] }, 'lldb', 'win32'));
    // A pessoa desmarcou, é C++, ou é um sistema em que o breakpoint já cai no lugar certo.
    assert.equal(panicAtEntry({ filters: ['cpp_throw'], filterOptions: [] }, 'lldb', 'win32'), undefined);
    assert.equal(panicAtEntry(undefined, 'lldb', 'win32'), undefined);
    assert.equal(panicAtEntry(marked, 'lldb', 'linux'), undefined);
    assert.equal(panicAtEntry(marked, 'cppvsdbg', 'win32'), undefined);
  });

  it('o Ruby avisa o erro numa mensagem, e a parada seguinte é a dele', () => {
    const { heard, tracker } = listen('rdbg');
    const stop = () => tracker.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 1, reason: 'step' } });
    stop();
    tracker.onDidSendMessage?.({ type: 'event', event: 'output', body: { category: 'console', output: "Enter postmortem mode with #<NoMethodError: undefined method 'upcase' for nil>\n" } });
    tracker.onDidSendMessage?.({ type: 'event', event: 'output', body: { category: 'console', output: '  /p/ola.rb:3:in <main>\n' } });
    stop();
    assert.deepEqual(stops(heard), ['parou 1 step', "parou 1 exception #<NoMethodError: undefined method 'upcase' for nil>"]);
  });

  it('o exit do Ruby não é erro: o programa segue até o fim, sem mostrar a parada', () => {
    const { heard, asked, tracker } = listen('rdbg');
    tracker.onDidSendMessage?.({ type: 'event', event: 'output', body: { category: 'console', output: 'Enter postmortem mode with #<SystemExit: exit>\n' } });
    tracker.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 3, reason: 'step' } });
    assert.deepEqual([stops(heard), asked], [[], ['continue 3']]);
  });
});
