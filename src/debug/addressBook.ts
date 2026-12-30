import type { StackRange } from '../model/snapshot';
import type { LanguageAdapter } from './adapters/adapter';
import type { DapStackFrame, DapVariable } from './dap';
import type { Session } from './dapCollector';
import { fieldsOf } from './heapCollector';
import { evaluate, hexAddress } from './places';

/*
 * Para onde aponta um ponteiro cujo valor o debugger mostra sem dizer o endereço. O Delve escreve "*12" para um *int: o que
 * está lá, e não onde. Quem diz onde é uma pergunta, uintptr(p), e o nome do lugar sai de perguntar o mesmo das variáveis
 * que guardam um valor daquele tipo: &n, &notas[1], &conta.saldo.
 */

/** Perguntas por passo: cada uma é uma ida ao debugger. */
const MAX_QUESTIONS = 40;
/** Um struct dentro do outro: turma.monitor.idade. */
const MAX_DEPTH = 2;
/** Lugares por onde a pilha passou. Ela dobra a cada mudança, e nenhuma chega a tantas. */
const MAX_STACKS = 16;
/** O que mora na pilha, como o código o escreve: conta.saldo. O que se alcança por um ponteiro, (*p).prox, mora fora dela. */
const ON_STACK = /^[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*|\[\d+\]|\.\(data\))*$/u;

export interface AddressSource {
  session: Session;
  adapter: LanguageAdapter;
  /** As chamadas do programa, a parada primeiro. */
  frames: readonly DapStackFrame[];
  nameOf: (f: DapStackFrame) => string;
  localsOf: (f: DapStackFrame) => Promise<DapVariable[]>;
  open: (v: DapVariable) => Promise<DapVariable[]>;
  /** Struct do programa: os campos dele são lugares que o código escreve. */
  isStruct: (type: string) => boolean;
  /** As variáveis de fora de qualquer função. */
  globals: readonly string[];
  /** Os lugares da pilha até a parada anterior. */
  stacks?: readonly StackRange[];
}

/** O lugar, como o código o escreve: "&n", "&n (main)" ou só o endereço. */
export interface Address {
  label: string;
  /** O endereço, quando o caminho passa por outro ponteiro. */
  at?: string;
  /** É uma variável da função parada, que já está no painel com o nome dela. */
  own?: true;
}

export interface AddressBook {
  /** Para onde a variável aponta. undefined quando ela não é um ponteiro para um valor simples. */
  placeOf(v: DapVariable): Promise<Address | undefined>;
  /**
   * O ponteiro como o código o vê. Quando a pilha do Go cresce, ela é copiada para outro lugar, e só os ponteiros que a função
   * ainda vai usar são corrigidos: os outros ficam com o endereço velho, onde está uma cópia que parou no tempo.
   */
  current(v: DapVariable): Promise<DapVariable>;
  /** Os lugares por onde a pilha passou, o de agora por último. */
  stacks: readonly StackRange[];
}

interface Found {
  frame: DapStackFrame;
  path: string;
  /** O caminho passou por outro ponteiro. */
  far?: boolean;
}

/** Os lugares da pilha, com o desta parada. */
async function stacksNow({ session, adapter, frames, stacks = [] }: AddressSource): Promise<readonly StackRange[]> {
  const { movingStack } = adapter;
  const now = movingStack && movingStack.read((await evaluate(session, movingStack.ask, frames[0].id))?.value ?? '');
  const last = stacks.at(-1);
  return !now || (last?.lo === now.lo && last.hi === now.hi) ? stacks : [...stacks, now].slice(-MAX_STACKS);
}

export async function addressBook(source: AddressSource): Promise<AddressBook | undefined> {
  const { session, adapter, frames } = source;
  const { pointerTo, addressExpr } = adapter;
  if (!pointerTo || !addressExpr) return undefined;
  const top = frames[0];
  const stacks = await stacksNow(source);
  const answers = new Map<string, Promise<bigint | undefined>>();
  const addressOf = (pointer: string, frame: DapStackFrame): Promise<bigint | undefined> => {
    const key = `${frame.id}:${pointer}`;
    const known = answers.get(key);
    if (known) return known;
    if (answers.size >= MAX_QUESTIONS) return Promise.resolve(undefined);
    const answer = evaluate(session, addressExpr(pointer), frame.id).then((v) => {
      const n = /^\d+/.exec(v?.value ?? '')?.[0];
      return n === undefined ? undefined : BigInt(n);
    });
    answers.set(key, answer);
    return answer;
  };

  /** O caminho até o endereço, a partir de uma variável: "n", "nums[1]", "cao.idade". */
  const within = async (v: DapVariable, path: string, type: string, to: bigint, frame: DapStackFrame, depth: number): Promise<Omit<Found, 'frame'> | undefined> => {
    if (v.type === type) return (await addressOf(`&${path}`, frame)) === to ? { path } : undefined;
    const shape = adapter.shape(v);
    if (shape.kind === 'sequence' && adapter.itemType?.(v) === type) {
      // Os itens moram um depois do outro: com o endereço dos dois primeiros, a conta dá a posição.
      const [first, second] = [await addressOf(`&${path}[0]`, frame), shape.length !== undefined && shape.length > 1 ? await addressOf(`&${path}[1]`, frame) : undefined];
      if (first === undefined || to < first) return undefined;
      const size = second === undefined ? undefined : second - first;
      const index = to === first ? 0 : size && (to - first) % size === 0n ? Number((to - first) / size) : -1;
      return index >= 0 && index < (shape.length ?? 0) ? { path: `${path}[${index}]` } : undefined;
    }
    if (shape.kind !== 'object' || depth <= 0 || !source.isStruct(shape.type)) return undefined;
    for (const f of await fieldsOf(adapter, v, source.open)) {
      const found = await within(f, `${path}.${f.name}`, type, to, frame, depth - 1);
      if (found) return v.type?.startsWith('*') ? { ...found, far: true } : found;
    }
    return undefined;
  };

  /** A variável das chamadas que mora no endereço, ou que o tem dentro dela. */
  const search = async (pointer: DapVariable, type: string, to: bigint, depth: number): Promise<Found | undefined> => {
    for (const frame of frames) {
      for (const c of await source.localsOf(frame)) {
        if (frame === top && c.name === pointer.name) continue;
        const found = await within(c, c.name, type, to, frame, depth);
        if (found) return { frame, ...found };
      }
    }
    return undefined;
  };

  return {
    stacks,
    async placeOf(v) {
      const type = pointerTo(v);
      const to = type === undefined ? undefined : await addressOf(v.evaluateName ?? v.name, top);
      if (type === undefined || to === undefined) return undefined;
      const found = await search(v, type, to, MAX_DEPTH);
      if (found) {
        const { frame, path, far } = found;
        const root = /^[^.[]+/.exec(path)?.[0];
        const hidden = frame !== top && (await source.localsOf(top)).some((x) => x.name === root);
        return { label: `&${path}${hidden ? ` (${source.nameOf(frame)})` : ''}`, ...(far ? { at: hexAddress(to) } : {}), ...(frame === top && path === root ? { own: true as const } : {}) };
      }
      for (const name of source.globals) if ((await addressOf(`&${name}`, top)) === to) return { label: `&${name}` };
      return { label: hexAddress(to) };
    },
    async current(v) {
      const now = stacks.at(-1);
      const type = /^\*(.+)$/s.exec(v.type ?? '')?.[1];
      const expression = v.evaluateName ?? v.name;
      if (!now || stacks.length < 2 || !adapter.pointerAt || type === undefined || adapter.isNull?.(v) || !ON_STACK.test(expression)) return v;
      const to = await addressOf(expression, top);
      const from = to === undefined ? undefined : [...stacks.slice(0, -1)].reverse().find((s) => BigInt(s.lo) <= to && to < BigInt(s.hi));
      if (to === undefined || !from) return v;
      // Na cópia, tudo fica à mesma distância do começo da pilha. Só vale quando há mesmo uma variável ali.
      const moved = to - BigInt(from.hi) + BigInt(now.hi);
      if (!(await search(v, type, moved, pointerTo(v) === undefined ? 0 : MAX_DEPTH))) return v;
      const evaluateName = adapter.pointerAt(v.type as string, hexAddress(moved));
      const there = await evaluate(session, evaluateName, top.id);
      if (!there) return v;
      answers.set(`${top.id}:${evaluateName}`, Promise.resolve(moved));
      return { ...v, ...there, name: v.name, evaluateName };
    },
  };
}
