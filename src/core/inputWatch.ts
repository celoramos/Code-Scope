/*
 * O programa parado no input() não avisa ninguém: ele só não para de novo. Depois de um instante sem
 * parada, se a linha lê do teclado, o painel mostra a pergunta e um campo para responder.
 */

export interface InputWatchHost {
  /** A linha que está rodando lê do teclado, ou há uma pergunta do programa sem resposta. */
  asking(): boolean;
  changed(asking: boolean): void;
  /** Chama fn depois de ms; devolve como cancelar. */
  wait(fn: () => void, ms: number): () => void;
}

/** Uma linha comum volta bem antes disto. */
const QUIET_MS = 300;
/** Depois da resposta, o debugger ainda precisa terminar a linha e parar. */
const AFTER_ANSWER_MS = 1500;

export class InputWatch {
  private moving = false;
  private asked = false;
  private cancel?: () => void;

  constructor(private readonly host: InputWatchHost) {}

  get asking(): boolean {
    return this.asked;
  }

  /** O programa começou a andar. */
  moved(): void {
    this.moving = true;
    this.check(QUIET_MS);
  }

  /** O programa escreveu: pode ser a pergunta, que numa máquina lenta chega depois de o campo abrir. */
  printed(): void {
    if (this.asked) this.host.changed(true);
    else if (this.moving) this.check(QUIET_MS);
  }

  typed(): void {
    this.set(false);
    if (this.moving) this.check(AFTER_ANSWER_MS);
  }

  /** Parou de novo, ou acabou. */
  stopped(): void {
    this.moving = false;
    this.cancel?.();
    this.cancel = undefined;
    this.set(false);
  }

  private check(ms: number): void {
    this.cancel?.();
    this.cancel = this.host.wait(() => {
      this.cancel = undefined;
      if (this.moving && this.host.asking()) this.set(true);
    }, ms);
  }

  private set(asking: boolean): void {
    if (this.asked === asking) return;
    this.asked = asking;
    this.host.changed(asking);
  }
}
