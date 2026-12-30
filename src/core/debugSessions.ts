import { sameRun, type Nested } from './programPhase';

/** A sessão que o editor abriu, e de que esta descende. */
export const rootOf = <S extends { parentSession?: S }>(session: S): S => (session.parentSession ? rootOf(session.parentSession) : session);

/**
 * De que programa é cada sessão de debug aberta. O processo que o programa abre (multiprocessing, fork, worker)
 * ganha uma sessão filha, e o começo e o fim dela não são os do programa. No JavaScript o próprio programa já é uma
 * filha, de uma raiz que nunca para: por isso o que conta é quem já parou numa linha.
 */
export class DebugSessions {
  /** As abertas que já pararam numa linha. */
  private readonly walked = new Set<Nested>();
  /** A raiz do programa que está no painel. */
  private shown?: Nested;

  /** Vai começar. Devolve se é outro programa, e não um processo do que está no painel. */
  starts(session: Nested): boolean {
    const own = rootOf(session);
    if (session !== own && [...this.walked].some((s) => rootOf(s) === own)) return false;
    this.shown = own;
    return true;
  }

  stopped(session: Nested): void {
    this.walked.add(session);
    this.shown = rootOf(session);
  }

  /** O programa do painel continua sem ela: é de um processo que ele abriu, ou de outro programa. */
  goesOnWithout(session: Nested): boolean {
    const own = rootOf(session);
    return own !== this.shown || [...this.walked].some((s) => rootOf(s) === own && !sameRun(s, session));
  }

  /** Acabou, e as filhas dela também. */
  ended(session: Nested): void {
    for (const s of this.walked) if (sameRun(s, session)) this.walked.delete(s);
  }

  /** Já parou numa linha, e ainda não acabou. */
  isOpen(session: Nested): boolean {
    return this.walked.has(session);
  }
}
