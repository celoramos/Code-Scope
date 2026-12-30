import type * as vscode from 'vscode';
import { rootOf } from '../core/debugSessions';
import { MOVES } from '../core/programPhase';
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
  request(command: string, session: vscode.DebugSession): void;
  /** O editor pediu a pilha, e o debugger jogou fora as referências que já tinha dado. */
  renewed(): void;
  event(name: string, exitCode: number | undefined, session: vscode.DebugSession): void;
  output(category: string | undefined, text: string | undefined): void;
  /** O programa foi aberto num terminal do editor; pid é o do shell desse terminal. */
  terminal(pid: number | undefined): void;
}

/** Com o RUBY_DEBUG_POSTMORTEM, o erro que ninguém tratou para o Ruby depois desta mensagem. */
const RUBY_FAILED = /^Enter postmortem mode with (#<[\s\S]*>)/;

/** No Windows, o CodeLLDB às vezes conta como exceção a marca que ele mesmo pôs no programa para dar o passo. */
const OWN_MARK = /^Exception 0x80000003\b/;

/** O debugger do Lua responde em milésimos. Uma variável enorme pode demorar de verdade, e aí empurrar não adianta. */
const STUCK_MS = 1000;
const NUDGES = 5;

/**
 * Às vezes o debugger do Lua só lê o último pedido quando chega outro: no CI, um ficou 29 segundos parado, até o
 * editor mandar o próximo. O threads não muda nada no programa, e serve de empurrão.
 */
function nudger(session: vscode.DebugSession) {
  const waiting = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let left = NUDGES;
  const check = () => {
    timer = undefined;
    if (!waiting.size || !left--) return;
    timer = setTimeout(check, STUCK_MS);
    session.customRequest('threads').then(undefined, () => undefined);
  };
  const restart = () => {
    clearTimeout(timer);
    timer = waiting.size ? setTimeout(check, STUCK_MS) : undefined;
  };
  return {
    asked({ seq, command }: DapMessage) {
      // O launch só responde com o programa aberto.
      if (seq === undefined || command === 'launch' || command === 'attach' || command === 'threads') return;
      waiting.add(seq);
      restart();
    },
    answered({ request_seq }: DapMessage) {
      if (request_seq === undefined || !waiting.delete(request_seq)) return;
      left = NUDGES;
      restart();
    },
    closed() {
      waiting.clear();
      clearTimeout(timer);
    },
  };
}

/**
 * No Python que o editor abriu, os processos filhos escrevem na mesma saída do programa, e tudo já vem pela sessão
 * dele. O debugpy manda de novo pela sessão de cada filho.
 */
const repeatsOutput = (session: vscode.DebugSession): boolean =>
  session.type === 'debugpy' && session.parentSession !== undefined && rootOf(session).configuration.request === 'launch';

interface DapMessage {
  type?: string;
  seq?: number;
  request_seq?: number;
  event?: string;
  command?: string;
  arguments?: { startFrame?: number; levels?: number };
  body?: {
    threadId?: number;
    reason?: string;
    text?: string;
    description?: string;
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
  let ended = false;
  /** Parado numa linha, esperando a pessoa. */
  let paused = false;
  /**
   * O que chega como saída do programa é conversa do debugger. O Delve avisa que está compilando antes de o programa
   * começar; e, com o programa em C num terminal, só o gdb escreve aqui ("Thread 1 hit Breakpoint 1, main () at soma.c:5").
   */
  let chatter = session.type === 'go';
  const nudge = session.type === 'lua' ? nudger(session) : undefined;

  const stopped = ({ threadId, reason, text, description, hitBreakpointIds }: NonNullable<DapMessage['body']>) => {
    const failed = rubyFailed;
    rubyFailed = undefined;
    // O exit também passa por aqui, e não é erro: o programa só acabou.
    if (failed?.startsWith('#<SystemExit')) return void session.customRequest('continue', { threadId });
    listener.event('stopped', undefined, session);
    if (failed || hitBreakpointIds?.some((id) => onErrors.includes(id))) listener.stopped(session, threadId, 'exception', failed ?? text);
    else if (session.type === 'lldb' && reason === 'exception' && OWN_MARK.test(description ?? '')) listener.stopped(session, threadId, 'step', undefined);
    else listener.stopped(session, threadId, reason, reason === 'exception' ? text : undefined);
  };

  return {
    onWillStartSession: () => listener.starting(session),
    onWillReceiveMessage(m: DapMessage) {
      if (m.type === 'request' && m.command) {
        nudge?.asked(m);
        if (MOVES.has(m.command)) paused = false;
        if (session.type === 'go' && m.command === 'configurationDone') chatter = false;
        // Quem para o programa manda terminate. Este disconnect é do VS Code, que viu o debugger do Lua fechar (onExit).
        if (session.type !== 'lua' || m.command !== 'disconnect' || paused) listener.request(m.command, session);
      }
      // O debugger do Lua trata o pedido do quadro do topo como começo de parada (worker.lua, CMD.stackTrace).
      if (session.type === 'lua' && m.command === 'stackTrace' && !m.arguments?.startFrame && m.arguments?.levels === 1) listener.renewed();
      // Quem abre o terminal é o editor, a pedido do debugger: esta é a resposta dele.
      if (m.type === 'response' && m.command === 'runInTerminal') {
        chatter ||= session.type === 'cppdbg';
        listener.terminal(m.body?.shellProcessId);
      }
    },
    onDidSendMessage(m: DapMessage) {
      if (m.type === 'response') nudge?.answered(m);
      if (m.type === 'response' && m.command === 'setExceptionBreakpoints') onErrors = (m.body?.breakpoints ?? []).map((b) => b.id).filter((id) => id !== undefined);
      if (m.type !== 'event' || !m.event) return;
      ended ||= m.event === 'terminated';
      if (m.event === 'stopped') {
        paused = true;
        if (waitsForUser(session.type, m.body?.reason)) stopped(m.body ?? {});
        return;
      }
      if (m.event === 'output') {
        if (!repeatsOutput(session) && !(chatter && m.body?.category === 'stdout')) listener.output(m.body?.category, m.body?.output);
        if (session.type === 'rdbg') rubyFailed = RUBY_FAILED.exec(m.body?.output ?? '')?.[1] ?? rubyFailed;
      }
      listener.event(m.event, m.body?.exitCode, session);
    },
    onExit(code: number | undefined) {
      nudge?.closed();
      // O debugger do Lua fecha assim que o programa acaba, e às vezes antes de repassar o aviso (proxy.lua, event_close).
      if (session.type === 'lua' && code === 0 && !ended) listener.event('terminated', undefined, session);
    },
  };
}
