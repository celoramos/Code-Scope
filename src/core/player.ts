import type { AnimationSpeed } from '../animationSpeed';

/*
 * O programa andando sozinho, devagar, um passo por vez: a pessoa só assiste e lê. O próximo passo
 * só é pedido depois de o anterior aparecer e de dar tempo de ler o que ele explica.
 */

export interface PlayerHost {
  /** Dá um passo; false quando não há para onde ir. */
  advance(): boolean;
  /** O play ligou ou desligou. */
  changed(playing: boolean): void;
  /** Chama fn depois de ms; devolve como cancelar. */
  wait(fn: () => void, ms: number): () => void;
}

export class Player {
  private on = false;
  private cancel?: () => void;

  constructor(private readonly host: PlayerHost) {}

  get playing(): boolean {
    return this.on;
  }

  toggle(): void {
    if (this.on) {
      this.stop();
      return;
    }
    this.on = true;
    this.host.changed(true);
    this.advance();
  }

  stop(): void {
    this.cancel?.();
    this.cancel = undefined;
    if (!this.on) return;
    this.on = false;
    this.host.changed(false);
  }

  /** Um passo apareceu no painel: o próximo vem depois de ms. */
  shown(ms: number): void {
    if (!this.on) return;
    this.cancel?.();
    this.cancel = this.host.wait(() => {
      this.cancel = undefined;
      this.advance();
    }, ms);
  }

  private advance(): void {
    if (!this.host.advance()) this.stop();
  }
}

/** Quem está começando lê devagar: uns 20 caracteres por segundo, mais o tempo de olhar o desenho. */
const LOOK_MS = 1200;
const MS_PER_CHAR = 50;
const MIN_MS = 1500;
const MAX_MS = 7000;
const FACTOR: Record<AnimationSpeed, number> = { slow: 2, normal: 1, fast: 0.5, off: 1 };

export function readingTime(texts: readonly string[], speed: AnimationSpeed): number {
  const chars = texts.reduce((n, text) => n + text.length, 0);
  return Math.min(Math.max(LOOK_MS + chars * MS_PER_CHAR, MIN_MS), MAX_MS) * FACTOR[speed];
}
