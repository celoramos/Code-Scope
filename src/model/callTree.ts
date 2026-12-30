import { callChanges, ownVars } from './calls';
import type { Scalar, Snapshot } from './snapshot';

/*
 * Árvore de recursão: todas as chamadas desde o começo, cada uma pendurada em
 * quem chamou. A pilha de chamadas mostra um galho por vez; a árvore mostra o
 * caminho todo, e é ela que explica por que fib(n-1) + fib(n-2) é lento: o
 * mesmo fib(2) aparece várias vezes.
 */

export interface CallNode {
  /** Ordem em que a chamada começou, a partir de 0: serve de id. */
  id: number;
  name: string;
  /** Qual função é: duas classes podem ter um método com o mesmo nome. */
  fn?: string;
  /** "fib(4)": o nome com o valor das variáveis no começo da chamada. */
  label: string;
  /** O que a chamada devolveu, quando já terminou e o debugger disse. */
  returned?: string;
  /** Já terminou. */
  done: boolean;
  /** Está na pilha agora, no passo que o aluno está vendo. */
  active: boolean;
  children: CallNode[];
}

export interface CallTree {
  root: CallNode;
  /** Total de chamadas da função recursiva. */
  calls: number;
  /** Chamadas repetidas: mesmo rótulo aparecendo mais de uma vez (fib(2) três vezes). */
  repeated: Record<string, number>;
}

/**
 * Monta a árvore a partir dos passos até o atual. Só devolve árvore quando há
 * recursão que se divide (algum nó com dois filhos da mesma função): para
 * recursão em linha, como o fatorial, a pilha de chamadas já basta.
 */
export function buildCallTree(past: readonly Snapshot[]): CallTree | undefined {
  const first = past.find((s) => s.calls?.length);
  if (!first) return undefined;
  let next = 0;
  const node = (name: string, vars: { name: string; value: string }[], fn?: string): CallNode => ({
    id: next++,
    name,
    ...(fn ? { fn } : {}),
    label: name ? `${name}(${vars.slice(0, 3).map((v) => v.value).join(', ')})` : '…',
    done: false,
    active: true,
    children: [],
  });

  // A pilha do primeiro passo vira o tronco da árvore; as chamadas fundas, que o painel só conta, entram sem nome.
  const stack: CallNode[] = [
    ...Array.from({ length: first.callsBelow?.total ?? 0 }, () => node('', [])),
    ...(first.calls ?? []).filter((c) => !c.library).map((c) => (c.program ? node('', []) : node(c.kind ? 'ƒ' : c.name, ownVars(c), c.fn))),
  ];
  /** Chamadas que pausaram num yield ou num await, com as variáveis do começo delas: a mesma volta para a pilha depois. */
  const paused: CallNode[] = [];
  const started = new Map<CallNode, readonly Scalar[]>();
  for (let k = 1; k < stack.length; k++) stack[k - 1].children.push(stack[k]);
  const root = stack[0];

  for (let k = past.indexOf(first) + 1; k < past.length; k++) {
    // A biblioteca que chama a função de volta (forEach) entra e sai da pilha a cada item: a recursão é só a do aluno.
    for (const c of callChanges(past[k - 1], past[k]).filter((x) => !x.library)) {
      if (c.kind === 'return') {
        const done = stack.pop();
        if (!done) continue;
        done.active = false;
        if (c.paused) {
          paused.push(done);
          continue;
        }
        done.done = true;
        if (c.value !== undefined) done.returned = c.value;
      } else {
        const name = c.what === 'module' ? '' : c.what ? 'ƒ' : c.name;
        const same = (n: CallNode) => n.name === name && n.fn === c.fn;
        // fib(3) e fib(2) pausadas ao mesmo tempo: o n diz qual delas voltou.
        const equal = (n: CallNode) => same(n) && (started.get(n) ?? []).every((v) => c.vars.every((w) => w.name !== v.name || w.value === v.value));
        const back = c.resumed ? [equal, same].map((test) => paused.map(test).lastIndexOf(true)).find((k) => k >= 0) : undefined;
        if (back !== undefined) {
          const [again] = paused.splice(back, 1);
          again.active = true;
          stack.push(again);
          continue;
        }
        const child = node(name, c.vars, c.fn);
        started.set(child, c.vars);
        // Ninguém embaixo dela: a do setTimeout e a que o asyncio marcou ficam penduradas no começo do programa.
        (stack.at(-1) ?? root).children.push(child);
        stack.push(child);
      }
    }
  }

  // Recursão que se divide: alguma chamada com dois filhos de mesmo nome que ela.
  let branching = false;
  const byName: Record<string, number> = {};
  const byLabel: Record<string, number> = {};
  const walk = (n: CallNode) => {
    const named = n.name !== '' && n.name !== 'ƒ';
    if (named && n.children.filter((c) => c.name === n.name && c.fn === n.fn).length >= 2) branching = true;
    if (named) {
      const key = n.fn ?? n.name;
      byName[key] = (byName[key] ?? 0) + 1;
      byLabel[n.label] = (byLabel[n.label] ?? 0) + 1;
    }
    for (const c of n.children) walk(c);
  };
  if (!root) return undefined;
  walk(root);
  if (!branching) return undefined;
  const repeated = Object.fromEntries(Object.entries(byLabel).filter(([, n]) => n > 1));
  return { root, calls: Math.max(...Object.values(byName)), repeated };
}
