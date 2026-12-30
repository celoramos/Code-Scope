import type { DapScope, DapStackFrame, DapVariable } from '../src/debug/dap';
import type { Session } from '../src/debug/dapCollector';
import { collectStep, toSource, type Step } from '../src/core/collectStep';
import type { Snapshot } from '../src/model/snapshot';

/*
 * Um debugger de mentira para os testes: responde as requisições do DAP com uma árvore de
 * variáveis escrita no teste, com os textos copiados do debugger real de cada linguagem.
 * O jeito de paginar e de filtrar muda de um debugger para outro, e fica em "pages".
 */

/** Uma variável como o debugger manda. kids: os filhos; items: os que ele só dá com filter "indexed". */
export interface Raw extends Partial<Omit<DapVariable, 'variablesReference'>> {
  name: string;
  value: string;
  memoryReference?: string;
  kids?: Raw[];
  items?: Raw[];
}

export interface Paging {
  filter?: string;
  start?: number;
  count?: number;
}

export interface FakeProgram {
  type: string;
  file: string;
  source: string;
  /** Os outros arquivos do programa, pelo caminho. */
  others?: Record<string, string>;
  line: number;
  /** Do topo para baixo. Sem isto, um quadro só, com o nome em frame. */
  frames?: Partial<DapStackFrame>[];
  frame?: string;
  /** Variáveis de cada escopo do quadro do topo; "!" no fim do nome marca o escopo como caro. */
  scopes: Record<string, Raw[]>;
  /** Escopos dos quadros de baixo, na ordem deles. */
  below?: Record<string, Raw[]>[];
  /** "x@2" responde só no quadro 2 (o do topo é o 1); "x", em qualquer um. */
  evaluate?: Record<string, Raw | string>;
  pages?: (v: Raw, page: Paging) => Raw[];
  /** Os bytes de um pedaço da memória, um por letra. Sem isto, o debugger não sabe ler a memória. */
  memory?: (address: number, count: number) => string | undefined;
  /** A mesma sessão em todos os passos, como a do VS Code. */
  live?: LiveSession;
  previous?: Snapshot;
  /** Todos os passos de antes, no lugar do previous. */
  past?: readonly Snapshot[];
  /** Por que o debugger parou, e se foi um passo que a pessoa pediu que chegou ali. */
  reason?: string;
  stepped?: boolean;
}

export interface FakeSession extends Session {
  asked: string[];
}

export class LiveSession implements Session {
  now?: FakeSession;
  customRequest(command: string, args?: unknown): Thenable<any> {
    return (this.now as FakeSession).customRequest(command, args);
  }
}

export function fakeDebugger(p: FakeProgram): FakeSession {
  const nodes = new Map<number, Raw>();
  const refs = new Map<Raw, number>();
  const asked: string[] = [];
  const refOf = (v: Raw): number => {
    if (!v.kids && !v.items) return 0;
    if (!refs.has(v)) {
      refs.set(v, 1000 + refs.size);
      nodes.set(refs.get(v) as number, v);
    }
    return refs.get(v) as number;
  };
  const send = ({ kids: _kids, items: _items, ...v }: Raw, node: Raw): DapVariable => ({ ...v, variablesReference: refOf(node) });
  const frames = (p.frames ?? [{ name: p.frame ?? 'main', line: p.line }]).map((f, i) => ({ id: i + 1, line: p.line, name: 'main', source: { path: p.file, name: p.file.split('/').pop() }, ...f }));
  const scopes = [p.scopes, ...(p.below ?? [])].map((s) =>
    Object.entries(s).map(([name, kids]): DapScope => ({ name: name.replace(/!$/, ''), expensive: name.endsWith('!'), variablesReference: refOf({ name, value: '', kids }) })),
  );
  return {
    asked,
    async customRequest(command: string, args?: any) {
      asked.push(command === 'evaluate' ? `evaluate ${args.expression}` : command);
      switch (command) {
        case 'threads':
          return { threads: [{ id: 1, name: 'main' }] };
        case 'stackTrace':
          return { stackFrames: frames, totalFrames: frames.length };
        case 'scopes':
          return { scopes: scopes[args.frameId - 1] ?? [] };
        case 'variables': {
          const node = nodes.get(args.variablesReference);
          if (!node) throw new Error(`referência desconhecida: ${args.variablesReference}`);
          if (p.type === 'java' && (args.start ?? 0) + (args.count ?? 0) > (node.kids?.length ?? 0)) throw new Error('Attempted to get more values from array than length of array');
          const kids = p.pages ? p.pages(node, args) : (node.kids ?? []).slice(args.start ?? 0, args.count ? (args.start ?? 0) + args.count : undefined);
          return { variables: kids.map((k) => send(k, k)) };
        }
        case 'evaluate': {
          const answer = p.evaluate?.[`${args.expression}@${args.frameId}`] ?? p.evaluate?.[args.expression];
          if (answer === undefined) throw new Error(`não sei avaliar: ${args.expression}`);
          const node: Raw = typeof answer === 'string' ? { name: '', value: answer } : answer;
          const { value, name: _name, ...rest } = send(node, node);
          return { ...rest, result: value };
        }
        case 'readMemory': {
          const bytes = p.memory?.(Number(args.memoryReference) + (args.offset ?? 0), args.count);
          if (bytes === undefined) throw new Error('não sei ler a memória');
          return { address: args.memoryReference, data: btoa(bytes), unreadableBytes: args.count - bytes.length };
        }
        default:
          throw new Error(command);
      }
    },
  };
}

export async function stepOf(p: FakeProgram): Promise<Step & { asked: string[] }> {
  const session = fakeDebugger(p);
  if (p.live) p.live.now = session;
  const step = await collectStep(p.live ?? session, 1, {
    debugType: p.type,
    limits: { maxElements: 50, maxArrays: 20 },
    readSource: async (file) => {
      if (!p.others || file === p.file) return toSource(p.source);
      return file in p.others ? toSource(p.others[file]) : undefined;
    },
    ...(p.past ? { past: p.past } : { previous: p.previous }),
    reason: p.reason,
    stepped: p.stepped,
  });
  if (!step) throw new Error('a parada não virou passo');
  return { ...step, asked: session.asked };
}

export const snapshotOf = async (p: FakeProgram): Promise<Snapshot> => (await stepOf(p)).snapshot;

/** O que o aluno vê, num formato curto: { nome: valor }. */
export function seen(s: Snapshot): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of s.pointers) out[p.name] = p.value;
  for (const v of s.scalars ?? []) out[v.name] = v.value;
  for (const a of s.arrays) out[a.name] = a.rows ? a.rows.map((r) => r.values) : a.kind && a.kind !== 'list' ? { [a.kind]: a.values } : a.values;
  for (const m of s.maps ?? []) out[m.name] = Object.fromEntries(m.entries.map((e) => [e.key, e.items ?? e.value]));
  const heap = new Map((s.heap ?? []).map((o) => [o.id, o]));
  for (const r of s.refs ?? []) {
    const o = r.ref ? heap.get(r.ref) : undefined;
    out[r.name] = o ? { [o.type]: Object.fromEntries(o.fields.map((f) => [f.name, f.value])) } : null;
  }
  return out;
}
