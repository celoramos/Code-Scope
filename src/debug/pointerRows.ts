import type { LanguageAdapter } from './adapters/adapter';
import type { DapVariable } from './dap';
import { hexAddress } from './places';
import type { StructMemory } from './structCells';

/*
 * As linhas da matriz pedida com malloc: cada posição do int **m guarda o endereço de uma linha, e o debugger lê uma por
 * vez. Os bytes de todas vêm num pedido só, e a linha com os mesmos bytes tem os mesmos números: só se lê a que mudou.
 */

/** Bytes pedidos de uma vez. As linhas mais espalhadas que isto são pedidas uma a uma. */
const MAX_SPAN = 65536;

export interface PointerRow {
  /** O endereço em que ela começa. */
  id: string;
  values: string[];
  length: number;
}

export interface RowSource {
  adapter: LanguageAdapter;
  /** Quantos itens cabem na memória que começa neste endereço. undefined: ninguém sabe, ou ela já foi liberada. */
  sizeAt: (address: string) => number | undefined;
  /** Quantos itens de cada linha o painel mostra. */
  max: number;
  bytes: (address: bigint, count: number) => Promise<string | undefined>;
  memory: StructMemory;
  read: (row: DapVariable, length: number) => Promise<readonly string[]>;
}

/** A linha para onde cada posição aponta. undefined na que ainda não tem linha nenhuma. */
export async function pointerRows(cells: readonly (DapVariable | undefined)[], source: RowSource): Promise<(PointerRow | undefined)[]> {
  const { adapter, memory } = source;
  const rows = cells.map((cell) => {
    const to = cell && adapter.pointsTo?.(cell);
    const length = to && source.sizeAt(hexAddress(to.address));
    // Só linhas de números: a de structs é outro desenho.
    const size = !to || to.type.endsWith('*') ? undefined : adapter.sizeOf?.(to.type);
    return cell && to && length !== undefined && size !== undefined && adapter.pointerSequence?.(cell, String(length)) ? { cell, length, at: to.address, type: to.type, size: Math.min(length, source.max) * size } : undefined;
  });
  const found = rows.flatMap((r) => r ?? []);
  if (found.length === 0) return [];
  const start = found.reduce((least, r) => (r.at < least ? r.at : least), found[0].at);
  const span = Number(found.reduce((most, r) => (r.at + BigInt(r.size) > most ? r.at + BigInt(r.size) : most), start) - start);
  const ask = async (address: bigint, count: number) => {
    const text = await source.bytes(address, count).catch(() => undefined);
    return text?.length === count ? text : undefined;
  };
  const all = span <= MAX_SPAN ? await ask(start, span) : undefined;
  const out: (PointerRow | undefined)[] = [];
  for (const r of rows) {
    if (!r) {
      out.push(undefined);
      continue;
    }
    const from = Number(r.at - start);
    const bytes = all ? all.slice(from, from + r.size) : await ask(r.at, r.size);
    const key = `${r.type}[${r.length}]|${bytes}`;
    const values = (bytes === undefined ? undefined : memory.get(key)?.map((l) => l.value)) ?? (await source.read(r.cell, r.length));
    if (bytes !== undefined) memory.set(key, values.map((value, i) => ({ name: String(i), value })));
    out.push({ id: hexAddress(r.at), values: [...values], length: r.length });
  }
  return out;
}
