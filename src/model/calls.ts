import { inheritedFrom, overriddenIn, type ClassInfo } from './classes';
import { MESSAGES, type Language } from './messages';
import { usesName } from './names';
import type { CallFrame, CallKind, Scalar, Snapshot } from './snapshot';

/** Uma chamada que começou ou terminou entre dois passos. */
export type CallChange =
  | {
      kind: 'call';
      name: string;
      /** Posição na pilha, a partir de 0 (embaixo). */
      depth: number;
      /** A função chamou a si mesma (direta ou indiretamente). */
      recursive: boolean;
      /** Quantas chamadas da mesma função estão na pilha agora. */
      copies: number;
      /** Quem chamou, na recursão que passa por outra função (par chama impar, que chama par). */
      by?: string;
      /** Classe do objeto do método, quando é método. */
      owner?: string;
      /** Qual função é, quando o nome não basta. */
      fn?: string;
      /** O que começou a rodar, quando não é uma função com nome. */
      what?: CallKind | 'module';
      /** A função não começou agora: tinha pausado num yield ou num await, ou é da biblioteca e esperava a do aluno. */
      resumed?: true;
      /** Outra chamada da função que acabou de sair do mesmo lugar da pilha (o callback do map, item por item). */
      again?: true;
      library?: true;
      vars: Scalar[];
    }
  | {
      kind: 'return';
      /** Vazio numa chamada funda, que o painel só conta. */
      name: string;
      depth: number;
      /** Valor devolvido, quando o debugger informa. */
      value?: string;
      /** Quem continua rodando depois do retorno. */
      to?: string;
      what?: CallKind | 'module';
      owner?: string;
      /** A função não terminou: pausou num yield ou num await. */
      paused?: 'yield' | 'await';
      library?: true;
    };

type Entered = Extract<CallChange, { kind: 'call' }>;
type Left = Extract<CallChange, { kind: 'return' }>;

/** Variáveis da própria chamada: sem as de fora que ela usa, nem as que ainda não nasceram. */
export const ownVars = (f: CallFrame): Scalar[] => f.args?.flatMap((name) => f.vars.find((v) => v.name === name) ?? []) ?? f.vars;

/** Chave de uma função em CallsBelow.same. */
const functionKey = (f: CallFrame) => f.fn ?? f.name;

/** A mesma função, e não outra com o mesmo nome. Sem fn (sessão salva antes, código sem leitura), vale o nome. */
function sameFunction(a: CallFrame, b: CallFrame): boolean {
  return a.name === b.name && a.kind === b.kind && (a.fn === undefined || b.fn === undefined || a.fn === b.fn);
}

/** A função é a mesma, mas um parâmetro que ela nunca muda tem outro valor. */
function otherCall(a: CallFrame, b: CallFrame): boolean {
  const value = (f: CallFrame, name: string) => f.vars.find((v) => v.name === name)?.value;
  return (b.fixed ?? []).some((name) => a.fixed?.includes(name) && value(a, name) !== value(b, name));
}

const what = (f: CallFrame): { what?: CallKind | 'module' } => (f.program ? { what: 'module' } : f.kind ? { what: f.kind } : {});
/** Nome para a frase: no código de fora das funções, o do arquivo. */
const label = (f: CallFrame) => (f.program ? (f.fn ?? f.name) : f.name);
/** Quem dá para citar pelo nome. */
const citable = (f: CallFrame | undefined) => (f && !f.program && !f.kind ? f.name : undefined);

const PAUSE = /\b(yield|await)\b/;

/**
 * A pilha tem as mesmas funções, mas o topo já é outra chamada: o callback do map passou para o
 * item seguinte, ou o await deixou andar outra chamada da mesma função.
 */
function topReplaced(prev: Snapshot, next: Snapshot): boolean {
  const a = prev.calls?.at(-1);
  const b = next.calls?.at(-1);
  if (!a || !b || a.program || b.program || a.kind === 'items' || a.kind === 'class') return false;
  // Com o valor devolvido na mão, o passo seguinte já está fora da chamada.
  if (prev.returned?.pending) return !(next.returned?.pending && next.returned.value === prev.returned.value && next.line === prev.line);
  const code = prev.code ?? '';
  // Depois do return a chamada acabou: voltar para cima, no mesmo lugar da pilha, é a chamada seguinte.
  if ((prev.ends || /^return\b/.test(code)) && next.line < prev.line) return true;
  const changed = ownVars(b).filter((v) => ownVars(a).some((w) => w.name === v.name && w.value !== v.value));
  // Sem achar a função no código, a variável pode ser dela, e não um parâmetro.
  if (a.name === '<lambda>' && !b.fn) return next.line === prev.line && changed.length > 0;
  // No await só muda o que a própria linha guarda: i valendo 2, e não 1, é outra chamada.
  return PAUSE.test(code) && changed.some((v) => !usesName(code.split('=')[0], v.name) && !/^(?:async\s+)?for\b/.test(code));
}

/** Chamadas que entraram e saíram da pilha de prev para next. */
export function callChanges(prev: Snapshot | undefined, next: Snapshot): CallChange[] {
  if (!prev?.calls || !next.calls) return [];
  // As posições são as da pilha inteira: calls só tem as chamadas de cima.
  const baseA = prev.callsBelow?.total ?? 0;
  const baseB = next.callsBelow?.total ?? 0;
  const lengthA = baseA + prev.calls.length;
  const lengthB = baseB + next.calls.length;
  const a = (k: number) => prev.calls?.[k - baseA];
  const b = (k: number) => next.calls?.[k - baseB];
  // Embaixo do que foi lido, a pilha não mudou.
  let common = Math.min(Math.max(baseA, baseB), lengthA, lengthB);
  for (; common < lengthA && common < lengthB; common++) {
    const [x, y] = [a(common), b(common)];
    if (x && y && (!sameFunction(x, y) || otherCall(x, y))) break;
  }
  if (common === lengthA && common === lengthB) {
    // Mesma pilha: nenhuma chamada nova nem terminada (pode ter havido uma chamada inteira no F10).
    if (!topReplaced(prev, next)) return [];
    common--;
  }
  const [x, y] = [a(common), b(common)];
  const again = common === lengthA - 1 && common === lengthB - 1 && x !== undefined && y !== undefined && sameFunction(x, y);

  const changes: CallChange[] = [];
  // Primeiro quem saiu, do topo para baixo; depois quem entrou, de baixo para o topo.
  for (let k = lengthA - 1; k >= common; k--) {
    const f = a(k);
    // Quem chamou pode ter terminado junto: no lugar dele na pilha já está outra função. Se foi a biblioteca, é ela que continua.
    const to = citable(k === common && !f?.library && b(k)?.library ? b(lengthB - 1) : k - 1 < common ? (b(k - 1) ?? a(k - 1)) : a(k - 1));
    const value = f ? returnedValue(prev, next, f.name, k === lengthA - 1, k === common) : undefined;
    const pause = f && k === lengthA - 1 && value === undefined && !f.program ? PAUSE.exec(prev.code ?? '')?.[1] : undefined;
    changes.push({
      kind: 'return',
      name: f ? label(f) : '',
      depth: k,
      ...(value !== undefined ? { value } : {}),
      ...(to ? { to } : {}),
      ...(f ? what(f) : {}),
      ...(f?.owner ? { owner: f.owner } : {}),
      ...(pause ? { paused: pause as 'yield' | 'await' } : {}),
      ...(f?.library ? { library: true as const } : {}),
    });
  }
  const ownLeft = changes.some((c) => !c.library);
  for (let k = common; k < lengthB; k++) {
    const f = b(k);
    if (!f) {
      changes.push({ kind: 'call', name: '', depth: k, recursive: false, copies: 1, vars: [] });
      continue;
    }
    const named = !f.program && !f.kind;
    const copies = named ? next.calls.slice(0, k - baseB + 1).filter((x) => sameFunction(x, f)).length + (next.callsBelow?.same[functionKey(f)] ?? 0) : 1;
    const caller = b(k - 1);
    const by = copies > 1 && caller && !sameFunction(caller, f) ? citable(caller) : undefined;
    changes.push({
      kind: 'call',
      name: label(f),
      depth: k,
      recursive: copies > 1,
      copies,
      vars: ownVars(f),
      ...(by ? { by } : {}),
      ...(f.owner ? { owner: f.owner } : {}),
      ...(f.fn && !f.program ? { fn: f.fn } : {}),
      ...what(f),
      ...(f.resumed || (f.library && ownLeft) ? { resumed: true as const } : {}),
      ...(again ? { again: true as const } : {}),
      ...(f.library ? { library: true as const } : {}),
    });
  }
  return changes;
}

/**
 * O que contar ao aluno. A biblioteca só está na pilha quando o programa para dentro dela: ao chamar a função do
 * aluno ela não terminou, e na volta ela já estava rodando.
 */
export function toldCalls(changes: CallChange[]): CallChange[] {
  const ownEntered = changes.some((c) => c.kind === 'call' && !c.library);
  return changes.filter((c) => !c.library || !(c.kind === 'call' ? c.resumed : ownEntered));
}

/**
 * O valor devolvido por uma chamada que saiu da pilha. O js-debug mostra o
 * valor no passo anterior, ainda dentro da função (pending); o debugpy
 * mostra no passo seguinte, já em quem chamou, com o nome da função.
 */
function returnedValue(prev: Snapshot, next: Snapshot, name: string, wasTop: boolean, isLast: boolean): string | undefined {
  const value =
    isLast && next.returned && !next.returned.pending && (next.returned.function ?? name) === name ? next.returned.value : wasTop && prev.returned?.pending ? prev.returned.value : undefined;
  // Toda função sem return devolve um valor vazio: dizer isso só faz barulho. O return None escrito, não.
  if (value !== undefined && EMPTY_RETURNS.has(value) && !/\breturn\b\s*[^\s;})]/.test(prev.code ?? '')) return undefined;
  return value;
}

/**
 * O método que rodou é a versão de uma subclasse: bichos[i].falar() rodou o
 * falar de Cachorro, e não o de Animal.
 */
export function polymorphismNote(c: CallChange, classes: Record<string, ClassInfo> | undefined, language: Language): string | undefined {
  if (c.kind !== 'call' || !c.owner || !classes) return undefined;
  const m = MESSAGES[language];
  const base = overriddenIn(classes, c.owner, c.name);
  if (base) return m.callPolymorphic(c.name, c.owner, base);
  const from = inheritedFrom(classes, c.owner, c.name);
  return from ? m.callInherited(c.name, c.owner, from) : undefined;
}

const varsText = (vars: readonly Scalar[]) =>
  vars
    .slice(0, 3)
    .map((v) => `${v.name} = ${v.value}`)
    .join(', ');

function describeReturn(c: Left, language: Language): string {
  const m = MESSAGES[language];
  if (c.paused) return m.callPaused(c.what === 'anonymous' ? undefined : c.name, c.paused);
  switch (c.what) {
    case 'module':
      return m.moduleEnded(c.name);
    case 'class':
      return m.classBodyEnded(c.name);
    case 'fields':
    case 'statics':
      return m.classSetupEnded(c.what, c.owner);
    case 'items':
      return m.itemsEnded;
    case 'anonymous':
      return m.callReturned(undefined, c.value, c.to);
    default:
      return m.callReturned(c.name, c.value, c.to);
  }
}

function describeEntry(c: Entered, language: Language): string {
  const m = MESSAGES[language];
  const vars = varsText(c.vars);
  const name = c.what === 'anonymous' ? undefined : c.name;
  if (c.resumed) return m.callResumed(name, vars);
  switch (c.what) {
    case 'module':
      return m.moduleEntered(c.name);
    case 'class':
      return m.classBodyEntered(c.name);
    case 'fields':
    case 'statics':
      return m.classSetupEntered(c.what, c.owner);
    case 'items':
      return m.itemsEntered;
    case 'anonymous':
      return m.callEntered(undefined, vars);
    default:
      if (!c.recursive) return m.callEntered(c.name, vars);
      return c.by ? m.callRecursiveVia(c.name, c.by, vars, c.copies) : m.callRecursive(c.name, vars, c.copies);
  }
}

/** Frase do modo iniciante para uma chamada que começou ou terminou. */
export function describeCall(c: CallChange, language: Language): string {
  return c.kind === 'return' ? describeReturn(c, language) : describeEntry(c, language);
}

/** Acima disto, as chamadas de um passo só viram uma contagem: o erro que sobe por 30 níveis, o F5 até o fundo da recursão. */
const MANY_CALLS = 3;

/** Frases do modo iniciante para tudo que entrou e saiu da pilha num passo. */
export function describeCalls(changes: readonly CallChange[], classes: Record<string, ClassInfo> | undefined, language: Language): string[] {
  const m = MESSAGES[language];
  const left = changes.filter((c): c is Left => c.kind === 'return');
  const entered = changes.filter((c): c is Entered => c.kind === 'call');
  const next = entered[0];
  // A mesma função, chamada de novo no mesmo lugar: uma frase conta as duas pontas.
  if (next?.again && left.length === 1) {
    const { value, paused } = left[0];
    const name = next.what === 'anonymous' ? undefined : next.name;
    return [paused ? m.callSwitched(name, paused, varsText(next.vars)) : m.callAgain(name, value, varsText(next.vars))];
  }
  const notes = left.length > MANY_CALLS ? [m.callsEnded(left.length)] : left.map((c) => describeCall(c, language));
  if (entered.length > MANY_CALLS) {
    const top = entered[entered.length - 1];
    return [...notes, m.callsStarted(entered.length, top.what ? undefined : top.name, varsText(top.vars))];
  }
  for (const c of entered) {
    notes.push(describeCall(c, language));
    const poly = polymorphismNote(c, classes, language);
    if (poly) notes.push(poly);
  }
  return notes;
}

/** Valores vazios que toda função sem return devolve: dizer isso só faz barulho. */
const EMPTY_RETURNS = new Set(['None', 'undefined', 'null', 'void', 'nil']);

/**
 * Frase sobre o valor devolvido num passo que não trocou de função: a função
 * parada chegou ao return (js-debug), ou uma chamada inteira rodou no F10
 * (debugpy).
 */
export function returnNote(snapshot: Snapshot, prev: Snapshot | undefined, language: Language): string | undefined {
  const r = snapshot.returned;
  if (!r || EMPTY_RETURNS.has(r.value)) return undefined;
  // O debugpy repete o "(return)" no passo seguinte: só vale a primeira vez.
  if (prev?.returned && prev.returned.function === r.function && prev.returned.value === r.value) return undefined;
  const m = MESSAGES[language];
  const top = snapshot.calls?.at(-1);
  if (r.pending && top && !top.program && !top.kind && /\.rb$/i.test(snapshot.file) && !/^return(?![\p{L}\p{N}_])/u.test(snapshot.code ?? '')) return m.callEnding(top.name, r.value);
  if (r.pending) return top && !top.program ? m.callReturning(top.kind ? undefined : top.name, r.value) : undefined;
  return r.function ? m.callGaveBack(r.function, r.value) : undefined;
}

/** Funções em andamento, com as que o painel só conta: o código de fora das funções não entra. */
export function callDepth(s: Snapshot): number {
  return (s.calls ?? []).filter((c) => !c.program).length + (s.callsBelow?.functions ?? 0);
}

/** Quantas chamadas da mesma função há na pilha, contando a do topo. */
export function copiesOf(s: Snapshot, frame: CallFrame): number {
  return (s.calls ?? []).filter((c) => sameFunction(c, frame)).length + (s.callsBelow?.same[functionKey(frame)] ?? 0);
}
