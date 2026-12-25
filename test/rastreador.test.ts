import assert from 'node:assert/strict';
import type * as vscode from 'vscode';
import { debugTracker, type DebugListener } from '../src/debug/tracker';

/** O que o painel ouve, na ordem em que ouviu. */
function listen(type: string) {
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
  const session = { type, customRequest: (command: string, args: { threadId: number }) => Promise.resolve(asked.push(`${command} ${args.threadId}`)) };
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
