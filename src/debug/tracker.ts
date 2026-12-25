import type * as vscode from 'vscode';
import { waitsForUser } from '../core/stopSequence';

/** O que o painel precisa saber da conversa entre o editor e o debugger. */
export interface DebugListener {
  /**
   * A conversa com o debugger vai abrir. Vem antes de qualquer mensagem dele; o onDidStartDebugSession do editor,
   * não: numa máquina lenta, ele chega depois da primeira saída e até da primeira parada.
   */
  starting(session: vscode.DebugSession): void;
  /** reason vem do evento: "breakpoint", "step", "exception"... */
  stopped(session: vscode.DebugSession, threadId: number | undefined, reason: string | undefined): void;
  /** Pedido do editor: "next", "continue", "disconnect"... */
  request(command: string): void;
  /** O editor pediu a pilha, e o debugger jogou fora as referências que já tinha dado. */
  renewed(): void;
  event(name: string, exitCode: number | undefined): void;
  output(category: string | undefined, text: string | undefined): void;
  /** O programa foi aberto num terminal do editor; pid é o do shell desse terminal. */
  terminal(pid: number | undefined): void;
}

interface DapMessage {
  type?: string;
  event?: string;
  command?: string;
  arguments?: { startFrame?: number; levels?: number };
  body?: { threadId?: number; reason?: string; exitCode?: number; category?: string; output?: string; shellProcessId?: number };
}

/** Conta ao painel a conversa de uma sessão, de qualquer adaptador. */
export function debugTracker(session: vscode.DebugSession, listener: DebugListener): vscode.DebugAdapterTracker {
  return {
    onWillStartSession: () => listener.starting(session),
    onWillReceiveMessage(m: DapMessage) {
      if (m.type === 'request' && m.command) listener.request(m.command);
      // O debugger do Lua trata o pedido do quadro do topo como começo de parada (worker.lua, CMD.stackTrace).
      if (session.type === 'lua' && m.command === 'stackTrace' && !m.arguments?.startFrame && m.arguments?.levels === 1) listener.renewed();
      // Quem abre o terminal é o editor, a pedido do debugger: esta é a resposta dele.
      if (m.type === 'response' && m.command === 'runInTerminal') listener.terminal(m.body?.shellProcessId);
    },
    onDidSendMessage(m: DapMessage) {
      if (m.type !== 'event' || !m.event) return;
      if (m.event === 'stopped' && !waitsForUser(session.type, m.body?.reason)) return;
      if (m.event === 'output') listener.output(m.body?.category, m.body?.output);
      listener.event(m.event, m.body?.exitCode);
      if (m.event === 'stopped') listener.stopped(session, m.body?.threadId, m.body?.reason);
    },
  };
}
