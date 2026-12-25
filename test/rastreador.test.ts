import assert from 'node:assert/strict';
import type * as vscode from 'vscode';
import { debugTracker, type DebugListener } from '../src/debug/tracker';

/** O que o painel ouve, na ordem em que ouviu. */
function listen(type: string) {
  const heard: string[] = [];
  const listener: DebugListener = {
    starting: (session) => heard.push(`começa ${session.type}`),
    stopped: (_session, threadId, reason) => heard.push(`parou ${threadId} ${reason}`),
    request: (command) => heard.push(`pedido ${command}`),
    renewed: () => heard.push('renovou'),
    event: (name) => heard.push(`evento ${name}`),
    output: (category, text) => heard.push(`saída ${category} ${text}`),
    terminal: (pid) => heard.push(`terminal ${pid}`),
  };
  return { heard, tracker: debugTracker({ type } as vscode.DebugSession, listener) };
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
});
