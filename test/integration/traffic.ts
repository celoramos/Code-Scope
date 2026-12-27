import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

/*
 * O que o CI guarda quando um teste do botão falha: a conversa do editor com o debugger e o programa em Rust.
 * Com os dois, dá para abrir o mesmo programa em outra máquina, sem o compilador da Microsoft.
 */

interface Message {
  type?: string;
  seq?: number;
  command?: string;
  arguments?: unknown;
  request_seq?: number;
  success?: boolean;
  message?: string;
  event?: string;
  body?: { stackFrames?: { name: string; line: number; source?: { path?: string } }[] };
}

const short = (value: unknown) => JSON.stringify(value ?? {}).slice(0, 300);

function line(m: Message): string {
  if (m.type === 'request') return `-> ${m.seq} ${m.command} ${short(m.arguments)}`;
  if (m.type === 'event') return `evento ${m.event} ${short(m.body)}`;
  const frames = m.body?.stackFrames?.slice(0, 4).map((f) => `${f.name} ${f.source?.path ?? '?'}:${f.line}`);
  return `<- ${m.request_seq} ${m.command} ${m.success ? 'ok' : `erro: ${m.message}`} ${frames?.join(' | ') ?? short(m.body)}`;
}

/** Grava a conversa em out-test/trafego/<name>.log até o dispose. */
export function recordTraffic(name: string): vscode.Disposable {
  const file = path.join(__dirname, 'trafego', `${name}.log`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  const started = Date.now();
  // Linha a linha: o arquivo sobrevive a uma queda do extension host.
  const note = (text: string) => fs.appendFileSync(file, `${((Date.now() - started) / 1000).toFixed(2)}s ${text}\n`);
  return vscode.Disposable.from(
    vscode.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker: () => ({
        onWillReceiveMessage: (m: Message) => note(line(m)),
        onDidSendMessage: (m: Message) => note(line(m)),
        onError: (e) => note(`erro do adaptador: ${e.message}`),
        onExit: (code, signal) => note(`o adaptador fechou: ${code ?? '?'} ${signal ?? ''}`),
      }),
    }),
    vscode.debug.onDidStartDebugSession((session) => {
      const program: unknown = session.type === 'lldb' && session.configuration.program;
      if (process.platform !== 'win32' || typeof program !== 'string') return;
      const folder = path.join(__dirname, 'programas', name);
      fs.mkdirSync(folder, { recursive: true });
      for (const made of [program, program.replace(/\.exe$/, '.pdb')]) if (fs.existsSync(made)) fs.copyFileSync(made, path.join(folder, path.basename(made)));
    }),
  );
}
