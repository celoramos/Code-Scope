import { csharpAdapter } from '../debug/adapters/csharp';

/**
 * O número de cada thread que já parou, para o painel comparar um passo só com os da mesma (Snapshot.thread). Vale
 * também para goroutine, worker e processo filho. A primeira fica sem número: quase todo programa só tem uma.
 */
export class Threads {
  private known: string[] = [];

  of(session: { id: string; type: string }, threadId: number | undefined): number | undefined {
    // No C#, o que vem depois de um await continua em outra thread, e é a mesma parte do programa.
    if (threadId === undefined || csharpAdapter.debugTypes.includes(session.type)) return undefined;
    const key = `${session.id} ${threadId}`;
    if (!this.known.includes(key)) this.known.push(key);
    return this.known.indexOf(key) || undefined;
  }

  /** Um programa novo vai começar. */
  clear(): void {
    this.known = [];
  }
}
