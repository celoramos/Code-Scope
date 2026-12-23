/*
 * O programa está parado, andando ou acabou? Sai dos pedidos e dos eventos do debugger, que valem
 * tanto para o botão do painel quanto para o F10 e o F5 do editor.
 */

const MOVES = new Set(['next', 'stepIn', 'stepOut', 'continue', 'goto', 'reverseContinue', 'stepBack']);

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
