import type { CellField } from '../model/snapshot';
import type { DapVariable } from './dap';

/*
 * Os structs que moram num array do C: Aluno turma[30]. O debugger abre um por vez, e cada texto e cada array de dentro
 * é mais um pedido: no gdb, uns 15 ms cada, e a turma inteira levaria dois segundos a cada F10. Os bytes do array vêm
 * num pedido só, e dois structs com os mesmos bytes têm os mesmos campos: só se abre o que ainda não foi visto.
 */

/** Pedidos por passo para abrir structs novos. O array que nasceu com lixo tem um conteúdo em cada posição: o resto fica para o próximo passo. */
const MAX_REQUESTS = 40;
/** Conteúdos guardados por sessão. */
const MAX_KNOWN = 4000;
/** Structs maiores que isto, ou arrays maiores que isto, não têm os bytes pedidos. */
const MAX_STRUCT = 4096;
const MAX_ARRAY = 65536;
/** Um struct dentro do outro. */
const MAX_DEPTH = 2;
/** Campos que cabem na posição. */
export const MAX_CELL_FIELDS = 3;

export interface StructCell {
  /** Os primeiros campos: {nome: "Ana", idade: 20, notas: [7, 8], …}. */
  text: string;
  fields: CellField[];
}

export interface CellSource {
  memory: StructMemory;
  /** Os campos do struct, com os das classes de cima. */
  open: (v: DapVariable) => Promise<DapVariable[]>;
  /** O campo é outro struct do programa. */
  isStruct: (f: DapVariable) => boolean;
  /** O texto de um campo que não é um struct. */
  textOf: (f: DapVariable) => Promise<string>;
  /** Quantos bytes o struct tem. */
  sizeOf: (item: DapVariable) => Promise<number | undefined>;
  /** Onde o array começa, se as posições dele moram uma depois da outra. */
  startOf: (array: DapVariable, items: readonly DapVariable[], size: number, home?: string) => Promise<bigint | undefined>;
  /** Os bytes de um pedaço da memória, um por letra. */
  bytes: (address: bigint, count: number) => Promise<string | undefined>;
}

interface Leaf {
  name: string;
  value: string;
  /** Os campos do struct que mora neste campo. */
  inside?: Leaf[];
  /** Parte do valor mora fora do struct, e muda sem os bytes dele mudarem. */
  far?: true;
}

/** O texto de um char * e o de uma std::string moram em outro lugar; os números, as letras, os enums e os arrays deles, não. */
const FAR = /[*&<]|::/;

/** Os structs que uma sessão já leu, pelos bytes, para a leitura de um passo. O que ela lê só fica para os outros com keep, quando valeu. */
export class StructMemory {
  private static readonly sessions = new WeakMap<object, StructMemory>();
  private readonly used = new Map<string, Leaf[]>();

  constructor(
    private readonly kept = new Map<string, Leaf[]>(),
    readonly sizes = new Map<string, number>(),
  ) {}

  static of(session: object): StructMemory {
    const before = this.sessions.get(session);
    const memory = new StructMemory(before?.kept, before?.sizes);
    if (!before) this.sessions.set(session, memory);
    return memory;
  }

  get(key: string): Leaf[] | undefined {
    return this.used.get(key) ?? this.kept.get(key);
  }

  set(key: string, leaves: Leaf[]): void {
    this.used.set(key, leaves);
  }

  keep(): void {
    for (const [key, leaves] of this.used) {
      // O usado há mais tempo é o primeiro a sair.
      this.kept.delete(key);
      this.kept.set(key, leaves);
    }
    for (const key of this.kept.keys()) {
      if (this.kept.size <= MAX_KNOWN) break;
      this.kept.delete(key);
    }
  }
}

export class StructCells {
  private requests = 0;

  constructor(private readonly source: CellSource) {}

  /** O struct de cada posição; undefined no que ainda não deu para ler. home: o endereço do array, quando já se sabe. */
  async read(array: DapVariable, items: readonly DapVariable[], home?: string): Promise<(StructCell | undefined)[]> {
    const bytes = await this.bytesOf(array, items, home).catch(() => undefined);
    const cells: (StructCell | undefined)[] = [];
    for (const [i, item] of items.entries()) {
      const leaves = bytes ? await this.known(item, `${item.type}|${bytes[i]}`) : await this.shallow(item);
      cells.push(leaves && { text: textOf(leaves), fields: flat(leaves) });
    }
    return cells;
  }

  private async bytesOf(array: DapVariable, items: readonly DapVariable[], home?: string): Promise<string[] | undefined> {
    const type = items[0].type ?? '';
    const { sizes } = this.source.memory;
    const size = sizes.get(type) ?? (await this.source.sizeOf(items[0]));
    if (!size || size > MAX_STRUCT || size * items.length > MAX_ARRAY) return undefined;
    sizes.set(type, size);
    const start = await this.source.startOf(array, items, size, home);
    const all = start === undefined ? undefined : await this.source.bytes(start, size * items.length);
    return all?.length === size * items.length ? items.map((_, i) => all.slice(i * size, (i + 1) * size)) : undefined;
  }

  /** Os campos do struct que tem estes bytes. */
  private async known(item: DapVariable, key: string): Promise<Leaf[] | undefined> {
    const before = this.source.memory.get(key);
    if (!before && this.requests >= MAX_REQUESTS) return undefined;
    const leaves = before && !before.some((l) => l.far) ? before : await this.leaves(item, before);
    this.source.memory.set(key, leaves);
    return leaves;
  }

  /** before: os mesmos bytes, já lidos. Só o que mora fora deles é lido de novo. */
  private async leaves(v: DapVariable, before: readonly Leaf[] = [], depth = 0): Promise<Leaf[]> {
    this.requests++;
    const leaves: Leaf[] = [];
    for (const f of await this.source.open(v)) {
      const same = before.find((l) => l.name === f.name);
      if (same && !same.far) {
        leaves.push(same);
      } else if (depth < MAX_DEPTH && f.variablesReference > 0 && this.source.isStruct(f)) {
        const inside = await this.leaves(f, same?.inside, depth + 1);
        leaves.push({ name: f.name, value: textOf(inside), inside, ...(inside.some((l) => l.far) ? { far: true as const } : {}) });
      } else {
        if (f.variablesReference > 0) this.requests++;
        leaves.push({ name: f.name, value: await this.source.textOf(f), ...(FAR.test(f.type ?? '') ? { far: true as const } : {}) });
      }
    }
    return leaves;
  }

  /** Sem os bytes, cada passo abriria tudo de novo: fica o que vem no primeiro pedido. */
  private async shallow(v: DapVariable): Promise<Leaf[]> {
    const fields = await this.source.open(v);
    return Promise.all(fields.map(async (f) => ({ name: f.name, value: /\[\d+\]$/.test(f.type ?? '') ? (/char \[\d+\]$/.test(f.type ?? '') ? '"…"' : '[…]') : this.source.isStruct(f) ? '{…}' : await this.source.textOf(f) })));
  }
}

/** O conteúdo de uma posição que ainda não foi lida. */
export const UNREAD_CELL = '{…}';

const textOf = (leaves: readonly Leaf[]): string => `{${leaves.slice(0, MAX_CELL_FIELDS).map((l) => `${l.name}: ${l.value}`).join(', ')}${leaves.length > MAX_CELL_FIELDS ? ', …' : ''}}`;

const flat = (leaves: readonly Leaf[], prefix = ''): CellField[] => leaves.flatMap((l) => (l.inside ? flat(l.inside, `${prefix}${l.name}.`) : [{ name: `${prefix}${l.name}`, value: l.value }]));
