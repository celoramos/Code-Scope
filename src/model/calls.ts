import { inheritedFrom, overriddenIn, type ClassInfo } from './classes';
import { pauseIn, type Pause } from './functionAt';
import { MESSAGES, type Language } from './messages';
import { usesName } from './names';
import type { CallFrame, CallKind, Fault, Scalar, Snapshot } from './snapshot';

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
      /** A que saiu da pilha neste passo era outra chamada da mesma função. */
      other?: true;
      /** Ela voltou junto com a de cima, que ela espera num yield from ou num await. */
      waiting?: true;
      /** Outra chamada da função que acabou de sair do mesmo lugar da pilha (o callback do map, item por item). */
      again?: true;
      /** Ninguém espera por ela: é a primeira da pilha. */
      alone?: true;
      /** Ela tinha ficado marcada para rodar depois (setTimeout, then, uma tarefa do asyncio). */
      later?: true;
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
      paused?: Pause;
      /** Ela pausou porque esperava, na própria linha, a de cima que pausou. */
      waited?: true;
      /** O painel não viu as linhas do meio: ela terminou ou pausou no paused. */
      unsure?: true;
      /** Outra thread anda agora, e a dela continua presa nesta linha, esperando uma tarefa acabar. */
      held?: number;
      /** Ela não terminou: um erro a interrompeu (Snapshot.fault). maybe: ou terminou logo antes dele. */
      broken?: true | 'maybe';
      /** Ninguém continua de onde parou: ela era a primeira da pilha, ou o programa foi para outra que não a chamou. */
      alone?: true;
      library?: true;
    };

type Entered = Extract<CallChange, { kind: 'call' }>;
type Left = Extract<CallChange, { kind: 'return' }>;

/** Variáveis da própria chamada: sem as de fora que ela usa, nem as que ainda não nasceram. */
export const ownVars = (f: CallFrame): Scalar[] => f.args?.flatMap((name) => f.vars.find((v) => v.name === name) ?? []) ?? f.vars;

/** Chave de uma função em CallsBelow.same. */
const functionKey = (f: CallFrame) => f.fn ?? f.name;

/** A mesma função, e não outra com o mesmo nome. Sem fn (sessão salva antes, código sem leitura), vale o nome. */
export function sameFunction(a: CallFrame, b: CallFrame): boolean {
  return a.name === b.name && a.kind === b.kind && (a.fn === undefined || b.fn === undefined || a.fn === b.fn);
}

/** A função é a mesma, mas um parâmetro que ela nunca muda tem outro valor. */
export function otherCall(a: CallFrame, b: CallFrame): boolean {
  const value = (f: CallFrame, name: string) => f.vars.find((v) => v.name === name)?.value;
  return (b.fixed ?? []).some((name) => a.fixed?.includes(name) && value(a, name) !== value(b, name));
}

/** C#: a chamada inventada para o when de um catch não começou nem terminou nada (fault.ts). */
const invented = (s: Snapshot, f: CallFrame | undefined): boolean => f?.callback === true && s.fault?.at === 'check' && f === s.calls?.at(-1);

/** Nenhuma chamada começou nem acabou, e as variáveis na tela são de outra função: o when mostra as de quem tem o catch. */
export function filterSwaps(prev: Snapshot | undefined, next: Snapshot): boolean {
  const [a, b] = [prev?.calls?.at(-1), next.calls?.at(-1)];
  return prev !== undefined && a !== undefined && b !== undefined && (invented(prev, a) || invented(next, b)) && !sameFunction(a, b);
}

const what = (f: CallFrame): { what?: CallKind | 'module' } => (f.program ? { what: 'module' } : f.kind ? { what: f.kind } : {});
/** Nome para a frase: no código de fora das funções, o do arquivo. */
const label = (f: CallFrame) => (f.program ? (f.fn ?? f.name) : f.name);
/** Quem dá para citar pelo nome. */
const citable = (f: CallFrame | undefined) => (f && !f.program && !f.kind ? f.name : undefined);

/**
 * A pilha tem as mesmas funções, mas o topo já é outra chamada: o callback do map passou para o
 * item seguinte, ou o await deixou andar outra chamada da mesma função.
 */
function topReplaced(prev: Snapshot, next: Snapshot): boolean {
  const a = prev.calls?.at(-1);
  const b = next.calls?.at(-1);
  if (!a || !b || a.program || b.program || a.kind === 'items' || a.kind === 'class' || next.detour) return false;
  // Com o valor devolvido na mão, o passo seguinte já está fora da chamada.
  if (prev.returned?.pending) return !(next.returned?.pending && next.returned.value === prev.returned.value && next.line === prev.line);
  const code = prev.code ?? '';
  // Depois do return a chamada acabou: voltar para cima, no mesmo lugar da pilha, é a chamada seguinte.
  if ((prev.ends || /^return\b/.test(code)) && next.line < prev.line) return true;
  const changed = ownVars(b).filter((v) => ownVars(a).some((w) => w.name === v.name && w.value !== v.value));
  // Sem achar a função no código, a variável pode ser dela, e não um parâmetro.
  if (a.name === '<lambda>' && !b.fn) return next.line === prev.line && changed.length > 0;
  // No await só muda o que a própria linha guarda: i valendo 2, e não 1, é outra chamada. Com o F5, o laço pode ter andado.
  return !next.jumped && pausingAt(prev) !== undefined && changed.some((v) => !usesName(code.split('=')[0], v.name) && !/^(?:async\s+)?for\b/.test(code));
}

/** O yield ou o await da linha parada. As sessões salvas antes de o painel ler a função só têm o texto da linha. */
function pausingAt(s: Snapshot): Pause | undefined {
  return (s.calls?.at(-1)?.pausing ?? pauseIn(s.code ?? '')) || undefined;
}

/**
 * A chamada f, que o programa acaba de mostrar, é uma que o painel já viu pausar? Se ela já esteve na mesma linha com
 * os mesmos valores (own são as variáveis dela), quem está ali é outra, que começou de novo: for x in conta(3) rodou
 * outra vez.
 */
export function pausedBefore(past: readonly Snapshot[], f: CallFrame, own: ReadonlySet<string>): boolean {
  const vars = f.vars.filter((v) => own.has(v.name));
  let paused = false;
  for (let i = past.length - 1; i >= 0; i--) {
    const calls = past[i].calls ?? [];
    const k = calls.map((c) => sameFunction(c, f) && !otherCall(c, f)).lastIndexOf(true);
    if (k < 0) continue;
    if (!paused) {
      const depth = (past[i].callsBelow?.total ?? 0) + k;
      const left = i + 1 < past.length ? callChanges(past[i], past[i + 1]).find((c) => c.kind === 'return' && c.depth === depth) : undefined;
      if (left?.kind !== 'return' || !left.paused) return false;
      paused = true;
    }
    if (calls[k].line === f.line && vars.every((v) => calls[k].vars.some((w) => w.name === v.name && w.value === v.value))) return false;
    // Aqui ela começou.
    if (!calls[k].resumed && !past[i - 1]?.calls?.some((c) => sameFunction(c, f) && !otherCall(c, f))) return true;
  }
  return paused;
}

/** Da última vez que ela apareceu, a thread dela ficou presa esperando uma tarefa? */
export function heldBefore(past: readonly Snapshot[], f: CallFrame): boolean {
  for (let i = past.length - 1; i >= 0; i--) {
    const k = (past[i].calls ?? []).map((c) => sameFunction(c, f) && !otherCall(c, f)).lastIndexOf(true);
    if (k < 0) continue;
    const depth = (past[i].callsBelow?.total ?? 0) + k;
    return i + 1 < past.length && callChanges(past[i], past[i + 1]).some((c) => c.kind === 'return' && c.depth === depth && c.held !== undefined);
  }
  return false;
}

type Leaving = Pick<Left, 'value' | 'paused' | 'waited' | 'unsure' | 'held'>;

/**
 * O que houve com cada chamada que saiu da pilha, da de cima para a de baixo. Sair não é terminar: a que chegou a um
 * await sai junto com quem espera por ela, e volta sozinha depois. answered: quem esperava por elas já teve a resposta.
 */
function leavings(prev: Snapshot, next: Snapshot, left: (CallFrame | undefined)[], entered: (CallFrame | undefined)[], values: (string | undefined)[], answered: boolean): Leaving[] {
  /** Ela está de volta neste mesmo passo, mais adiante. */
  const back = (f: CallFrame) => entered.some((e) => e?.resumed && sameFunction(f, e) && !otherCall(f, e));
  // Quem estava num await e já voltou recebeu a resposta de todas que estavam em cima dela.
  const waiter = left.map((f, k) => k > 0 && f?.pausing === 'await' && back(f)).lastIndexOf(true);
  /** Não sobrou ninguém da pilha: quem anda agora é outra thread. */
  const replaced = entered.length > 0 && left.length === stackSize(prev);
  const out: Leaving[] = [];
  for (const [k, f] of left.entries()) {
    const ended: Leaving = values[k] === undefined ? {} : { value: values[k] };
    if (!f) {
      out.push(ended);
      continue;
    }
    const top = k === 0;
    /** Com a resposta entregue, só o yield ainda explica a saída dela. */
    const may = (pause: Pause | false | undefined) => (pause && !(pause === 'await' && (answered || k < waiter)) ? pause : undefined);
    const [here, ahead, above] = [may(top ? pausingAt(prev) : f.pausing), may(f.pauses), out.at(-1)];
    // Presa na linha, ela não terminou, nem quem está embaixo dela.
    if (replaced && ((f.holds && !here) || above?.held !== undefined)) out.push({ paused: 'await', unsure: true, held: f.line });
    else if (top && (ended.value !== undefined || prev.returned?.pending || prev.ends || (!here && /^return\b/.test(prev.code ?? '')))) out.push(ended);
    else if (top && here) out.push({ paused: here });
    else if (ahead && back(f)) out.push({ paused: ahead });
    // yield from e await: a de cima pausou, e esta pausa com ela.
    else if (here && above?.paused === here && !above.unsure) out.push({ paused: here, waited: true });
    else if (ahead && (!top || next.jumped || next.skipped || next.steppedOut)) out.push({ paused: ahead, unsure: true });
    else out.push(ended);
  }
  return out;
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
  const places = Array.from({ length: lengthA - common }, (_, i) => lengthA - 1 - i);
  const left = places.map(a);
  // A que voltou de um await sozinha devolve a promessa, que quem esperava já tinha.
  const values = places.map((k) => (k === 0 && a(k)?.resumed ? undefined : returnedValue(prev, next, a(k)?.name ?? '', k === lengthA - 1, k === common)));
  // No Python, quem chamou uma async só anda depois de ela terminar; nas outras, continua assim que ela pausa.
  const answered = /\.pyw?$/i.test(prev.file) && (common === lengthB || a(common - 1)?.line !== b(common - 1)?.line);
  const how = leavings(prev, next, left, next.calls.slice(Math.max(0, common - baseB)), values, answered);
  for (const [i, k] of places.entries()) {
    const f = left[i];
    if (invented(prev, f)) continue;
    // Quem chamou pode ter terminado junto: no lugar dele na pilha já está outra função. Se foi a biblioteca, é ela que continua.
    const caller = k === common && !f?.library && b(k)?.library ? b(lengthB - 1) : k - 1 < common ? (b(k - 1) ?? a(k - 1)) : a(k - 1);
    const to = citable(caller);
    /** No lugar dela já anda uma que não foi chamada por quem esperava. */
    const taken = k === common && b(k) !== undefined && !b(k)?.library && (b(k)?.resumed || b(k)?.later || how[i].unsure);
    const alone = k === 0 || taken || (k > common && (caller?.program || how[i].unsure));
    const broken = next.fault?.broke?.includes(k) ? true : next.fault?.maybe?.includes(k) ? 'maybe' : undefined;
    changes.push({
      kind: 'return',
      name: f ? label(f) : '',
      depth: k,
      ...(broken ? { broken } : how[i]),
      ...(to && !alone && !broken ? { to } : {}),
      ...(f ? what(f) : {}),
      ...(f?.owner ? { owner: f.owner } : {}),
      ...(alone ? { alone: true as const } : {}),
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
    if (invented(next, f)) continue;
    const named = !f.program && !f.kind;
    const copies = named ? next.calls.slice(0, k - baseB + 1).filter((x) => sameFunction(x, f)).length + (next.callsBelow?.same[functionKey(f)] ?? 0) : 1;
    const caller = b(k - 1);
    const twins = left.filter((x) => x !== undefined && sameFunction(x, f)) as CallFrame[];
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
      ...(f.resumed && (f.pausing || f.held) && b(k + 1)?.resumed ? { waiting: true as const } : {}),
      ...(twins.length > 0 && twins.every((x) => otherCall(x, f)) ? { other: true as const } : {}),
      ...(again ? { again: true as const } : {}),
      ...(k === 0 ? { alone: true as const } : {}),
      ...(f.later ? { later: true as const } : {}),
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
  // Toda função sem return devolve um valor vazio: dizer isso só faz barulho. O return None escrito, não. No C#, quem
  // não devolve nada nem traz um valor.
  if (value !== undefined && EMPTY_RETURNS.has(value) && !/\.cs$/i.test(prev.file) && !/\breturn\b\s*[^\s;})]/.test(prev.code ?? '')) return undefined;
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
  // O construtor da classe de cima não é herdado: o new passa por ele antes do outro.
  return from && from !== c.name ? m.callInherited(c.name, c.owner, from) : undefined;
}

const varsText = (vars: readonly Scalar[]) =>
  vars
    .slice(0, 3)
    .map((v) => `${v.name} = ${v.value}`)
    .join(', ');

const nameOf = (c: CallChange) => (c.what === 'anonymous' ? undefined : c.name);

function describeReturn(c: Left, language: Language): string {
  const m = MESSAGES[language];
  if (c.held !== undefined) return c.what === 'module' ? m.moduleHeld(c.name, c.held) : m.callHeld(nameOf(c), c.held);
  if (c.what === 'module') return c.paused && !c.unsure ? m.modulePaused(c.name) : m.moduleEnded(c.name, !c.alone);
  const back = c.alone ? undefined : { to: c.to };
  if (c.unsure && c.paused) return m.callUnsure(nameOf(c), c.paused, back);
  if (c.waited) return m.callsWaited([nameOf(c)]);
  if (c.paused) return m.callPaused(nameOf(c), c.paused);
  switch (c.what) {
    case 'class':
      return m.classBodyEnded(c.name);
    case 'fields':
    case 'statics':
      return m.classSetupEnded(c.what, c.owner);
    case 'items':
      return m.itemsEnded;
    default:
      return m.callReturned(nameOf(c), c.value, back);
  }
}

function describeEntry(c: Entered, language: Language): string {
  const m = MESSAGES[language];
  const vars = varsText(c.vars);
  if (c.what === 'module') return c.resumed ? m.moduleResumed(c.name) : c.alone ? m.moduleRuns(c.name) : m.moduleEntered(c.name);
  if (c.resumed) return c.other ? m.callOther(nameOf(c), vars) : m.callResumed(nameOf(c), vars);
  const who = c.later ? 'scheduled' : c.alone ? 'nobody' : 'caller';
  switch (c.what) {
    case 'class':
      return m.classBodyEntered(c.name);
    case 'fields':
    case 'statics':
      return m.classSetupEntered(c.what, c.owner);
    case 'items':
      return m.itemsEntered;
    default:
      if (!c.recursive) return m.callEntered(nameOf(c), vars, who);
      return c.by ? m.callRecursiveVia(c.name, c.by, vars, c.copies) : m.callRecursive(c.name, vars, c.copies);
  }
}

/** Frase do modo iniciante para uma chamada que começou ou terminou. */
export function describeCall(c: CallChange, language: Language): string {
  return c.kind === 'return' ? describeReturn(c, language) : describeEntry(c, language);
}

/** Acima disto, as chamadas de um passo só viram uma contagem: o erro que sobe por 30 níveis, o F5 até o fundo da recursão. */
const MANY_CALLS = 3;

/** Os nomes de poucas funções diferentes; mais que isso, ou o que não é função, vira uma contagem. */
function whoAre(calls: readonly Left[]): (string | undefined)[] | number {
  const names = calls.map(nameOf);
  const functions = calls.every((c) => !c.what || c.what === 'anonymous');
  return functions && names.length <= MANY_CALLS && new Set(names).size === names.length ? names : names.length;
}

/** As que o erro tirou da pilha: a que falhou e as que esperavam por ela. */
function describeBroken(broken: readonly Left[], { line, fn, still }: Fault, language: Language): string[] {
  const m = MESSAGES[language];
  const [first, ...waiting] = broken;
  const who = whoAre(broken);
  /** O erro já tinha interrompido outra. */
  const again = still === true && fn !== undefined && fn !== first.name;
  if (waiting.length > 0 && typeof who === 'number') return [m.callsBroken(who, line, again)];
  return [m.callBroken(m.callPart(nameOf(first), first.what, first.owner), line, again), ...(waiting.length > 0 ? [m.callsBrokenToo(waiting.map(nameOf))] : [])];
}

/**
 * O que dizer das que saíram. Ficam sem frase o arquivo que começou o programa, porque ninguém espera por ele, quem só
 * repassava os yields da que pausou, e a que estava embaixo e o painel não sabe se terminou. Das que a thread segura,
 * só a de cima, que é quem espera a tarefa.
 */
function describeLeft(left: readonly Left[], fault: Fault | undefined, language: Language): string[] {
  const m = MESSAGES[language];
  const held = left.find((c) => c.held !== undefined);
  const told = left.filter((c, k) => {
    if (c.held !== undefined) return c === held;
    if (c.broken && c.library) return false;
    if (c.what === 'module' && c.depth === 0) return k === 0 && c.paused && !c.unsure;
    return c.waited ? c.paused === 'await' : k === 0 || !c.unsure;
  });
  const ended = told.filter((c) => !c.paused && !c.broken);
  const waited = told.filter((c) => c.waited);
  const broken = told.filter((c) => c.broken === true);
  const maybe = told.filter((c) => c.broken === 'maybe');
  const last = ended.at(-1);
  const notes: string[] = [];
  for (const c of told) {
    if (c.broken) {
      if (fault && c === broken[0]) notes.push(...describeBroken(broken, fault, language));
      else if (c === maybe[0]) notes.push(m.callsMaybeBroken(whoAre(maybe)));
      // Muitas de uma vez viram uma contagem, no lugar da primeira delas.
    } else if (!c.paused && left.length > MANY_CALLS && ended.length > 1) {
      if (c === ended[0]) notes.push(m.callsEnded(ended.length, last === left.at(-1) && !last?.alone));
    } else if (!c.waited) notes.push(describeReturn(c, language));
    else if (c === waited[0]) notes.push(m.callsWaited(whoAre(waited)));
  }
  return notes;
}

/** Frases do modo iniciante para tudo que entrou e saiu da pilha num passo. */
export function describeCalls(changes: readonly CallChange[], { classes, fault }: Pick<Snapshot, 'classes' | 'fault'>, language: Language): string[] {
  const m = MESSAGES[language];
  const left = changes.filter((c): c is Left => c.kind === 'return');
  const entered = changes.filter((c): c is Entered => c.kind === 'call' && !c.waiting);
  const next = entered[0];
  // A mesma função, chamada de novo no mesmo lugar: uma frase conta as duas pontas.
  if (next?.again && left.length === 1) {
    const { value, paused, unsure } = left[0];
    const [name, vars] = [nameOf(next), varsText(next.vars)];
    if (unsure) return [m.callOther(name, vars)];
    if (paused) return [m.callSwitched(name, paused, vars)];
    // A outra já tinha começado: o programa volta para ela.
    return next.resumed ? [m.callReturned(name, value, undefined), m.callOther(name, vars)] : [m.callAgain(name, value, vars)];
  }
  const notes = describeLeft(left, fault, language);
  if (entered.length > MANY_CALLS) {
    const top = entered[entered.length - 1];
    return [...notes, m.callsStarted(entered.length, top.what ? undefined : top.name, varsText(top.vars))];
  }
  for (const c of entered) {
    notes.push(describeCall(c, language));
    const poly = polymorphismNote(c, classes, language);
    if (poly) notes.push(poly);
  }
  // O arquivo acabou, e o debugger ainda anda pela biblioteca que o rodou.
  return notes.length === 0 && left[0] && !left[0].broken ? [describeReturn(left[0], language)] : notes;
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
  if (r.pending && top && !top.program) {
    const name = top.kind ? undefined : top.name;
    return stackSize(snapshot) > 1 ? m.callReturning(name, r.value, true) : top.resumed ? m.asyncEnding(name) : m.callReturning(name, r.value, false);
  }
  if (r.pending) return undefined;
  return r.function ? m.callGaveBack(r.function, r.value) : undefined;
}

/** Tamanho da pilha inteira, com as chamadas que o painel só conta e o código de fora das funções. */
export const stackSize = (s: Snapshot): number => (s.callsBelow?.total ?? 0) + (s.calls?.length ?? 0);

/** Funções em andamento, com as que o painel só conta: o código de fora das funções não entra. */
export function callDepth(s: Snapshot): number {
  return (s.calls ?? []).filter((c) => !c.program).length + (s.callsBelow?.functions ?? 0);
}

/** Quantas chamadas da mesma função há na pilha, contando a do topo. */
export function copiesOf(s: Snapshot, frame: CallFrame): number {
  return (s.calls ?? []).filter((c) => sameFunction(c, frame)).length + (s.callsBelow?.same[functionKey(frame)] ?? 0);
}
