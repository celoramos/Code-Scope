import { collectSnapshot, type Collected, type FramePlace, type Limits, type Session } from '../debug/dapCollector';
import { applyCollectionRoles, applyEmptyMaps, pickAdapter } from '../debug/adapters';
import { declaredClasses, declaredEnums, type LanguageAdapter } from '../debug/adapters/adapter';
import { evaluateCondition, type HeaderRun } from '../debug/conditionEval';
import { readErrorText, readExceptionInfo, type ExceptionInfoBody } from '../debug/exceptionFilters';
import { parseAnnotations } from '../model/annotations';
import { blockOf, breaksOut, headerAt, inCatch, inSameLoop } from '../model/block';
import { ownCall } from '../model/callee';
import { braceAt, commandAt } from '../model/command';
import { callChanges } from '../model/calls';
import { parseClasses } from '../model/classes';
import { catchAround, notYetRun } from '../model/csharpDeclarations';
import { walkedBy } from '../model/graph';
import { indexNames } from '../model/indexNames';
import { isLoop, parseCondition, type Syntax } from '../model/condition';
import { dropDefinitions, dropVariables, libraryModules, loopVariables, notYetAssigned, notYetDeclared, variableNames, type Before } from '../model/declared';
import { enclosingFunction } from '../model/enclosing';
import { assignments, declaredInHeader, forHeader, loopArrival, pendingCode, phaseByColumn, replaceNames, waitedHere, type ForHeader } from '../model/forHeader';
import { braceFunctions, filePauses, functionAt, unnamedAt } from '../model/functionAt';
import { keepLoopNames, loopNames, notYetBound } from '../model/loopNames';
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
  /** O número da thread que parou (Threads). */
  thread?: number;
  /** Os passos de antes dela, do mais antigo ao mais recente. */
  past?: readonly Snapshot[];
  /** O mais recente deles, para quem só tem ele. */
  previous?: Snapshot;
  reason?: string;
  /** O erro que parou o programa, como o debugger ou o próprio programa o escreveu. */
  errorText?: string;
  /** Foi um passo pedido (F10 ou F11) que chegou aqui, e não o Continuar nem o sair da função (Shift+F11). */
  stepped?: boolean;
  /** Houve paradas que o painel não leu entre previous e esta. */
  missed?: boolean;
  /**
   * Quantas vezes o debugger já jogou fora as referências que tinha dado. Se o número mudar no meio da
   * leitura, ela é refeita. Sem isto, as referências valem enquanto o programa estiver parado.
   */
  renewed?: () => number;
  /** Outra parada já chegou: esta leitura vai ser descartada, e não pede mais nada ao debugger. */
  dropped?: () => boolean;
}

export interface Step {
  snapshot: Snapshot;
  collected: Collected;
}

const MAX_REREADS = 3;

/** No Lua, a função local passa a existir na linha do end dela, e não na do nome. */
const LOCAL_FUNCTION = new RegExp(`^\\s*local\\s+(?:function\\s+(${IDENT})|(${IDENT})\\s*=\\s*function\\b)`, 'u');

export async function collectStep(session: Session, threadId: number | undefined, options: StepOptions): Promise<Step | undefined> {
  const opts = { previous: options.past?.at(-1), ...options };
  for (let left = MAX_REREADS; ; left--) {
    // As referências que a leitura usa começam no primeiro pedido de escopos: antes dele não há o que perder.
    let before: number | undefined;
    const watched: Session = {
      customRequest(command, args) {
        if (opts.dropped?.()) return Promise.reject(new Error('outra parada chegou'));
        if (command === 'scopes') before ??= opts.renewed?.();
        return session.customRequest(command, args);
      },
    };
    // A referência velha pode dar erro ou ser já a de outra variável: nos dois casos a leitura não vale.
    const stale = () => left > 0 && before !== undefined && opts.renewed?.() !== before;
    try {
      const step = await readStep(watched, threadId, opts);
      if (!stale()) return step;
    } catch (err) {
      if (!stale()) throw err;
    }
  }
}

async function readStep(session: Session, threadId: number | undefined, opts: StepOptions): Promise<Step | undefined> {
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
    lines: async (file) => (await sourceOf(file))?.lines,
    previous: opts.previous,
    past: opts.past,
    walked: opts.reason === 'step' && opts.stepped !== false,
    // Dentro de uma função: os nomes que ela usa, para trazer as globais, os static e o closure.
    outer: async (file, line, adapter) => {
      const s = await sourceOf(file);
      if (!s) return undefined;
      const python = adapter.id === 'python';
      const text = adapter.braced?.(s.text) ?? s.text;
      const fn = enclosingFunction(text, line, python);
      if (!fn && adapter.looseGlobals) {
        const declared = adapter.outerNames?.(s.text) ?? [];
        // A que só aparece mais abaixo ainda não existe: perguntar por ela dá erro ou um vazio que não é dela.
        const unborn = notYetAssigned(text, line, [...declared]);
        return { used: usedNames(text, python), declared: declared.filter((n) => !unborn.has(n)), max: MAX_LOOSE };
      }
      return fn ? { used: usedNames(fn, python), declared: adapter.outerNames?.(s.text) ?? [] } : undefined;
    },
    functionAt: async (file, line, name, adapter) => {
      const s = await sourceOf(file);
      return s ? functionAt(adapter.braced?.(s.text) ?? s.text, line, name, adapter.id === 'python') : undefined;
    },
    unnamedAt: async (f, own, adapter) => {
      const s = await sourceOf(f.source?.path ?? '');
      return s ? unnamedAt(adapter.braced?.(s.text) ?? s.text, f, own, adapter.id) : undefined;
    },
    filePauses: async (file, line) => {
      const s = await sourceOf(file);
      return s && filePauses(s.text, line);
    },
    pointerLengths: async (file, line) => {
      const s = await sourceOf(file);
      return s ? pointerLengths(s.text, line) : undefined;
    },
    // Em C, a variável declarada mais abaixo guarda lixo, e em C#, 0, null ou o valor da volta anterior: só entra
    // quando a declaração rodar.
    notYetDeclared: async (at, vars, adapter) => {
      const unborn = adapter.unborn ?? adapter.unavailable;
      if (!LISTS_EARLY.has(adapter.id) && unborn === undefined) return undefined;
      const s = await sourceOf(at.file);
      if (!s) return undefined;
      if (adapter.id === 'csharp') return notYetRun(s.text, at.line, at.column, vars, { ...sameCallBefore(opts.previous, at), stepped: opts.stepped === true && !opts.missed });
      if (unborn !== undefined) return notYetAssigned(adapter.braced?.(s.text) ?? s.text, at.line, vars.filter((v) => v.value === unborn).map((v) => v.name));
      return notYetDeclared(s.text, at.line, vars.map((v) => v.name), sameCallBefore(opts.previous, at));
    },
    inCatch: async ({ file, line, column }, name, adapter) => {
      const s = await sourceOf(file);
      if (s && adapter.id === 'csharp') return catchAround(s.text, line, column)?.name === name;
      return s ? inCatch(adapter.braced ? adapter.braced(s.text).split('\n') : s.lines, line, adapter.id === 'python', name) : undefined;
    },
    catchAt: async ({ file, line, column }) => {
      const s = await sourceOf(file);
      return s && catchAround(s.text, line, column);
    },
  });
  if (!collected) return undefined;
  const snap = collected.snapshot;
  const source = await sourceOf(snap.file);
  // Onde ficam os blocos e as funções: o próprio texto ou, no Ruby e no Lua, o equivalente com chaves.
  const shaped = source && collected.adapter.braced ? toSource(collected.adapter.braced(source.text)) : source;
  const column = collected.raw.frame.column;
  const line = shaped?.lines[snap.line - 1];
  const brace = collected.adapter.id === 'csharp' && line && column ? braceAt(line, column) : undefined;
  snap.code = brace && !brace.opens ? brace.code : source?.lines[snap.line - 1]?.trim();
  if (source) applyEmptyMaps(snap, source.text, collected.adapter);
  if (source) applyCollectionRoles(snap, source.text, collected.adapter);
  if (source) applyTextRoles(snap, source.text);
  if (source && shaped) snap.indexNames = [...indexNames(collected.adapter.braced ? withoutHashes(shaped.text) : source.text)].filter((n) => snap.pointers.some((p) => p.name === n));
  if (collected.adapter.id === 'rust') dropVariables(snap, new Set([...notYetBound(snap.code), ...loopNames(snap.code, 'rust')]));
  if (collected.adapter.id === 'ruby') blockReturn(snap);
  if (source && collected.adapter.id === 'javascript') {
    dropVariables(snap, libraryModules(source.text, snap.maps));
    if (collected.raw.frame.column) dropVariables(snap, notYetCreated(source.text, snap.line, collected.raw.frame.column));
  }
  if (source) dropDefinitions(snap, source.text, collected.adapter.id === 'python');
  // Dicionário de listas pode ser um grafo: na função parada, quem percorre as vizinhas é o nó atual da busca.
  const lists = source ? (snap.maps ?? []).filter((m) => m.entries.some((e) => e.items)) : [];
  if (source && shaped && lists.length > 0) {
    const scope = enclosingFunction(shaped.text, snap.line, collected.adapter.id === 'python') ?? source.text;
    for (const map of lists) map.walked = walkedBy(scope, map.name);
  }
  // Classes do arquivo: herança (polimorfismo) e se escrevem equals (identidade e igualdade).
  const classes = shaped ? parseClasses(shaped.text) : {};
  if (Object.keys(classes).length > 0) snap.classes = classes;
  if (opts.thread !== undefined) snap.thread = opts.thread;
  // Exercício e notas do professor vêm de comentários no próprio arquivo.
  if (source) {
    const { notes, exercise } = parseAnnotations(source.text);
    const here = notes.get(snap.line);
    if (here?.length) snap.notes = here;
    if (exercise) snap.exercise = exercise;
  }
  if (opts.reason === 'exception') snap.exception = await readException(session, thread, opts.errorText);
  const enters = shaped && !snap.exception && !brace ? ownCall(shaped.lines[snap.line - 1]?.trim(), shaped.text, collected.adapter.id === 'python') : undefined;
  if (enters) snap.enters = enters;
  const syntax = conditionSyntax(collected.adapter.id);
  // Na chave que fecha um bloco, o que vem depois dela na linha ainda não rodou, e pode nem rodar.
  const headers = brace?.code === '}' ? undefined : shaped?.lines;
  const place = headers && headerAt(headers, snap.line, syntax, column);
  const block = headers && blockOf(headers, snap.line, syntax, column);
  if (block) snap.block = block;
  const reason = opts.stepped && opts.previous && walkedTo(opts.previous, snap, shaped?.lines ?? [], syntax) ? 'step' : opts.reason;
  if (reason === 'breakpoint' && opts.previous) snap.jumped = true;
  if (opts.reason === 'step' && opts.stepped === false) snap.steppedOut = true;
  if (!opts.missed) keepLoopNames(snap, opts.previous, loopNames(snap.code, collected.adapter.id), block);
  // O gdb para no for antes de o "int i = 0" rodar: ali o i também é lixo.
  if (source && collected.adapter.id === 'c' && (!opts.previous || (!opts.missed && loopArrival(opts.previous, snap, block, reason) === 'start'))) dropVariables(snap, loopVariables(source.text, snap.line));
  // O js-debug e o vsdbg param em cada comando da linha.
  const here = brace ?? (line && column && STOPS_AT_COMMANDS.has(collected.adapter.id) ? commandAt(line, column) : undefined);
  if (here) snap.here = { from: here.from, code: here.code };
  const breaks = shaped && syntax !== 'python' ? breaksOut(shaped.lines, snap.line, column) : undefined;
  if (breaks) snap.breaks = breaks;
  if (shaped && syntax !== 'python' && line?.trim().startsWith('}')) {
    const closed = braceFunctions(shaped.text).find((f) => f.end === snap.line && f.start < snap.line);
    const made = collected.adapter.id === 'lua' && closed ? LOCAL_FUNCTION.exec(closed.header) : undefined;
    const name = made?.[1] ?? made?.[2];
    if (name && snap.calls?.at(-1)?.name !== name) snap.makes = name;
    else if (closed) snap.ends = true;
  }
  // O debugpy também conta o que a biblioteca chamou por dentro (o decorating_function do lru_cache): só
  // interessa a função que o código do aluno escreve, na linha que rodou ou num def.
  const gave = snap.returned?.function;
  if (gave && source && !usesName(opts.previous?.code ?? '', gave) && !new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${gave}${NAME_END}`, 'mu').test(source.text)) delete snap.returned;
  // A linha parada testa uma condição? Cada parte vira verdadeiro ou falso antes de rodar. Parado no corpo,
  // na mesma linha, a condição já foi testada: perguntar de novo diria "vai entrar no if" a quem já entrou.
  // Com for (...) for (...) na mesma linha, vale o laço em que o programa está.
  const parsed = snap.exception || snap.returned?.pending || place?.where !== 'header' ? undefined : parseCondition(line?.slice(place.from), syntax);
  if (parsed) {
    const run = parsed.keyword === 'for' && line !== undefined && place ? headerRun(line, place.from, column, snap, { ...opts, reason }, collected.adapter.id) : undefined;
    // O passo muda o programa (c = le()): o que a condição vai dar, só rodando.
    if (run === 'unknown') return { snapshot: snap, collected };
    const { truth, truthy, readsOnly, computes, constants, expression } = collected.adapter;
    snap.condition = await evaluateCondition(session, collected.raw.frame.id, parsed, snap, run, { truth, truthy, readsOnly, computes, expression, constants: source && constants?.(source.text) });
    if (startsLoop(snap, { ...opts, reason }, run)) snap.condition.first = true;
  }
  return { snapshot: snap, collected };
}

/**
 * Um passo que cai numa linha com breakpoint chega com o motivo "breakpoint", mas não pulou nada: desceu na
 * função ou voltou para o começo do laço. Subir fora de um laço pode ser outra chamada do mesmo callback.
 */
function walkedTo(prev: Snapshot, next: Snapshot, lines: readonly string[], syntax: Syntax): boolean {
  if (prev.file !== next.file || callChanges(prev, next).length > 0) return false;
  const inside = (line: number, block: Snapshot['block']) => block !== undefined && line >= block.from && line <= block.to;
  // A linha do do...while testa e volta para o corpo, que está em cima dela.
  return next.line > prev.line || inside(prev.line, next.block) || (prev.block?.tail === true && inside(next.line, prev.block)) || inSameLoop(lines, prev.line, next.line, syntax);
}

/** O # do Lua (#v, o tamanho) e o do Ruby ("#{x}") não começam comentário: os comentários o texto com chaves já trocou por //. */
const withoutHashes = (code: string) => code.replace(/#\{/g, '{').replace(/#([\p{L}_][\p{L}\p{N}_]*)/gu, 'len($1)');

/** Globais lidas no topo de um programa em que elas são as variáveis dele. */
const MAX_LOOSE = 60;

/** A mesma chamada, no mesmo lugar da pilha, no passo anterior. */
function sameCallBefore(previous: Snapshot | undefined, at: FramePlace): Before {
  const k = at.height - (previous?.callsBelow?.total ?? 0);
  const call = previous?.calls?.[k];
  if (!previous || !call || call.name !== at.name) return {};
  const top = k === (previous.calls?.length ?? 0) - 1;
  return { line: call.line, names: top ? variableNames(previous) : call.vars.map((v) => v.name), ...(top ? { code: previous.here?.code } : {}) };
}

/** Listam a variável antes de a linha dela rodar, sem dizer que ela ainda não tem valor. */
const LISTS_EARLY = new Set<LanguageAdapter['id']>(['c', 'csharp']);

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
  if (!c || !isLoop(c.keyword) || snap.block?.tail) return false;
  if (run) return run.phase === 'start';
  const before = opts.previous;
  if (opts.missed || !before) return false;
  if (before.line === snap.line && before.block?.at === snap.block?.at && before.condition?.ahead) return before.condition.ahead.phase === 'start' && callChanges(before, snap).length === 0;
  return c.keyword !== 'for' && loopArrival(before, snap, snap.block, opts.reason) === 'start';
}

function conditionSyntax(adapter: string): Syntax {
  // O if e o while do Rust também não têm parênteses.
  return adapter === 'rust' ? 'go' : adapter === 'python' || adapter === 'go' ? adapter : 'c';
}

/**
 * Todo bloco e todo initialize do Ruby devolvem o valor da última linha, e quase nunca alguém o usa:
 * o painel só marca que o bloco acabou, para a volta seguinte ser outra chamada.
 */
function blockReturn(snap: Snapshot): void {
  const top = snap.calls?.at(-1);
  if (!snap.returned || (top?.kind !== 'anonymous' && top?.name !== 'initialize')) return;
  delete snap.returned;
  snap.ends = true;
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
 * Tipo e mensagem do erro que parou o programa. Quem não responde ao exceptionInfo conta o erro por escrito; sem
 * nenhum dos dois, fica só o aviso genérico.
 */
async function readException(session: Session, threadId: number, text = ''): Promise<Snapshot['exception']> {
  const written = readErrorText(text);
  if (written) return written;
  try {
    return readExceptionInfo((await session.customRequest('exceptionInfo', { threadId })) as ExceptionInfoBody);
  } catch {
    return { type: '', message: '' };
  }
}
