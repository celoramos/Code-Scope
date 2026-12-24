import { collectStep, toSource } from '../src/core/collectStep';
import type { Session } from '../src/debug/dapCollector';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import type { Snapshot } from '../src/model/snapshot';

/*
 * Sessão de mentira com as paradas e os formatos do cppdbg real (gdb 18, gcc 16): uma parada por linha,
 * coluna 1, e a pilha inteira a cada passo.
 */

export interface Frame {
  fn: string;
  line: number;
  /** Array: "int [3]" e os itens separados por vírgula. */
  vars: Record<string, [type: string, value: string]>;
}

/** Quadros de cima para baixo, como no DAP. */
function session(frames: Frame[], asked: string[] = []): Session {
  const lists = new Map<number, string[]>();
  const items = (values: string[]) => {
    lists.set(1000 + lists.size, values);
    return 999 + lists.size;
  };
  return {
    async customRequest(command: string, args?: any) {
      if (command === 'stackTrace') return { stackFrames: frames.map((f, k) => ({ id: k + 1, name: `${f.fn}()`, line: f.line, column: 1, source: { path: '/c/a.cpp' } })), totalFrames: frames.length };
      if (command === 'scopes') return { scopes: [{ name: 'Locals', variablesReference: args.frameId }] };
      if (command === 'evaluate') throw new Error('-var-create: unable to create variable object');
      const list = lists.get(args.variablesReference);
      if (list) return { variables: list.map((value, k) => ({ name: `[${k}]`, value, type: 'int', variablesReference: 0 })) };
      const frame = frames[args.variablesReference - 1];
      if (!frame) {
        asked.push(String(args.variablesReference));
        return { variables: [{ name: 'valor', value: '-1163005939', type: 'int', variablesReference: 0 }] };
      }
      return {
        variables: Object.entries(frame.vars).map(([name, [type, value]], k) => {
          const isArray = /\[\d+\]$/.test(type);
          return { name, type, value: isArray ? `[${value.split(',').length}]` : value, evaluateName: name, variablesReference: isArray ? items(value.split(',')) : /\*$/.test(type) ? 100 + k : 0 };
        }),
      };
    },
  };
}

export async function run(source: string, stops: Frame[][], asked: string[] = []): Promise<Snapshot[]> {
  const out: Snapshot[] = [];
  for (const frames of stops) {
    const step = await collectStep(session(frames, asked), 1, { debugType: 'cppdbg', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(source), previous: out.at(-1), reason: 'step' });
    out.push(step!.snapshot);
  }
  return out;
}

/** Tudo que o painel mostra com nome. */
export const names = (s: Snapshot) => [...s.arrays, ...s.pointers, ...(s.scalars ?? []), ...(s.refs ?? []), ...(s.maps ?? [])].map((v) => v.name).sort();
/** As frases do passo k. */
export const says = (past: Snapshot[], k: number) => makeFrame({ snapshot: past[k], prev: past[k - 1], past: past.slice(0, k + 1), index: k + 1, total: past.length }, DEFAULT_FRAME_OPTIONS).explanation;
