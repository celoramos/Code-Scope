import type * as vscode from 'vscode';
import { waitsForUser } from '../core/stopSequence';

/** O que o painel precisa saber da conversa entre o editor e o debugger. */
export interface DebugListener {
  /**
   * A conversa com o debugger vai abrir. Vem antes de qualquer mensagem dele; o onDidStartDebugSession do editor,
   * não: numa máquina lenta, ele chega depois da primeira saída e até da primeira parada.
   */
  starting(session: vscode.DebugSession): void;
  /** reason vem do evento: "breakpoint", "step", "exception"... No erro, text é o que o debugger disse dele. */
  stopped(session: vscode.DebugSession, threadId: number | undefined, reason: string | undefined, text: string | undefined): void;
  /** Pedido do editor: "next", "continue", "disconnect"... */
  request(command: string): void;
  /** O editor pediu a pilha, e o debugger jogou fora as referências que já tinha dado. */
  renewed(): void;
  event(name: string, exitCode: number | undefined, session: vscode.DebugSession): void;
  output(category: string | undefined, text: string | undefined): void;
  /** O programa foi aberto num terminal do editor; pid é o do shell desse terminal. */
  terminal(pid: number | undefined): void;
}

/** Com o RUBY_DEBUG_POSTMORTEM, o erro que ninguém tratou para o Ruby depois desta mensagem. */
const RUBY_FAILED = /^Enter postmortem mode with (#<[\s\S]*>)/;

interface DapMessage {
  type?: string;
  event?: string;
  command?: string;
  arguments?: { startFrame?: number; levels?: number };
  body?: {
    threadId?: number;
    reason?: string;
    text?: string;
    hitBreakpointIds?: number[];
    breakpoints?: { id?: number }[];
    exitCode?: number;
    category?: string;
    output?: string;
    shellProcessId?: number;
  };
}

/** Conta ao painel a conversa de uma sessão, de qualquer adaptador. */
export function debugTracker(session: vscode.DebugSession, listener: DebugListener): vscode.DebugAdapterTracker {
  /** Os breakpoints dos erros: o CodeLLDB para no panic do Rust e chama isso de breakpoint. */
  let onErrors: (number | undefined)[] = [];
  let rubyFailed: string | undefined;

  const stopped = ({ threadId, reason, text, hitBreakpointIds }: NonNullable<DapMessage['body']>) => {
    const failed = rubyFailed;
    rubyFailed = undefined;
    // O exit também passa por aqui, e não é erro: o programa só acabou.
    if (failed?.startsWith('#<SystemExit')) return void session.customRequest('continue', { threadId });
    listener.event('stopped', undefined, session);
    if (failed || hitBreakpointIds?.some((id) => onErrors.includes(id))) listener.stopped(session, threadId, 'exception', failed ?? text);
    else listener.stopped(session, threadId, reason, reason === 'exception' ? text : undefined);
  };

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
      if (m.type === 'response' && m.command === 'setExceptionBreakpoints') onErrors = (m.body?.breakpoints ?? []).map((b) => b.id).filter((id) => id !== undefined);
      if (m.type !== 'event' || !m.event) return;
      if (m.event === 'stopped') {
        if (waitsForUser(session.type, m.body?.reason)) stopped(m.body ?? {});
        return;
      }
      if (m.event === 'output') {
        listener.output(m.body?.category, m.body?.output);
        if (session.type === 'rdbg') rubyFailed = RUBY_FAILED.exec(m.body?.output ?? '')?.[1] ?? rubyFailed;
      }
      listener.event(m.event, m.body?.exitCode, session);
    },
  };
}
