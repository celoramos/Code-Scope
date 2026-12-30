import type { Block } from './block';
import { callChanges } from './calls';
import { balanced, isSafe, splitTop, type Syntax } from './condition';
import { IDENT, NAME_END, NAME_START } from './names';
import type { Snapshot } from './snapshot';

/*
 * O for (começo; condição; passo) é uma linha só no editor, mas roda em três pedaços. Quem para uma vez
 * por linha (Java, gdb, Delve) para nela antes do começo ou antes do passo: com i valendo 3 e i++ por
 * rodar, "i < 4" lido na hora daria verdadeiro num laço que acabou. Aqui sai o que ainda vai rodar.
 */

/** Pedaço do for em que o programa parou. */
export type ForPhase = 'start' | 'test' | 'step';

export interface ForHeader {
  /** O começo e o passo, com os espaços que têm no código. */
  start: string;
  step: string;
  /** Coluna (a partir de 0) em que cada pedaço começa: começo, condição e passo. */
  at: [number, number, number];
}

/** Um valor que muda antes de a condição ser testada. */
export interface Assignment {
  name: string;
  /** O valor novo, escrito com os valores de antes: "(i + 1)". */
  expr: string;
}

/** O que ainda vai rodar na linha antes da condição. */
export interface Ahead {
  phase: 'start' | 'step';
  /** O pedaço, como está no código: "i++". */
  code: string;
  vars: { name: string; value?: string }[];
  /** O debugger para de novo na condição: esta parada é só a do começo ou a do passo. */
  again?: true;
}

/** O passo com os valores que o começo ou o i++ vão deixar: é com eles que a condição é testada. */
export function afterAhead(s: Snapshot, ahead: Ahead): Snapshot {
  if (ahead.vars.length === 0) return s;
  const names = new Set(ahead.vars.map((v) => v.name));
  const known = ahead.vars.filter((v): v is { name: string; value: string } => v.value !== undefined);
  return {
    ...s,
    pointers: [...s.pointers.filter((p) => !names.has(p.name)), ...known.filter((v) => Number.isInteger(Number(v.value))).map((v) => ({ name: v.name, value: Number(v.value) }))],
    scalars: [...(s.scalars ?? []).filter((v) => !names.has(v.name)), ...known.filter((v) => !Number.isInteger(Number(v.value)))],
  };
}

const NAME = new RegExp(`^${IDENT}$`, 'u');
const STEP_ONE = new RegExp(`^(?:(\\+\\+|--)\\s*(${IDENT})|(${IDENT})\\s*(\\+\\+|--))$`, 'u');
const COMPOUND = new RegExp(`^(${IDENT})\\s*(\\+|-|\\*|/|%|<<|>>>?|&|\\||\\^)=\\s*(.+)$`, 'u');
/** "i = 0", "int i = 0", "const No *p = lista": o tipo só vale na frente do primeiro nome. */
const PLAIN = new RegExp(`^(?:[\\p{L}_$][^=()"']*?[\\s*&])?(${IDENT})\\s*:?=(?!=)\\s*(.+)$`, 'u');

/** Os três pedaços do for que começa na coluna from; undefined no for-each e no for só com a condição. */
export function forHeader(line: string, from: number, syntax: Syntax): ForHeader | undefined {
  if (syntax === 'python') return undefined;
  const open = (syntax === 'go' ? /^\s*for\s+/ : /^\s*(?:\}\s*)?for\s*\(/).exec(line.slice(from));
  if (!open) return undefined;
  const begin = from + open[0].length;
  // Em Go, a chave do corpo é a última da linha.
  const inside = syntax === 'go' ? line.slice(begin, line.lastIndexOf('{')) : balanced(line, begin - 1);
  const pieces = inside === undefined ? [] : splitTop(inside, [';']).parts;
  if (pieces.length !== 3) return undefined;
  const [start, cond, step] = pieces;
  return { start, step, at: [begin, begin + start.length + 1, begin + start.length + cond.length + 2] };
}

/** O que falta rodar do começo ou do passo: em "i++, j--" o js-debug também para no segundo, com o i++ já feito. */
export function pendingCode(header: ForHeader, phase: 'start' | 'step', column: number | undefined): string {
  const code = phase === 'start' ? header.start : header.step;
  const here = column === undefined ? 0 : column - 1 - header.at[phase === 'start' ? 0 : 2];
  let from = 0;
  for (const piece of splitTop(code, [',']).parts) {
    if (here < from + piece.length) break;
    from += piece.length + 1;
  }
  return code.slice(Math.min(from, code.length)).trim();
}

/** Pela coluna, quando o debugger para em cada pedaço (js-debug, vsdbg, lldb). */
export function phaseByColumn(header: ForHeader, column: number | undefined): ForPhase | undefined {
  if (column === undefined || column - 1 < header.at[0]) return undefined;
  if (column - 1 < header.at[1]) return 'start';
  return column - 1 < header.at[2] ? 'test' : 'step';
}

/**
 * Pelo caminho: chegar à linha vindo do corpo é uma volta do laço; vindo de fora, é a entrada.
 * back é o que veio do corpo, inclusive de uma função que ele chamou. Na dúvida, undefined.
 */
export function loopArrival(prev: Snapshot | undefined, next: Snapshot, block: Block | undefined, reason: string | undefined): 'start' | 'back' | undefined {
  if (!prev || !block || prev.file !== next.file) return undefined;
  const changes = callChanges(prev, next);
  const entered = changes.find((c) => c.kind === 'call' && c.depth === topDepth(next));
  // Função que acabou de começar: é a primeira vez que ela passa por aqui.
  if (entered) return entered.kind === 'call' && !entered.resumed ? 'start' : undefined;
  const from = lineBefore(prev, next, changes.length > 0);
  if (from === undefined || from === next.line) return undefined;
  if (from < block.from || from > block.to) return 'start';
  // Com F5, o programa pode ter saído do laço e entrado nele de novo.
  return reason === 'breakpoint' ? undefined : 'back';
}

const topDepth = (s: Snapshot) => (s.callsBelow?.total ?? 0) + (s.calls?.length ?? 1) - 1;

/** Onde a função que está parada agora estava na parada anterior: rodando, ou esperando quem ela chamou. */
const lineBefore = (prev: Snapshot, next: Snapshot, returned: boolean) => (returned ? prev.calls?.[topDepth(next) - (prev.callsBelow?.total ?? 0)]?.line : prev.line);

/** A função esperava nesta mesma linha outra terminar: for (int i = 0; i < tamanho(v); i++). A que voltou a rodar também pode ter parado aqui. */
export function waitedHere(prev: Snapshot | undefined, next: Snapshot): boolean {
  const changes = callChanges(prev, next);
  return Boolean(prev && changes.length > 0 && (lineBefore(prev, next, true) === next.line || changes.some((c) => c.kind === 'call' && c.resumed)));
}

/** O primeiro nome que o começo do for cria: "int i = 0" cria i; "i = 0" só muda um que já existe. */
export function declaredInHeader(start: string): string | undefined {
  return new RegExp(`^\\s*(?:final\\s+)?[\\p{L}_$][\\p{L}\\p{N}_$.<>\\[\\], ?]*[\\s\\]>](${IDENT})\\s*=`, 'u').exec(start)?.[1];
}

/**
 * As contas do começo ou do passo, na ordem em que rodam, cada uma escrita só com os valores de antes.
 * undefined quando não dá para saber sem rodar o programa (uma função que lê o próximo valor).
 */
export function assignments(code: string, syntax: Syntax): Assignment[] | undefined {
  const done = new Map<string, string>();
  const put = (name: string, expr: string, known: Map<string, string>) => {
    if (!isSafe(expr)) return false;
    done.set(name, `(${replaceNames(expr, known)})`);
    return true;
  };
  const pieces = splitTop(code, [',']).parts.map((p) => p.trim());
  if (syntax === 'go') {
    // i, j := 0, n-1 e i, j = i+1, j-1: os dois lados têm o mesmo número de itens, e tudo é lido antes.
    const [left, ...right] = splitTop(code, [':=', '=']).parts;
    const names = splitTop(left, [',']).parts.map((n) => n.trim());
    if (right.length === 1 && names.length > 1) {
      const values = splitTop(right[0], [',']).parts.map((v) => v.trim());
      const same = names.length === values.length && names.every((n) => NAME.test(n));
      return same && names.every((n, k) => put(n, values[k], new Map())) ? list(done) : undefined;
    }
  }
  for (const piece of pieces) {
    if (!piece) continue;
    const known = new Map(done);
    const one = STEP_ONE.exec(piece);
    const compound = one ? null : COMPOUND.exec(piece);
    const plain = one || compound ? null : PLAIN.exec(piece);
    let ok = false;
    if (one) ok = put(one[2] ?? one[3], `${one[2] ?? one[3]} ${(one[1] ?? one[4])[0]} 1`, known);
    else if (compound) ok = isSafe(compound[3]) && put(compound[1], `${compound[1]} ${compound[2]} (${compound[3]})`, known);
    else if (plain) ok = put(plain[1], plain[2], known);
    if (!ok) return undefined;
  }
  return list(done);
}

const list = (m: Map<string, string>): Assignment[] => [...m].map(([name, expr]) => ({ name, expr }));

const TOKEN = new RegExp(`(["'\`])(?:\\\\.|(?!\\1).)*\\1|${NAME_START}${IDENT}${NAME_END}`, 'gu');

/** Troca nomes de variáveis por outra expressão. Texto entre aspas e campo de objeto (p.i, p->i) ficam. */
export function replaceNames(code: string, values: ReadonlyMap<string, string>): string {
  return code.replace(TOKEN, (token, ...rest) => {
    const at = rest.find((x): x is number => typeof x === 'number') ?? 0;
    return values.has(token) && !/(?:\.|->|::)\s*$/.test(code.slice(0, at)) ? (values.get(token) as string) : token;
  });
}
