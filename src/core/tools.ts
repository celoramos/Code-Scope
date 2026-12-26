import { execFile, type ExecFileOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import * as path from 'node:path';

/*
 * As ferramentas de cada linguagem (php, ruby, rustc, dart), achadas no PATH. O Windows procura um programa
 * também na pasta em que ele vai rodar, e ali quem manda é o projeto aberto: por isso vale só o caminho achado aqui.
 */

const isFile = (file: string) => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

export function findTool(name: string, searchPath = process.env.PATH ?? ''): string | undefined {
  const endings = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  for (const dir of searchPath.split(path.delimiter).map((d) => d.replace(/^"(.*)"$/, '$1')))
    if (path.isAbsolute(dir)) for (const ending of endings) if (isFile(path.join(dir, name + ending))) return path.join(dir, name + ending);
  return undefined;
}

export interface Ran {
  /** Saiu sem erro. */
  ok: boolean;
  out: string;
  errors: string;
}

/** Roda uma ferramenta até o fim. Só um .bat ou .cmd passa pelo shell: o Windows não abre de outro jeito. */
export const runTool = (tool: string, args: string[], options: Pick<ExecFileOptions, 'cwd' | 'timeout' | 'env'> = {}): Promise<Ran> =>
  new Promise((resolve) => {
    const shell = /\.(?:bat|cmd)$/i.test(tool);
    const line = shell ? [tool, ...args].map((text) => `"${text}"`).join(' ') : tool;
    execFile(line, shell ? [] : args, { timeout: 10_000, ...options, encoding: 'utf8', shell, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, out, errors) => resolve({ ok: !err, out, errors }));
  });
