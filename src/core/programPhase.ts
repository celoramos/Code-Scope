/*
 * O programa está parado, andando ou acabou? Sai dos pedidos e dos eventos do debugger, que valem
 * tanto para o botão do painel quanto para o F10 e o F5 do editor.
 */

export const MOVES = new Set<string>(['next', 'stepIn', 'stepOut', 'continue', 'goto', 'reverseContinue', 'stepBack']);

/** Caminho no disco. O código do JDK vem como "jdt://...", ou sem caminho nenhum. */
export const onDisk = (file: string | undefined): boolean => file !== undefined && /^(?:[a-z]:)?[\\/]/i.test(file);

/** O código da biblioteca do Rust pode estar no disco, e o caminho dela aparece mesmo quando não está. */
const LIBRARY = /[\\/]rustc[\\/]|[\\/]rustlib[\\/]/;

/**
 * A pilha não tem nenhum arquivo do aluno: o main já voltou. O Ruby que o botão abre para ainda antes da primeira
 * linha, com a pilha vazia.
 */
export function outsideProgram(frames: { source?: { path?: string } }[], type?: string): boolean {
  return (frames.length > 0 || type === 'rdbg') && !frames.some((f) => onDisk(f.source?.path) && !LIBRARY.test(f.source?.path ?? ''));
}

export interface Nested {
  parentSession?: Nested;
}

/** É a sessão que o botão abriu ou uma filha dela? No JavaScript, quem para é a filha. */
export function sameRun(session: Nested, own: Nested | undefined): boolean {
  for (let s: Nested | undefined = session; s; s = s.parentSession) if (s === own) return true;
  return false;
}

/** Paradas seguidas fora do programa que o painel passa andando, antes de deixar o programa seguir. */
const MAX_OUTSIDE = 20;

/**
 * Como sair de uma parada fora do programa. No Java só falta a JVM encerrar. No JavaScript ainda pode vir um
 * callback da pessoa (setTimeout, await), e seguir direto passaria por ele: anda, como o js-debug faz no código
 * que ele pula. No Ruby, o programa ainda vai começar. times é quantas vezes seguidas isso já aconteceu.
 */
export function nextOutside(type: string, times: number): 'stepOver' | 'continue' {
  return /node|chrome|msedge|rdbg/.test(type) && times < MAX_OUTSIDE ? 'stepOver' : 'continue';
}

export class ProgramPhase {
  /** Um passo foi pedido e a parada ainda não veio. */
  moving = false;
  /** O programa chegou ao fim sozinho. */
  finished = false;
  private over = false;
  private stoppedByUser = false;
  private failed = false;

  /** Pedido do editor ao debugger. */
  request(command: string | undefined): void {
    if (command && MOVES.has(command)) this.moving = true;
    // Depois do fim, o VS Code também manda disconnect: aí não foi a pessoa que parou.
    if ((command === 'terminate' || command === 'disconnect') && !this.over) this.stoppedByUser = true;
  }

  event(name: string | undefined, exitCode?: number): void {
    if (name === 'stopped') this.moving = false;
    if (exitCode) this.failed = true;
    if (name === 'exited' || name === 'terminated') {
      this.over = true;
      this.moving = false;
      this.finished = !this.stoppedByUser && !this.failed;
    }
  }

  reset(): void {
    this.moving = this.finished = this.over = this.stoppedByUser = this.failed = false;
  }
}
