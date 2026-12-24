/*
 * O programa está parado, andando ou acabou? Sai dos pedidos e dos eventos do debugger, que valem
 * tanto para o botão do painel quanto para o F10 e o F5 do editor.
 */

export const MOVES = new Set<string>(['next', 'stepIn', 'stepOut', 'continue', 'goto', 'reverseContinue', 'stepBack']);

/** Caminho no disco. O código do JDK vem como "jdt://...", ou sem caminho nenhum. */
export const onDisk = (file: string | undefined): boolean => file !== undefined && /^(?:[a-z]:)?[\\/]/i.test(file);

/** A pilha não tem mais nenhum arquivo do aluno: o main já voltou. */
export function outsideProgram(frames: { source?: { path?: string } }[]): boolean {
  return frames.length > 0 && !frames.some((f) => onDisk(f.source?.path));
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
