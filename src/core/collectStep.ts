import { collectSnapshot, type Collected, type FramePlace, type Limits, type Session } from '../debug/dapCollector';
import { applyCollectionRoles, pickAdapter } from '../debug/adapters';
import { declaredClasses, declaredEnums } from '../debug/adapters/adapter';
import { evaluateCondition, type HeaderRun } from '../debug/conditionEval';
import { readExceptionInfo, type ExceptionInfoBody } from '../debug/exceptionFilters';
import { parseAnnotations } from '../model/annotations';
import { blockOf, breaksOut, headerAt, inCatch } from '../model/block';
import { ownCall } from '../model/callee';
import { commandAt } from '../model/command';
import { callChanges } from '../model/calls';
import { parseClasses } from '../model/classes';
import { walkedBy } from '../model/graph';
import { indexNames } from '../model/indexNames';
import { parseCondition, type Syntax } from '../model/condition';
import { dropDefinitions, dropVariables, libraryModules, loopVariables, notYetDeclared, variableNames, type Before } from '../model/declared';
import { enclosingFunction } from '../model/enclosing';
import { assignments, declaredInHeader, forHeader, loopArrival, pendingCode, phaseByColumn, replaceNames, waitedHere, type ForHeader } from '../model/forHeader';
import { braceFunctions, functionAt } from '../model/functionAt';
import { IDENT, NAME_END, usesName } from '../model/names';
import { usedNames } from '../model/outer';
import { pointerLengths } from '../model/pointerLengths';
import type { Snapshot } from '../model/snapshot';
import { notYetCreated } from '../model/tdz';
import { applyTextRoles } from '../model/text';

/*
 * Uma parada do debugger vira um Snapshot. Não depende do editor: o VS Code
 * passa a sessão DAP dele, e o plugin JetBrains passa uma sessão que responde
 * as mesmas requisições lendo o depurador da IDE.
 */

export interface Source {
  text: string;
  lines: string[];
}

/** Classes e enums que o programa declara. */
export interface Declarations {
  classes: ReadonlySet<string>;
  enums: ReadonlySet<string>;
}

export interface StepOptions {
  /** Tipo da sessão ("java", "python"...), que escolhe o adaptador. */
  debugType: string;
  limits: Limits;
  /** Texto do arquivo; undefined quando não dá para ler. */
  readSource: (file: string) => Promise<Source | undefined>;
  /**
   * Declarações dos outros arquivos do programa (No.java ao lado do Main.java), com as extensões
   * da linguagem do arquivo parado. Sem isto, só valem as classes do próprio arquivo.
   */
  projectDeclarations?: (file: string, extensions: readonly string[]) => Promise<Declarations> | undefined;
  previous?: Snapshot;
  reason?: string;
  /** Houve paradas que o painel não leu entre previous e esta. */
  missed?: boolean;
}

export interface Step {
  snapshot: Snapshot;
  collected: Collected;
}

export async function collectStep(session: Session, threadId: number | undefined, opts: StepOptions): Promise<Step | undefined> {
  const thread = threadId ?? (await firstThread(session));
  if (thread === undefined) return undefined;
  // O mesmo arquivo serve para achar as classes do aluno e o texto da linha.
  const sources = new Map<string, Promise<Source | undefined>>();
  const sourceOf = (file: string) => {
    if (!sources.has(file)) sources.set(file, opts.readSource(file));
    return sources.get(file) as Promise<Source | undefined>;
  };
  // As classes de um objeto podem morar em outro arquivo do programa: as do projeto entram junto.
  const project = async (file: string) => (await opts.projectDeclarations?.(file, pickAdapter(opts.debugType, file).extensions)?.catch(() => undefined)) ?? undefined;
  const collected = await collectSnapshot(session, thread, (file) => pickAdapter(opts.debugType, file), opts.limits, {
    userTypes: async (file) => {
      const s = await sourceOf(file);
      if (!s) return undefined;
      const others = await project(file);
      return others ? new Set([...declaredClasses(s.text), ...others.classes]) : declaredClasses(s.text);
    },
    enumTypes: async (file) => {
      const s = await sourceOf(file);
      if (!s) return undefined;
      const others = await project(file);
      return others ? new Set([...declaredEnums(s.text), ...others.enums]) : declaredEnums(s.text);
    },
    previous: opts.previous,
    // Dentro de uma função: os nomes que ela usa, para trazer as globais, os static e o closure.
    outer: async (file, line, adapter) => {
      const s = await sourceOf(file);
      if (!s) return undefined;
      const python = adapter.id === 'python';
      const fn = enclosingFunction(s.text, line, python);
      return fn ? { used: usedNames(fn, python), declared: adapter.outerNames?.(s.text) ?? [] } : undefined;
    },
    functionAt: async (file, line, name, adapter) => {
      const s = await sourceOf(file);
      return s ? functionAt(s.text, line, name, adapter.id === 'python') : undefined;
    },
    pointerLengths: async (file, line) => {
      const s = await sourceOf(file);
      return s ? pointerLengths(s.text, line) : undefined;
    },
    // Em C, a variável declarada mais abaixo guarda lixo: só entra quando a declaração rodar.
    notYetDeclared: async (at, names, adapter) => {
      if (adapter.id !== 'c') return undefined;
      const s = await sourceOf(at.file);
      return s ? notYetDeclared(s.text, at.line, names, sameCallBefore(opts.previous, at)) : undefined;
    },
    inCatch: async (file, line, name, adapter) => {
      const s = await sourceOf(file);
      return s ? inCatch(s.lines, line, adapter.id === 'python', name) : undefined;
    },
  });
  if (!collected) return undefined;
  const snap = collected.snapshot;
  const source = await sourceOf(snap.file);
  snap.code = source?.lines[snap.line - 1]?.trim();
  if (source) applyCollectionRoles(snap, source.text, collected.adapter);
  if (source) applyTextRoles(snap, source.text);
  if (source) snap.indexNames = [...indexNames(source.text)].filter((n) => snap.pointers.some((p) => p.name === n));
  if (collected.adapter.id === 'go') keepLoopVariable(snap, opts.previous);
  if (source && collected.adapter.id === 'javascript') {
    dropVariables(snap, libraryModules(source.text, snap.maps));
    if (collected.raw.frame.column) dropVariables(snap, notYetCreated(source.text, snap.line, collected.raw.frame.column));
  }
  if (source) dropDefinitions(snap, source.text, collected.adapter.id === 'python');
  // Dicionário de listas pode ser um grafo: na função parada, quem percorre as vizinhas é o nó atual da busca.
  const lists = source ? (snap.maps ?? []).filter((m) => m.entries.some((e) => e.items)) : [];
  if (source && lists.length > 0) {
    const scope = enclosingFunction(source.text, snap.line, collected.adapter.id === 'python') ?? source.text;
    for (const map of lists) map.walked = walkedBy(scope, map.name);
  }
  // Classes do arquivo: herança (polimorfismo) e se escrevem equals (identidade e igualdade).
  const classes = source ? parseClasses(source.text) : {};
  if (Object.keys(classes).length > 0) snap.classes = classes;
  // Exercício e notas do professor vêm de comentários no próprio arquivo.
  if (source) {
    const { notes, exercise } = parseAnnotations(source.text);
    const here = notes.get(snap.line);
    if (here?.length) snap.notes = here;
    if (exercise) snap.exercise = exercise;
  }
  if (opts.reason === 'breakpoint' && opts.previous) snap.jumped = true;
  if (opts.reason === 'exception') snap.exception = await readException(session, thread);
  const enters = source && !snap.exception ? ownCall(snap.code, source.text, collected.adapter.id === 'python') : undefined;
  if (enters) snap.enters = enters;
  const syntax = conditionSyntax(collected.adapter.id);
  const column = collected.raw.frame.column;
  const line = source?.lines[snap.line - 1];
  const place = source ? headerAt(source.lines, snap.line, syntax, column) : undefined;
  const block = source ? blockOf(source.lines, snap.line, syntax, column) : undefined;
  if (block) snap.block = block;
  // O gdb para no for antes de o "int i = 0" rodar: ali o i também é lixo.
  if (source && collected.adapter.id === 'c' && (!opts.previous || (!opts.missed && loopArrival(opts.previous, snap, block, opts.reason) === 'start'))) dropVariables(snap, loopVariables(source.text, snap.line));
  // O js-debug e o vsdbg param em cada comando da linha.
  const here = line && column && STOPS_AT_COMMANDS.has(collected.adapter.id) ? commandAt(line, column) : undefined;
  if (here) snap.here = here;
  const breaks = source && syntax !== 'python' ? breaksOut(source.lines, snap.line, column) : undefined;
  if (breaks) snap.breaks = breaks;
  if (source && syntax !== 'python' && snap.code?.startsWith('}') && braceFunctions(source.text).some((f) => f.end === snap.line && f.start < snap.line)) snap.ends = true;
  // O debugpy também conta o que a biblioteca chamou por dentro (o decorating_function do lru_cache): só
  // interessa a função que o código do aluno escreve, na linha que rodou ou num def.
  const gave = snap.returned?.function;
  if (gave && source && !usesName(opts.previous?.code ?? '', gave) && !new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${gave}${NAME_END}`, 'mu').test(source.text)) delete snap.returned;
  // A linha parada testa uma condição? Cada parte vira verdadeiro ou falso antes de rodar. Parado no corpo,
  // na mesma linha, a condição já foi testada: perguntar de novo diria "vai entrar no if" a quem já entrou.
  // Com for (...) for (...) na mesma linha, vale o laço em que o programa está.
  const parsed = snap.exception || place?.where !== 'header' ? undefined : parseCondition(line?.slice(place.from), syntax);
  if (parsed) {
    const run = parsed.keyword === 'for' && line !== undefined && place ? headerRun(line, place.from, column, snap, opts, collected.adapter.id) : undefined;
    // O passo muda o programa (c = le()): o que a condição vai dar, só rodando.
    if (run === 'unknown') return { snapshot: snap, collected };
    const { truth, truthy, constants } = collected.adapter;
    snap.condition = await evaluateCondition(session, collected.raw.frame.id, parsed, snap, run, { truth, truthy, constants: source && constants?.(source.text) });
    if (startsLoop(snap, opts, run)) snap.condition.first = true;
  }
  return { snapshot: snap, collected };
}

/** A mesma chamada, no mesmo lugar da pilha, no passo anterior. */
function sameCallBefore(previous: Snapshot | undefined, at: FramePlace): Before {
  const k = at.height - (previous?.callsBelow?.total ?? 0);
  const call = previous?.calls?.[k];
  if (!previous || !call || call.name !== at.name) return {};
  return { line: call.line, names: k === (previous.calls?.length ?? 0) - 1 ? variableNames(previous) : call.vars.map((v) => v.name) };
}

const STOPS_AT_COMMANDS = new Set(['javascript', 'csharp']);

/** O começo ou o passo do for que rodam antes da condição; 'unknown' quando não dá para saber em que pedaço o programa está. */
function headerRun(line: string, from: number, column: number | undefined, snap: Snapshot, opts: StepOptions, adapter: string): HeaderRun | 'unknown' | undefined {
  const syntax = conditionSyntax(adapter);
  const header = forHeader(line, from, syntax);
  if (!header) return undefined;
  const byColumn = phaseByColumn(header, column);
  if (byColumn === 'test') return undefined;
  const phase = byColumn ?? phaseByPath(header, snap, opts, adapter);
  if (!phase) return 'unknown';
  const code = pendingCode(header, phase, byColumn && column);
  const vars = assignments(code, syntax);
  if (!vars) return 'unknown';
  // O Delve não acha o i parado na linha do for: a conta leva o valor que ele tinha no corpo.
  const known = new Map(snap.pointers.map((p) => [p.name, String(p.value)]));
  const own = adapter === 'go' && phase === 'step' ? new Map(vars.flatMap((v) => (known.has(v.name) ? [[v.name, known.get(v.name) as string] as const] : []))) : undefined;
  return {
    phase,
    code,
    vars: own ? vars.map((v) => ({ name: v.name, expr: replaceNames(v.expr, own) })) : vars,
    ...(byColumn ? { again: true as const } : {}),
  };
}

/** Sem a coluna: o Java esconde a variável do for até ela nascer; nos outros, vale de onde o programa veio. */
function phaseByPath(header: ForHeader, snap: Snapshot, opts: StepOptions, adapter: string): 'start' | 'step' | undefined {
  const created = adapter === 'java' ? declaredInHeader(header.start) : undefined;
  if (created && !variableNames(snap).includes(created)) return 'start';
  // Com paradas perdidas, a anterior não é a que veio logo antes desta.
  const arrival = opts.missed ? undefined : loopArrival(opts.previous, snap, snap.block, opts.reason);
  if (arrival) return arrival === 'start' ? 'start' : 'step';
  // Já existe, e o programa não estava nesta linha esperando uma função voltar: é uma volta.
  return created && (opts.missed || !waitedHere(opts.previous, snap)) ? 'step' : undefined;
}

/** O laço está começando agora? No js-debug, o teste vem numa parada depois da do começo. */
function startsLoop(snap: Snapshot, opts: StepOptions, run: HeaderRun | undefined): boolean {
  const c = snap.condition;
  if (!c || (c.keyword !== 'while' && c.keyword !== 'for') || snap.block?.tail) return false;
  if (run) return run.phase === 'start';
  const before = opts.previous;
  if (opts.missed || !before) return false;
  if (before.line === snap.line && before.block?.at === snap.block?.at && before.condition?.ahead) return before.condition.ahead.phase === 'start' && callChanges(before, snap).length === 0;
  return c.keyword === 'while' && loopArrival(before, snap, snap.block, opts.reason) === 'start';
}

function conditionSyntax(adapter: string): Syntax {
  return adapter === 'python' || adapter === 'go' ? adapter : 'c';
}

/**
 * Em Go, cada volta do for tem a própria cópia de j, e parado na linha do for o
 * debugger não mostra nenhuma. Para o aluno é a mesma variável: ela continua lá.
 */
const LOOP_VARIABLE = new RegExp(`^for\\s+(${IDENT})\\s*:=`, 'u');

function keepLoopVariable(snap: Snapshot, previous: Snapshot | undefined): void {
  const name = LOOP_VARIABLE.exec(snap.code ?? '')?.[1];
  const kept = name && previous?.pointers.find((p) => p.name === name);
  if (kept && !snap.pointers.some((p) => p.name === name)) snap.pointers.push(kept);
}

/** Texto separado em linhas, como o painel usa. */
export function toSource(text: string): Source {
  return { text, lines: text.split(/\r?\n/) };
}

async function firstThread(session: Session): Promise<number | undefined> {
  const { threads } = (await session.customRequest('threads')) as { threads: { id: number }[] };
  return threads[0]?.id;
}

/**
 * Tipo e mensagem do erro que parou o programa. Todos os debuggers testados
 * respondem exceptionInfo; se algum não responder, fica só o aviso genérico.
 */
async function readException(session: Session, threadId: number): Promise<Snapshot['exception']> {
  try {
    return readExceptionInfo((await session.customRequest('exceptionInfo', { threadId })) as ExceptionInfoBody);
  } catch {
    return { type: '', message: '' };
  }
}
