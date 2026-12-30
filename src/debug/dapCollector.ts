import type { DapScope, DapStackFrame, DapVariable } from './dap';
import { addressBook } from './addressBook';
import type { ArrayVar, CallFrame, CellField, CallKind, CallsBelow, HeapObject, MapVar, ObjectField, Pointer, Scalar, Snapshot } from '../model/snapshot';
import { alignHeap } from '../model/heapIdentity';
import { boxedField, isRangeGroup, type IndirectSequence, type LanguageAdapter, type VariableShape } from './adapters/adapter';
import { fieldsOf, HeapCollector, linkSameArrays } from './heapCollector';
import { nodeValue } from '../model/heap';
import { constructorCall } from '../model/enclosing';
import { isParameter, mayChange, parameterOrder, pauseIn, type FunctionPlace, type Pauses } from '../model/functionAt';
import { heldBefore, pausedBefore, stackSize } from '../model/calls';
import { mapText, nullWord } from '../model/held';
import { className } from '../model/cTypes';
import { parsePath, textOf } from '../model/cPath';
import { lastStop } from '../model/callerLine';
import { freedAddresses, goneFields, staleHolders } from '../model/freed';
import { usesName } from '../model/names';
import { isThrough, usesThrough } from '../model/through';
import { arraySizes, blocksAfter, blocksToKeep, insideOf, plainSum, type KnownBlocks, type LengthOf, type PointerCode } from './arraySizes';
import { evaluate, hexAddress, placeFinder, type Place, type PlaceFinder } from './places';
import { pointerRows, type PointerRow } from './pointerRows';
import { MAX_CELL_FIELDS, StructMemory, UNREAD_CELL, type StructCell } from './structCells';

type Sequence = Extract<VariableShape, { kind: 'sequence' }>;

export interface Limits {
  /** Máximo de posições lidas por array. */
  maxElements: number;
  /** Máximo de arrays por snapshot. */
  maxArrays: number;
}

export const DEFAULT_LIMITS: Limits = { maxElements: 50, maxArrays: 20 };

export interface Collected {
  snapshot: Snapshot;
  /** Adaptador de linguagem usado nesta parada. */
  adapter: LanguageAdapter;
  /** O debugger mostra um erro no ar (o $exception do C#): num catch, num finally ou num when. */
  thrown?: true;
  /** O que o adaptador devolveu, para investigar formatos no log. */
  raw: {
    frame: DapStackFrame;
    scopes: DapScope[];
    locals: DapVariable[];
    /** Primeiros filhos de cada array, como vieram. */
    elements: Record<string, DapVariable[]>;
  };
}

/** O que o coletor usa de uma sessão de debug: as requisições do DAP. A do VS Code serve como está. */
export interface Session {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  customRequest(command: string, args?: any): PromiseLike<any>;
}

export interface CollectOptions {
  /** Classes declaradas no arquivo parado: só objetos delas são desenhados. */
  userTypes?: (file: string) => Promise<ReadonlySet<string> | undefined>;
  /** Enums declarados no arquivo parado: aparecem como a constante (Cor.AZUL). */
  /** As classes de que outra do programa herda. */
  parentTypes?: (file: string, adapter: LanguageAdapter) => Promise<ReadonlySet<string> | undefined>;
  enumTypes?: (file: string) => Promise<ReadonlySet<string> | undefined>;
  /** O tipo de verdade de cada nome que o programa deu a um: no C, o gdb escreve "Lista", e Lista é um No *. */
  typeOf?: (file: string, adapter: LanguageAdapter) => Promise<((type: string) => string) | undefined>;
  /** Texto do arquivo parado, para os leitores que precisam olhar o código (translated.ts). */
  lines?: (file: string) => Promise<readonly string[] | undefined>;
  /** Passo anterior: objetos sem identidade no debugger herdam o id pelos caminhos. */
  previous?: Snapshot;
  /** Todos os passos de antes, para reconhecer a função que o painel já viu pausar. */
  past?: readonly Snapshot[];
  /** Quem chegou até aqui foi um passo: numa função que começa agora, ele para na primeira linha dela. */
  walked?: boolean;
  /** Um F10 ou F11 levou do passo anterior a este, sem parada perdida no meio. */
  stepped?: boolean;
  /** Os structs do C que a sessão já leu nos passos de antes. */
  structs?: StructMemory;
  /**
   * Nomes que a função parada usa e nomes declarados fora das funções, para trazer as variáveis
   * de fora que ela usa (a lista global, o static int[] memo). undefined no topo do programa,
   * onde as locais já são as globais.
   */
  outer?: (frame: DapStackFrame, file: string, adapter: LanguageAdapter) => Promise<Outer | undefined>;
  /** Em que função do código está um quadro da pilha, pelo nome e pela linha. */
  functionAt?: (file: string, line: number, name: string, adapter: LanguageAdapter) => Promise<FunctionPlace | undefined>;
  /** O mesmo para a função sem nome, pelas variáveis que são dela. */
  unnamedAt?: (f: DapStackFrame, own: ReadonlySet<string>, adapter: LanguageAdapter) => Promise<FunctionPlace | undefined>;
  /** Onde o código de fora das funções pausa, visto da linha: o await no topo do arquivo. */
  filePauses?: (file: string, line: number) => Promise<Pauses | undefined>;
  /** O que o código diz do tamanho dos arrays a que os ponteiros do C levam: int v[], int n. */
  pointerCode?: (file: string, line: number) => Promise<PointerCode | undefined>;
  /** O texto dos arquivos em que podem morar as funções que este chama. */
  programText?: (file: string) => Promise<string>;
  /** Nomes que o debugger já mostra e que ainda não têm valor: o C lista a variável antes de a linha dela rodar. */
  notYetDeclared?: (at: FramePlace, vars: DapVariable[], adapter: LanguageAdapter) => Promise<ReadonlySet<string> | undefined>;
  /** O nome foi criado pelo catch em que a parada está? undefined sem o texto do arquivo. */
  inCatch?: (at: CatchPlace, name: string, adapter: LanguageAdapter) => Promise<boolean | undefined>;
  /** O catch em que a parada está, com o nome que guarda o erro, se ele dá um: para o debugger que lista o erro à parte. */
  catchAt?: (at: CatchPlace, adapter: LanguageAdapter) => Promise<{ name?: string } | undefined>;
}

type CatchPlace = Pick<FramePlace, 'file' | 'line' | 'column'>;

/** Um quadro da pilha, com a posição dele a partir de baixo. */
export interface FramePlace {
  file: string;
  line: number;
  column?: number;
  name: string;
  height: number;
  /** Ela espera outra terminar: a linha em que está ainda não acabou. */
  waiting: boolean;
}

export interface Outer {
  used: ReadonlySet<string>;
  declared: readonly string[];
  /** Quantas ler. No topo de um programa em Lua, as globais são as variáveis do próprio programa. */
  max?: number;
}

/** Variáveis de fora da função lidas por passo: uma função que usa vinte globais não pode travar o F10. */
const MAX_OUTER = 12;

export async function collectSnapshot(
  session: Session,
  threadId: number,
  pick: LanguageAdapter | ((file: string) => LanguageAdapter),
  limits: Limits = DEFAULT_LIMITS,
  opts: CollectOptions = {},
): Promise<Collected | undefined> {
  const stack = (await session.customRequest('stackTrace', {
    threadId,
    startFrame: 0,
    levels: MAX_CALLS + 1,
  })) as { stackFrames: DapStackFrame[]; totalFrames?: number };
  let { stackFrames } = stack;
  if (stackFrames.length > MAX_CALLS && (stack.totalFrames ?? Infinity) > stackFrames.length) stackFrames = [...stackFrames, ...(await restOfStack(session, threadId, stackFrames))];
  // Quadro sem arquivo nenhum é código nativo ou da JVM: o aluno não tem o que ver nele. O passo é o
  // do primeiro quadro com arquivo (o erro lançado no System.arraycopy aparece na linha do aluno).
  // Sem nenhum, não há passo: um F11 depois do fim do main cai no encerramento da JVM, e o painel
  // desenhava Thread, ClassLoader e companhia.
  // O CodeLLDB dá um nome ("@core::ops...") ao que só existe em assembly.
  const top = stackFrames.findIndex((f) => !!(f.source?.path || (f.source?.name && !f.source.name.startsWith('@') && f.presentationHint !== 'subtle')));
  if (top < 0) return undefined;
  if (top > 0) stackFrames = stackFrames.slice(top);
  const fileOf = (f: DapStackFrame) => f.source?.path ?? f.source?.name ?? '';
  const adapter = typeof pick === 'function' ? pick(fileOf(stackFrames[0])) : pick;
  if (adapter.frames) stackFrames = adapter.frames(stackFrames);
  // Só sobrou código da biblioteca: o main do aluno já voltou, ou o Node parou num erro de sintaxe do arquivo.
  // Vale olhar só daqui para baixo: no Node 22 do macOS, o quadro de cima vem sem arquivo.
  if (stackFrames.every(isLibrary)) return undefined;
  const frame = stackFrames[0];
  const file = fileOf(frame);
  const lines = (await opts.lines?.(file).catch(() => undefined)) ?? [];
  const typeOf = await opts.typeOf?.(file, adapter).catch(() => undefined);
  if (typeOf) session = typed(session, typeOf);
  // Daqui em diante toda resposta de "variables" já vem arrumada pelo adaptador.
  session = adapter.translate?.(session, lines) ?? normalizing(session, adapter);

  const { frames: user } = programFrames(stackFrames);
  /** As locais de um quadro que já têm valor. */
  const born = async (f: DapStackFrame, vars: DapVariable[]) => {
    const at = { file: f.source?.path ?? file, line: f.line, column: f.column, name: functionName(f.name).name, height: user.length - 1 - user.indexOf(f), waiting: f !== frame };
    const unborn = await opts.notYetDeclared?.(at, vars, adapter).catch(() => undefined);
    return unborn?.size ? vars.filter((v) => !unborn.has(v.name)) : vars;
  };
  /** Cada quadro é lido uma vez: quem procura o lugar de um ponteiro e quem desenha a pilha olham os mesmos. */
  const reads = new Map<number, ReturnType<typeof readLocals>>();
  const localsOf = (f: DapStackFrame) => {
    const read = reads.get(f.id) ?? readLocals(session, adapter, f);
    reads.set(f.id, read);
    return read;
  };
  const { scopes, locals: allLocals, hidden, missing, thrown } = await localsOf(frame);
  const frameLocals = await born(frame, allLocals);
  const locals: DapVariable[] = [];
  let returned: Snapshot['returned'];
  for (const v of frameLocals) {
    const r = adapter.returnValue?.(v);
    if (!r) {
      locals.push(v);
      continue;
    }
    // Coleção ou objeto devolvido com o texto interno do debugger ("MergeSortRecursive$2@3085 size=5" no
    // Java, "<__main__.No object at 0x...>" no Python): vale o texto curto das chamadas de baixo. O que já
    // vem como o aluno escreve ([1, 2], (1, 2), {'a': 1}, 15, "oi") fica como veio.
    const text = LITERAL.test(r.value) ? undefined : await returnedText(session, adapter, v, frame.id).catch(() => undefined);
    returned = text === undefined ? r : { ...r, value: clip(text) };
  }
  // A lista global que a função muda, o static memo, a variável do closure: entram como as locais.
  const taken = new Set([...allLocals, ...hidden].map((v) => v.name));
  const outer = await opts.outer?.(frame, file, adapter).catch(() => undefined);
  const outerVars = await readOuter(session, adapter, scopes, frame.id, taken, outer);
  locals.push(...outerVars);

  const memory = opts.structs ?? new StructMemory();
  /** Quantas posições de arrays guardados em campos ainda cabem neste passo. Depois disso, só as que o desenho mostra. */
  let room = MAX_FIELD_CELLS;
  // Objetos dos arrays e das variáveis passam pelo mesmo leitor: o mesmo objeto tem o mesmo id nos dois.
  const userTypes = await opts.userTypes?.(file);
  const heapReader = new HeapCollector(session, adapter, {
    frameId: frame.id,
    userTypes,
    enums: await opts.enumTypes?.(file),
    parents: adapter.realClass && (await opts.parentTypes?.(file, adapter)),
    // A pilha dentro de uma classe Stack, a agenda num dict: o que há dentro, como numa variável.
    contents: async (v, shape, home) => {
      const whole = home !== undefined && room > 0;
      if (shape.kind === 'map') {
        const { entries, size } = await readMap(session, adapter, v, whole ? limits.maxElements : MAX_RETURNED_ENTRIES);
        const map = { entries, length: size ?? Math.max(shape.length ?? 0, entries.length) };
        room -= 2 * entries.length;
        return { value: mapText({ name: v.name, ...map }, MAX_RETURNED_ENTRIES), ...(whole ? { entries: map } : {}) };
      }
      const own = home && adapter.storage?.(v);
      const type = home && (adapter.itemsAway?.(v)?.type ?? (own?.sizes.length === 1 ? own.type : undefined));
      if (home && type !== undefined && isStruct(type)) {
        const { array } = await readSequence(session, adapter, v, v.name, shape, limits.maxElements, 0, cellsAt(await home()), frame.id);
        if (array.fields) return { value: shortItems(array, MAX_NESTED_ITEMS), items: itemsOf(array) };
      }
      const short = [MAX_CALL_ITEMS, MAX_NESTED_ITEMS];
      const array = await innerItems(session, adapter, v, v.name, shape, frame.id, {
        max: (level) => (level >= short.length ? 0 : home && room > 0 ? Math.max(limits.maxElements, short[level]) : short[level]),
        read: (cells) => (room -= home ? cells : 0),
        enumText: (c) => heapReader.enumText(c),
      });
      const value = shape.grid ? '[…]' : shortItems(array, MAX_CALL_ITEMS);
      if (shape.role) {
        array.kind = shape.role.role;
        if (shape.role.topFirst) array.values.reverse();
      }
      return { value, ...(whole ? { items: itemsOf(array) } : {}) };
    },
    pointed: async (v) => {
      const place = await addressed?.placeOf(v);
      if (place) return { value: place.label };
      const address = addressIn(v);
      const path = parsePath(v.evaluateName ?? '');
      const length = address && room > 0 ? await lengthOf?.({ ...v, name: path ? textOf(path) : '' }) : undefined;
      const pointer = length === undefined ? undefined : adapter.pointerSequence?.(v, String(length));
      if (!pointer) return undefined;
      const { array } = await readSequence(session, adapter, v, v.name, { kind: 'sequence', collection: 'array' }, limits.maxElements, 1, { ...cellsAt(address), objectId: async () => undefined }, frame.id, pointer);
      room -= array.rows ? array.rows.reduce((n, r) => n + r.values.length, 0) : array.values.length;
      return array.length > 0 ? { value: array.rows ? '[…]' : shortItems(array, array.fields ? MAX_NESTED_ITEMS : MAX_CALL_ITEMS), items: itemsOf(array), at: address } : undefined;
    },
    current: async (v) => (addressed ? addressed.current(v) : v),
    indirectText: (v) => indirectText(session, adapter, v, frame.id),
    addressOf: async (v) => finder?.addressOf(v),
    fieldAddress: async (type, address, field) => finder?.fieldAddress(type, address, field),
    isFreed: (address, holder) => freed.has(address) || (holder !== undefined && stale[holder] === address),
    cells: {
      memory,
      sizeOf: async (item) => finder?.sizeOf(item),
      startOf: async (array, items, size, home) => finder?.startOf(array, items, size, home),
      bytes: (address, count) => readMemory(session, address, count),
    },
    nullWord: nullWord(file),
  });
  /** Quem lê o que há em cada posição. home: o endereço do array, quando já se sabe. */
  const cellsAt = (home?: string): ElementReader => ({
    objectId: (c) => heapReader.objectId(c),
    enumText: (c) => heapReader.enumText(c),
    freedAt: (c) => heapReader.freedAt(c),
    structs: (array, items) => heapReader.structs(array, items, home),
    rows: async (cells) => {
      // Na função que recebeu a matriz, quem sabe o tamanho das linhas é quem pediu a memória delas.
      if (!before) for (const f of near.slice(1)) for (const v of await filledOf(f)) await lengthOf?.(v, f);
      return pointerRows(cells, {
        adapter,
        sizeAt: (address) => (freed.has(address) ? undefined : blocks.sizes.get(address)),
        max: limits.maxElements,
        bytes: (address, count) => readMemory(session, address, count),
        memory,
        read: async (row, length) => (await readSequence(session, adapter, row, row.name, { kind: 'sequence', collection: 'array' }, limits.maxElements, 0, undefined, frame.id, adapter.pointerSequence?.(row, String(length)))).array.values,
      });
    },
  });
  const arrays: ArrayVar[] = [];
  const arrayVars: { array: ArrayVar; v: DapVariable }[] = [];
  const pointers: Pointer[] = [];
  const scalars: Scalar[] = [];
  const maps: MapVar[] = [];
  /** O que existe no programa e o painel não sabe desenhar. */
  const unread: NonNullable<Snapshot['unread']> = [];
  const elements: Record<string, DapVariable[]> = {};
  let caught: Snapshot['caught'];
  const place: CatchPlace = { file, line: frame.line, column: frame.column };
  const isStruct = (type: string) => {
    const name = className(type);
    return name !== undefined && (!userTypes || userTypes.has(name));
  };
  const filled = new Map<number, Promise<DapVariable[]>>();
  const filledOf = (f: DapStackFrame) => {
    const vars = filled.get(f.id) ?? localsOf(f).then((read) => born(f, read.locals)).catch(() => []);
    filled.set(f.id, vars);
    return vars;
  };
  const nameOf = (f: DapStackFrame) => functionName(f.name).name;
  // A variável pode ser do main, lá embaixo de uma recursão.
  const near = user[0] !== frame ? [frame] : user.length > MAX_CALLS ? [...user.slice(0, MAX_CALLS), user[user.length - 1]] : user;
  const finder: PlaceFinder | undefined =
    adapter.pointsTo && user[0] === frame
      ? placeFinder({
          session,
          adapter,
          frames: near,
          nameOf,
          localsOf: async (f) => (await localsOf(f).catch(() => undefined))?.locals ?? [],
          filledOf,
          open: (v) => variables(session, v.variablesReference).catch(() => []),
          isStruct,
          lengthOf: async (v, f) => lengthOf?.(v, f),
          codeOf: async (f) => (await opts.lines?.(f.source?.path ?? '').catch(() => undefined))?.[f.line - 1] ?? '',
          globals: outer?.declared ?? [],
          outer: outerVars,
          previous: opts.previous,
        })
      : undefined;
  const locate = finder?.locate;
  const addressed =
    user[0] === frame
      ? await addressBook({
          session,
          adapter,
          frames: near,
          nameOf,
          localsOf: filledOf,
          open: (v) => variables(session, v.variablesReference).catch(() => []),
          isStruct,
          globals: outer?.declared ?? [],
          stacks: opts.previous?.stacks,
        })
      : undefined;
  const addressIn = (v: DapVariable | undefined) => {
    const to = v && adapter.pointsTo?.(v);
    return to && hexAddress(to.address);
  };
  const before = adapter.pointsTo && opts.stepped ? opts.previous : undefined;
  /** Quanto dá uma conta do código (n + 1, p->cap) numa das chamadas. */
  const numberOf = async (sum: string, f: DapStackFrame) => {
    const vars = [...(await localsOf(f).catch(() => undefined))?.locals ?? [], ...(f === frame ? outerVars : [])];
    const n = plainSum(sum, vars) ?? Number((await evaluate(session, sum, f.id))?.value);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  /** Os endereços que as primeiras posições de um array de ponteiros guardam. */
  const heldIn = async (v: DapVariable | undefined, count: number, f: DapStackFrame) => {
    const items = v && adapter.pointerSequence?.(v, String(count));
    return items ? (await readIndirect(session, items, count, f.id)).children.map(addressIn) : [];
  };
  const now = {
    height: user.length,
    file,
    line: frame.line,
    lines,
    program: async () => (await opts.programText?.(file).catch(() => undefined)) ?? lines.join('\n'),
    addressOf: async (expression: string) => addressIn(allLocals.find((v) => v.name === expression) ?? (await evaluate(session, expression, frame.id))),
    addressesIn: async (place: string, count: number) => heldIn(allLocals.find((x) => x.name === place) ?? (await evaluate(session, place, frame.id)), count, frame),
    numberOf: (sum: string) => numberOf(sum, frame),
  };
  const freed = new Set(before ? await freedAddresses(before, now).catch(() => []) : []);
  const blocks: KnownBlocks = (before && (await blocksAfter(before, { ...now, freed }).catch(() => undefined))) ?? { sizes: new Map(), unknown: new Set(), given: new Map() };
  const lastHere = before && lastStop(opts.past ?? [], user.length, nameOf(frame), false);
  const stale: Record<string, string> = lastHere ? await staleHolders(lastHere, { program: now.program, freed, given: blocks.given }).catch(() => ({})) : {};
  const code = new Map<number, Promise<PointerCode | undefined>>();
  const codeOf = (f: DapStackFrame) => {
    const known = code.get(f.id) ?? (opts.pointerCode?.(f.source?.path ?? '', f.line).catch(() => undefined) ?? Promise.resolve(undefined));
    code.set(f.id, known);
    return known;
  };
  // Num F5 ninguém viu as linhas do meio: o que já foi liberado, quem diz é o código acima da parada.
  const gone = finder && !before ? ((await codeOf(frame))?.done().freed ?? []) : [];
  for (const v of gone.length > 0 ? allLocals.filter((x) => gone.includes(x.name)) : []) {
    const address = addressIn(v);
    if (address) stale[v.name] = address;
  }
  // Um ponteiro para o meio do que foi liberado também não leva a nada que valha.
  for (const address of finder && freed.size > 0 ? await insideOf(freed, blocks, [...frameLocals, ...outerVars], adapter, finder.sizeOf).catch(() => []) : []) freed.add(address);
  const lengthOf: LengthOf | undefined = adapter.pointsTo
    ? arraySizes({
        adapter,
        frames: near,
        heightOf: (f) => user.length - user.indexOf(f),
        nameOf,
        filledOf: async (f) => (f === frame ? [...frameLocals, ...outerVars] : filledOf(f)),
        codeOf,
        numberOf,
        addressesIn: heldIn,
        locate: async (v, from) => locate?.(v, from),
        isGlobal: (v) => outerVars.includes(v),
        isFreed: (address) => freed.has(address),
        past: opts.past ?? [],
        entered: opts.walked === true && opts.previous !== undefined && (stackSize(opts.previous) < user.length || (stackSize(opts.previous) === user.length && opts.previous.ends === true)),
        blocks,
      })
    : undefined;
  /** Uma variável de outra chamada, ainda sem valor, que a função parada vai preencher: int s; soma(v, 3, &s). */
  const unfilled = async (name: string, at: Place): Promise<boolean> => {
    const inside = `*${name}`;
    if (!at.frame || opts.previous?.scalars?.some((v) => v.name === inside)) return false;
    if ((await born(at.frame, (await localsOf(at.frame)).locals)).some((v) => v.name === at.root.name)) return false;
    const fn = await opts.functionAt?.(file, frame.line, functionName(frame.name).name, adapter).catch(() => undefined);
    return fn !== undefined && !lines.slice(fn.body - 1, frame.line - 1).some((code) => usesThrough(code, name));
  };
  /** O que um ponteiro mostra: o lugar para onde aponta e, com o nome *p, o que está lá. undefined para o que já se mostra de outro jeito. */
  const follow = async (v: DapVariable): Promise<{ value: string; at?: string; inside?: DapVariable } | undefined> => {
    const address = await addressed?.placeOf(v);
    if (address) {
      const [there] = await variables(session, v.variablesReference);
      // A lista da própria função já está no painel, com o nome dela: a outra seria a mesma, duas vezes.
      const twice = address.own && there && ['sequence', 'empty-list', 'map'].includes(adapter.shape(there).kind);
      return { value: address.label, at: address.at, inside: there && !twice ? { ...there, name: `*${v.name}` } : undefined };
    }
    const to = adapter.pointsTo?.(v);
    if (!to || !locate) return undefined;
    const at = await locate(v);
    // Um char * é um texto, a não ser que aponte para uma letra. Um ponteiro para outro, sem nome para dizer, é só um
    // endereço, a não ser que ele leve a um struct do programa (No **).
    if (!at && (to.text || (to.type.endsWith('*') && !isStruct(to.type.slice(0, -2))))) return undefined;
    const value = at?.label ?? hexAddress(to.address);
    const moves = at?.path.includes('->') ? { at: hexAddress(to.address) } : {};
    if (to.type === 'void' || at?.left === 0 || (at && (await unfilled(v.name, at)))) return { value, ...moves };
    const [child, ...others] = await variables(session, v.variablesReference);
    const inside = child && others.length === 0 && /^(?:\*.*)?$/.test(child.name) && !UNREADABLE.test(child.value) ? { ...child, name: `*${v.name}` } : undefined;
    return at || inside ? { value, ...moves, inside } : undefined;
  };
  /** Variáveis que não levam a objeto nenhum: o que está lá é lixo. */
  const nowhere = new Set<DapVariable>();
  /** Onde mora o objeto de cada ponteiro que aponta para uma variável ou para uma posição de array. */
  const places = new Map<string, string>();
  /** O endereço, no lugar do objeto, quando o ponteiro passou do fim do array. */
  const landed = async (v: DapVariable): Promise<{ value: string; at?: undefined; inside?: undefined } | undefined> => {
    const shape = adapter.shape(v);
    // A referência (Aluno &a) não diz o endereço: quem diz é &a.
    const alias = shape.kind === 'object' && shape.inline && shape.address === undefined ? await finder?.addressOf(v) : undefined;
    // O this de um método não muda: perguntar onde ele mora não diria nada.
    const at = v.name === 'this' ? undefined : await locate?.(alias && shape.kind === 'object' ? { ...v, type: `${shape.type} *`, value: alias } : v);
    if (at?.left === 0) return { value: at.label };
    if (at) places.set(v.name, at.label.slice(1));
    return undefined;
  };
  if (addressed) for (const [i, v] of locals.entries()) locals[i] = await addressed.current(v);
  for (const local of locals) {
    // Queue do Python: o que interessa é a lista que ela guarda.
    const held = adapter.heldList?.(local);
    const list = held && (await variables(session, local.variablesReference)).find((c) => held.fields.includes(c.name));
    const v = list ? { ...list, name: local.name } : local;
    const drawn = (shape: VariableShape) => shape.kind === 'object' && (!userTypes || userTypes.has(shape.type));
    const address = addressIn(v);
    if (address && (freed.has(address) || stale[v.name] === address)) {
      nowhere.add(local);
      scalars.push({ name: v.name, value: address });
      continue;
    }
    // Ponteiro que leva a um array: lido como array.
    const length = await lengthOf?.(v, frame);
    const pointer = length !== undefined ? adapter.pointerSequence?.(v, String(length)) : undefined;
    if (pointer && arrays.length < limits.maxArrays) {
      // O *v é um ponteiro, e as posições dele se escrevem (*v)[0].
      const read = await readSequence(session, adapter, v, isThrough(v.name) ? `(${v.name})` : v.name, { kind: 'sequence', collection: 'array' }, limits.maxElements, 1, cellsAt(), frame.id, pointer).catch(() => undefined);
      if (read && read.array.length > 0) {
        if (address) read.array.id = address;
        // O primeiro struct é a posição 0, e não um objeto à parte.
        if (read.array.fields) nowhere.add(local);
        arrays.push(read.array);
        arrayVars.push({ array: read.array, v });
        elements[v.name] = read.children.slice(0, 3);
        continue;
      }
    }
    const isDrawn = drawn(adapter.shape(v));
    const pointed = isDrawn ? await landed(v) : await follow(v);
    if (pointed) {
      if (isDrawn) nowhere.add(local);
      scalars.push({ name: v.name, value: clip(pointed.value), ...(pointed.at ? { at: pointed.at } : {}) });
      // O que está lá é lido como uma variável: pode ser um número, um objeto ou outro ponteiro.
      if (pointed.inside) locals.splice(locals.indexOf(local) + 1, 0, pointed.inside);
      continue;
    }
    // O "e" de um catch: o erro que o programa tratou.
    const error = adapter.caughtError?.(v);
    if (error) {
      const { message } = await caughtMessage(session, v, error, frame.id);
      // Fora do catch é um valor como outro qualquer: const e = new Error('ruim') não faz linha nenhuma falhar.
      if ((await opts.inCatch?.(place, v.name, adapter).catch(() => undefined)) ?? true) caught = { name: v.name, type: error.type, ...(message !== undefined ? { message } : {}) };
      else scalars.push({ name: v.name, value: clip(message ? `${error.type}: ${message}` : error.type) });
      continue;
    }
    // Enum do aluno: para ele, Cor.AZUL é um valor, como um número.
    const constant = (await heapReader.enumText(v)) ?? (await indirectText(session, adapter, v, frame.id));
    if (constant !== undefined) {
      scalars.push({ name: v.name, value: clip(constant) });
      continue;
    }
    const shape = adapter.shape(v);
    // Objeto de biblioteca com texto legível (Optional[Ana], Decimal('1.10')): vira valor, em vez de sumir.
    if (shape.kind === 'object' && adapter.libraryText && userTypes && !userTypes.has(shape.type)) {
      const text = await adapter.libraryText(v, () => variables(session, v.variablesReference)).catch(() => undefined);
      if (text !== undefined) {
        scalars.push({ name: v.name, value: clip(text) });
        continue;
      }
    }
    // Os itens do que está em *v se escrevem (*v)[0].
    const name = isThrough(v.name) ? `(${v.name})` : v.name;
    switch (shape.kind) {
      case 'empty-list':
        // Lista recém-criada: aparece vazia, para o aluno ver ela nascer antes do primeiro add.
        if (arrays.length < limits.maxArrays) arrays.push({ name, values: [], length: 0, kind: held?.role ?? shape.collection ?? 'list' });
        break;
      case 'sequence': {
        if (arrays.length >= limits.maxArrays) break;
        const { array, children } = await readSequence(session, adapter, v, name, shape, limits.maxElements, 2, heapReader, frame.id);
        // Matriz de três dimensões: cada camada é uma matriz, com desenho próprio.
        const layers = array.rows?.filter((r) => r.rows) ?? [];
        if (layers.length > 0) {
          arrays.push(...layers.slice(0, limits.maxArrays - arrays.length));
          break;
        }
        if (shape.id) array.id = shape.id;
        // O tipo já diz que é pilha ou fila (C#: Stack<T>, Queue<T>), sem precisar olhar o código.
        if (shape.role) {
          array.kind = shape.role.role;
          if (shape.role.topFirst) array.values.reverse();
        }
        if (held) array.kind = held.role;
        arrays.push(array);
        arrayVars.push({ array, v });
        elements[v.name] = children.slice(0, 3);
        break;
      }
      case 'map': {
        const { entries, size } = await readMap(session, adapter, v, limits.maxElements);
        maps.push({ name, entries, length: size ?? Math.max(shape.length ?? 0, entries.length), ...(shape.id ? { id: shape.id } : {}) });
        break;
      }
      case 'integer':
        // *p é o que está no lugar, e não uma posição que vira seta.
        if (isThrough(v.name)) scalars.push({ name: v.name, value: String(shape.value) });
        else pointers.push({ name: v.name, value: shape.value });
        break;
      case 'scalar':
        if (!shape.callable) scalars.push({ name: v.name, value: clip(shape.value) });
        else if (!adapter.isOwnName?.(v)) scalars.push({ name: v.name, value: clip(shape.value), callable: true });
        break;
      case 'object':
        // Objeto de uma classe que não é do aluno: o heapReader não desenha.
        if (userTypes && !userTypes.has(shape.type)) unread.push({ name: v.name, ...(adapter.saysUnread ? { type: shape.type } : { quiet: true }) });
        break;
      case 'skip':
        unread.push({ name: v.name, ...(!adapter.saysUnread ? { quiet: true } : v.type ? { type: v.type } : {}) });
        break;
    }
  }
  // Na linha do catch o "e" ainda está vazio, e um catch sem nome não tem "e" nenhum.
  const thrownError = !caught && thrown && adapter.caughtError?.(thrown);
  if (thrown && thrownError) {
    const clause = await opts.catchAt?.(place, adapter).catch(() => undefined);
    if (clause) caught = { ...clause, type: thrownError.type, ...(await caughtMessage(session, thrown, thrownError, frame.id)) };
  }

  const snapshot: Snapshot = {
    line: frame.line,
    file,
    arrays,
    pointers,
    scalars,
  };
  if (returned) snapshot.returned = returned;
  if (maps.length > 0) snapshot.maps = maps;
  if (unread.length > 0) snapshot.unread = unread;
  const stacks = addressed?.stacks ?? opts.previous?.stacks ?? [];
  if (stacks.length > 0) snapshot.stacks = stacks;
  if (freed.size > 0) snapshot.freed = [...freed];
  const kept = blocksToKeep(blocks.sizes);
  if (kept) snapshot.blocks = kept;
  const unanswered = missing.length > 0 ? await born(frame, missing) : [];
  if (unanswered.length > 0) snapshot.missing = unanswered.map((v) => v.name);
  if (caught) snapshot.caught = caught;
  const shadowed = hidden.flatMap((v) => summarize(adapter, v));
  if (shadowed.length > 0) snapshot.shadowed = shadowed;

  await linkSameArrays(session, adapter, arrayVars, frame.id);
  const refs = await heapReader.references(locals.filter((v) => !nowhere.has(v)));
  const heap = heapReader.heap;
  for (const r of refs) {
    const place = places.get(r.name);
    const o = place !== undefined && !refs.some((x) => x.holds && x.ref === r.ref) ? heap.find((x) => x.id === r.ref) : undefined;
    if (o) o.place = place;
  }
  // O ponteiro para dentro de um nó a que só o campo de outro objeto leva: agora se sabe quais são os objetos.
  for (const s of finder && heap.length > 0 ? scalars : []) {
    const v = /^0x[0-9a-f]+$/.test(s.value) && !freed.has(s.value) ? locals.find((x) => x.name === s.name) : undefined;
    const at = v && (await finder?.locateIn(v, { heap, refs, arrays }));
    if (at) Object.assign(s, { value: at.label, at: s.value });
  }
  labelObjectCells(arrays, heap);
  if (heap.length > 0) snapshot.heap = heap;
  if (refs.length > 0) snapshot.refs = refs;
  alignHeap(opts.previous, snapshot);
  Object.assign(stale, goneFields(snapshot, gone));
  if (Object.keys(stale).length > 0) snapshot.stale = stale;

  const { calls, below } = await readCalls(session, adapter, stackFrames, snapshot, { userTypes, functionAt: opts.functionAt, unnamedAt: opts.unnamedAt, filePauses: opts.filePauses, past: opts.past, walked: opts.walked, sources: opts.lines, lines, locals: frameLocals, scopes, born, localsOf });
  if (calls.length > 0) snapshot.calls = calls;
  if (below) snapshot.callsBelow = below;

  return {
    snapshot,
    adapter,
    ...(thrown && adapter.caughtError?.(thrown) ? { thrown: true as const } : {}),
    raw: { frame, scopes, locals, elements },
  };
}

/** Variáveis de fora da função que ela usa: as dos escopos de fora e as que só o evaluate alcança. */
async function readOuter(session: Session, adapter: LanguageAdapter, scopes: DapScope[], frameId: number, taken: Set<string>, outer?: Outer): Promise<DapVariable[]> {
  if (!outer) return [];
  const found: DapVariable[] = [];
  const max = outer.max ?? MAX_OUTER;
  for (const scope of adapter.outerScopes?.(scopes) ?? []) {
    if (scope.expensive) continue;
    for (const v of await variables(session, scope.variablesReference)) {
      if (found.length >= max) return found;
      if (!outer.used.has(v.name) || taken.has(v.name)) continue;
      taken.add(v.name);
      found.push(v);
    }
  }
  for (const name of outer.declared) {
    if (found.length >= max) break;
    if (!outer.used.has(name) || taken.has(name)) continue;
    try {
      const res = (await session.customRequest('evaluate', { expression: name, frameId, context: 'watch' })) as {
        result?: string;
        type?: string;
        variablesReference?: number;
        indexedVariables?: number;
        namedVariables?: number;
      };
      if (res?.result === undefined) continue;
      taken.add(name);
      // O resto da resposta segue junto: o endereço (memoryReference) e o que o tradutor já descobriu dela.
      const { result, ...rest } = res;
      found.push({ ...rest, name, value: result, variablesReference: res.variablesReference ?? 0, evaluateName: name });
    } catch {
      // Não existe neste quadro (static de outra classe, nome que só aparece num comentário): fica de fora.
    }
  }
  return found;
}

/** Sessão em que cada valor já vem com o tipo de verdade. */
function typed(session: Session, typeOf: (type: string) => string): Session {
  const real = <T extends { type?: string }>(v: T): T => (v.type ? { ...v, type: typeOf(v.type) } : v);
  return {
    async customRequest(command: string, args?: unknown) {
      const res = await session.customRequest(command, args);
      if (command === 'evaluate') return res && real(res);
      return command === 'variables' && res?.variables ? { ...res, variables: (res.variables as DapVariable[]).map(real) } : res;
    },
  };
}

/** Sessão que passa cada resposta de "variables" pelo normalize do adaptador. */
function normalizing(session: Session, adapter: LanguageAdapter): Session {
  const normalize = adapter.normalize;
  if (!normalize) return session;
  return {
    async customRequest(command: string, args?: unknown) {
      const res = await session.customRequest(command, args);
      if (command !== 'variables' || !res?.variables) return res;
      return { ...res, variables: normalize(res.variables as DapVariable[]) };
    },
  };
}

/** Chamadas lidas da pilha; as de baixo só com variáveis simples, para não pesar. */
export const MAX_CALLS = 12;
/** Quadros contados embaixo delas. Passar disso é quase sempre recursão sem fim. */
const MAX_STACK = 1000;

/**
 * Os quadros que não vieram no primeiro pedido, só para contar: sem eles, a recursão com mais de
 * 12 níveis mostra sempre a mesma pilha, e uma chamada nova parecia o n mudando de valor.
 */
async function restOfStack(session: Session, threadId: number, first: DapStackFrame[]): Promise<DapStackFrame[]> {
  try {
    const { stackFrames } = (await session.customRequest('stackTrace', { threadId, startFrame: first.length, levels: MAX_STACK })) as { stackFrames: DapStackFrame[] };
    // Debugger que não conhece startFrame manda a pilha inteira de novo.
    return stackFrames[0]?.id === first[0].id ? stackFrames.slice(first.length) : stackFrames;
  } catch {
    return [];
  }
}
/** Variáveis mostradas em cada chamada que não é a atual. */
const MAX_CALL_VARS = 6;

/** Variáveis que o debugger deixou dentro de grupos, ao lado das outras. */
async function grouped(session: Session, adapter: LanguageAdapter, found: DapVariable[]): Promise<DapVariable[]> {
  const groups = found.filter((v) => adapter.variableGroup?.(v));
  return (await Promise.all(groups.map((g) => variables(session, g.variablesReference)))).flat();
}

/** Variáveis locais de um quadro, juntando os escopos que a linguagem divide. */
async function readLocals(
  session: Session,
  adapter: LanguageAdapter,
  frame: DapStackFrame,
): Promise<{ scopes: DapScope[]; locals: DapVariable[]; hidden: DapVariable[]; missing: DapVariable[]; thrown?: DapVariable }> {
  const { scopes } = (await session.customRequest('scopes', { frameId: frame.id })) as { scopes: DapScope[] };
  // Alguns debuggers dividem as locais em vários escopos (JavaScript tem "Local" e "Block").
  const locals: DapVariable[] = [];
  // Variáveis de fora com o mesmo nome de uma de dentro: existem, mas o código não alcança.
  const hidden: DapVariable[] = [];
  const missing = new Map<string, DapVariable>();
  let thrown: DapVariable | undefined;
  const seenNames = new Set<string>();
  for (const scope of adapter.localScopes(scopes)) {
    const found = await variables(session, scope.variablesReference);
    for (const v of [...found, ...(await grouped(session, adapter, found))]) {
      if (adapter.unavailable !== undefined && v.value === adapter.unavailable) {
        missing.set(v.name, v);
        continue;
      }
      if (v.name === adapter.thrownName) {
        thrown = v;
        continue;
      }
      // O escopo mais interno vem primeiro e esconde o de fora, como no próprio código.
      if (seenNames.has(v.name)) {
        hidden.push(v);
        continue;
      }
      seenNames.add(v.name);
      locals.push(v);
    }
  }
  return { scopes, locals, hidden, missing: [...missing.values()].filter((v) => !seenNames.has(v.name)), thrown };
}

const isLibrary = (f: DapStackFrame): boolean => f.source?.presentationHint === 'deemphasize';

/** Por que ninguém espera pela função mais de baixo: ela tinha pausado num await, ou tinha ficado marcada para depois. */
type Gap = 'await' | 'later';

/** As filas do Node, que chamam de volta a função que pausou. Só às vezes o js-debug as manda. */
const NODE_QUEUE = /^<node_internals>\/internal\/(?:process\/task_queues|timers)$/;

/**
 * As chamadas do programa, do topo para baixo. A biblioteca no meio fica de fora, e quem chamou por ela continua
 * esperando embaixo (o require e o emit do Node, o forEach do Java). Ela só entra quando o programa parou dentro
 * dela. Qualquer outro quadro encerra a pilha: embaixo do rótulo do js-debug está quem marcou a função para
 * depois, que não espera por ela.
 */
function programFrames(all: DapStackFrame[]): { frames: DapStackFrame[]; callbacks: Set<DapStackFrame>; gap?: Gap } {
  const frames: DapStackFrame[] = [];
  /** As que a biblioteca chamou. */
  const callbacks = new Set<DapStackFrame>();
  let inLibrary = true;
  // Uma função da biblioteca chamou a do programa: quem pausou no await foi ela.
  let called = false;
  for (const f of all) {
    if (isLibrary(f)) {
      if (inLibrary && f.source?.path) frames.push(f);
      if (!inLibrary) callbacks.add(frames[frames.length - 1]);
      called ||= !NODE_QUEUE.test(f.source?.path ?? '');
      continue;
    }
    if (!isUserFrame(f)) return { frames, callbacks, ...(f.presentationHint === 'label' && !inLibrary ? { gap: f.name === 'await' && !called ? 'await' : 'later' } : {}) };
    inLibrary = called = false;
    frames.push(f);
  }
  return { frames, callbacks };
}

export function isUserFrame(f: DapStackFrame): boolean {
  if (!f.source?.path) return false;
  if (f.presentationHint === 'subtle' || f.presentationHint === 'label') return false;
  return f.source.presentationHint !== 'deemphasize' && f.source.presentationHint !== 'subtle';
}

/**
 * Nome da função como o aluno escreveu: "Fatorial.fatorial(int)" (Java) e
 * "global.fatorial" (js-debug) viram "fatorial"; o construtor do Java vira
 * "new Conta". program diz que é o código de fora das funções.
 */
export function functionName(raw: string): { name: string; program: boolean; owner?: string; kind?: CallKind } {
  if (raw === '<module>' || raw === '<anonymous>' || raw === '') return { name: raw, program: true };
  const kind = unnamed(raw);
  // O vsdbg escreve "Exemplo.dll!Programa.Main() Line 29", com a palavra "Line" traduzida: a linha muda a cada passo.
  const bare = raw.replace(/^[\w.-]+\.(?:dll|exe)!/, '').replace(/\)\s+\S+\s+\d+$/, ')');
  if (kind) return { name: bare, program: false, ...kind };
  const noArgs = bare.replace(/\(.*\)$/, '');
  const parts = noArgs.split('.');
  const last = parts.pop() ?? noArgs;
  if (last === '<init>') return { name: `new ${(parts.pop() ?? '').split('$').pop()}`, program: false };
  // A classe do método: "Heranca$Cachorro.falar()" (Java) e "Cachorro.falar" (js-debug) dizem qual versão rodou.
  // Método em Go: "main.(*Conta).depositar".
  const owner = parts.pop()?.split('$').pop()?.replace(/^\(\*?|\)$/g, '');
  return { name: last, program: false, ...(owner && !NOT_OWNERS.has(owner) ? { owner } : {}) };
}

/** Funções que o aluno não batizou: cada linguagem inventa um nome para elas. */
function unnamed(raw: string): { kind: CallKind; owner?: string } | undefined {
  // Python: <lambda>, <genexpr>, <listcomp>.
  if (raw === '<lambda>') return { kind: 'anonymous' };
  if (/^<(?:genexpr|(?:list|set|dict)comp)>$/.test(raw)) return { kind: 'items' };
  // JavaScript: a arrow do forEach, e os campos e o static que a classe prepara sozinha.
  const js = /(?:^|\.)(?:<(static_initializer|instance_members_initializer)>|<anonymous>|\(anonymous(?: function)?\))$/.exec(raw);
  if (js) return { kind: js[1] === 'static_initializer' ? 'statics' : js[1] ? 'fields' : 'anonymous' };
  // Java: "Main.lambda$main$0(int)" e "Main.<clinit>()".
  if (/(?:^|\.)lambda\$[^.(]*\(/.test(raw)) return { kind: 'anonymous' };
  const clinit = /([^.$]+)\.<clinit>/.exec(raw);
  if (clinit) return { kind: 'statics', owner: clinit[1] };
  // C#: "Programa.<>c.<Main>b__0_0(int x)" e "Programa.Main.AnonymousMethod__1_0(int n)"; Go: "main.main.func1".
  // C++: "main()::<lambda(int)>::operator()(int) const", "main::$_0::operator()(int) const" e só "operator()".
  if (/<[^<>]*>b__\d|\.AnonymousMethod__\d/.test(raw) || /<lambda|\{lambda\(|\$_\d+::operator|\b__closure\b|^operator\(\)$/.test(raw) || /^[\w./*()]+\.func\d+(?:[.\d]|func)*$/.test(raw)) return { kind: 'anonymous' };
  return undefined;
}

/** Prefixos que o debugger põe no nome da função e que não são classes do aluno. */
const NOT_OWNERS = new Set(['global', 'Object', 'Module', '<anonymous>', 'exports', 'main']);

interface CallContext extends Pick<CollectOptions, 'functionAt' | 'unnamedAt' | 'filePauses' | 'past' | 'walked'> {
  userTypes?: ReadonlySet<string>;
  /** Linhas de um arquivo do programa. */
  sources: CollectOptions['lines'];
  /** Linhas do arquivo parado. */
  lines: readonly string[];
  /** Locais e escopos do quadro parado, já lidos. */
  locals: DapVariable[];
  scopes: DapScope[];
  born: (f: DapStackFrame, vars: DapVariable[]) => Promise<DapVariable[]>;
  localsOf: (f: DapStackFrame) => ReturnType<typeof readLocals>;
}

/** Variáveis que o Node põe em todo arquivo: com elas, o quadro é o arquivo, e não uma função sem nome. */
const NODE_MODULE = new Set(['require', '__filename', '__dirname']);

/** O "<anonymous>" do JavaScript é o arquivo ou uma arrow, conforme as variáveis e os escopos dele. */
function isModuleFrame(scopes: DapScope[], locals: DapVariable[]): boolean {
  return locals.some((v) => NODE_MODULE.has(v.name)) || !scopes.some((s) => /^local/i.test(s.name));
}

/** O objeto dono do método: this, self e o $this do PHP. */
const isSelf = (name: string) => /^\$?(?:self|this)$/.test(name);

const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;

/** Função só entra na linha de uma chamada quando foi passada para ela: a que o corpo cria não é dado. */
const passed = (v: Scalar, place: FunctionPlace | undefined) => !v.callable || (place !== undefined && isParameter(place, v.name));

/** Valor que só muda quando a variável recebe outro. */
const ATOMIC = /^(?:['"`]|-?[\d.]|(?:true|false|True|False|None|null|undefined|nil)$)/;
/** Nestas, o texto muda no lugar: strcat, push_str, <<. */
const MUTABLE_TEXT = new Set(['c', 'rust', 'ruby']);

function isAtomic(adapter: LanguageAdapter, v: DapVariable | undefined): boolean {
  const shape = v && adapter.shape(v);
  return shape?.kind === 'integer' || (shape?.kind === 'scalar' && !shape.callable && ATOMIC.test(shape.value) && !(shape.value.startsWith('"') && MUTABLE_TEXT.has(adapter.id)));
}

/** Nestas, o yield é outra coisa: no Ruby ele chama o bloco, no Java dá o valor do switch, no Go e no C++ é uma função. */
const NO_PAUSES = new Set(['ruby', 'java', 'go', 'c']);
/** Nestas, o código de fora das funções também pode esperar num await. */
const TOP_AWAIT = new Set(['javascript', 'csharp']);
/** Nestas, a função que volta depois de um await não tem embaixo quem a chamou. */
const RESUMED_ALONE = new Set(['javascript', 'csharp', 'dart']);

interface CallPlace {
  /** O quadro parado, chegado por um passo. */
  walked: boolean;
  /** Nenhuma outra função está embaixo dela. */
  alone: boolean;
  gap?: Gap;
  named: boolean;
  /** O painel já a viu pausar? */
  seen: () => boolean;
}

/** A função já tinha rodado um pedaço e pausado antes desta parada? */
function hadPaused(adapter: LanguageAdapter, { pauses: { before, here, maybe }, body }: FunctionPlace, line: number, at: CallPlace): boolean {
  if (before === 'yield') return true;
  if (RESUMED_ALONE.has(adapter.id)) {
    if (!at.alone) return maybe === 'yield' && at.seen();
    // O js-debug diz quando foi um await. Sem isso, a que tem nome e está sozinha pode estar em outra volta do laço.
    return !(at.gap && adapter.id === 'javascript') && (before !== undefined || (at.named && maybe !== undefined));
  }
  // O debugpy para de novo na linha do await quando a espera acaba.
  return before !== undefined || (at.walked && here !== undefined && line > body && adapter.id === 'python') || (maybe !== undefined && at.seen());
}

async function readCalls(session: Session, adapter: LanguageAdapter, stackFrames: DapStackFrame[], top: Snapshot, ctx: CallContext): Promise<{ calls: CallFrame[]; below?: CallsBelow }> {
  const { userTypes } = ctx;
  const { frames: all, callbacks, gap } = programFrames(stackFrames);
  const user = all.slice(0, MAX_CALLS);
  const calls: CallFrame[] = [];
  // A recursão funda para nas mesmas poucas linhas: cada uma é procurada no código uma vez.
  const places = new Map<string, Promise<FunctionPlace | undefined>>();
  const placeOf = (f: DapStackFrame, name: string) => {
    const file = f.source?.path ?? '';
    const key = `${file}:${f.line}:${name}`;
    if (!places.has(key)) places.set(key, ctx.functionAt?.(file, f.line, name, adapter).catch(() => undefined) ?? Promise.resolve(undefined));
    return places.get(key) as Promise<FunctionPlace | undefined>;
  };
  const pausesOutside = async (f: DapStackFrame): Promise<Pauses | undefined> => (TOP_AWAIT.has(adapter.id) ? ctx.filePauses?.(f.source?.path ?? '', f.line).catch(() => undefined) : {});
  /** No asyncio, a tarefa fica em cima de quem ligou o laço de eventos. Só espera por ela quem é async ou a cita na linha: asyncio.run(main()). */
  const waitsFor = async (below: DapStackFrame, name: string) => {
    const caller = functionName(below.name);
    if (!caller.program && !caller.kind && (await placeOf(below, caller.name))?.async) return true;
    const lines = await ctx.sources?.(below.source?.path ?? '').catch(() => undefined);
    return !lines || usesName(lines[below.line - 1] ?? '', name);
  };
  /**
   * Identidade da função: o arquivo e a linha onde ela começa ou, sem o código, a assinatura que o debugger deu. O
   * construtor para também nas linhas dos campos, que ficam fora dele: ali só a assinatura diz que a chamada é a mesma.
   */
  const identity = async (f: DapStackFrame, name: string, place: FunctionPlace | undefined): Promise<string> => {
    const signature = f.name.replace(/\s+\S+\s+\d+$/, '');
    const path = f.source?.path ?? '';
    if (!constructorCall(signature)) return place ? `${name}@${baseName(path)}:${place.start}${place.column ? `:${place.column}` : ''}` : signature;
    // No C#, o construtor static tem a mesma assinatura do outro, e roda no meio dele.
    const line = adapter.id === 'csharp' ? (await ctx.sources?.(path).catch(() => undefined))?.[(place?.start ?? f.line) - 1] : undefined;
    return `${/^[^=(]*\bstatic\b/.test(line ?? '') ? 'static ' : ''}${signature}@${baseName(path)}:0`;
  };
  for (const [k, f] of user.entries()) {
    const named = functionName(f.name);
    const { name } = named;
    let { program, kind } = named;
    let place = program || kind ? undefined : await placeOf(f, name);
    /** No Ruby, quem diz os parâmetros do bloco é o adaptador. */
    const findUnnamed = async (names: Set<string>) => (kind !== 'anonymous' || adapter.blockParams ? place : await ctx.unnamedAt?.(f, names, adapter).catch(() => undefined));
    if (place?.classBody) kind = 'class';
    let owner = named.owner;
    let vars: Scalar[];
    /** Variáveis da própria chamada; as de fora que ela usa também estão no painel. */
    let own: Set<string>;
    let listed = ctx.locals;
    if (k === 0) {
      own = new Set(ctx.locals.map((v) => v.name));
      if (program && name !== '<module>' && !isModuleFrame(ctx.scopes, ctx.locals)) [program, kind] = [false, 'anonymous'];
      place = await findUnnamed(own);
      vars = [...top.pointers.map((p) => ({ name: p.name, value: String(p.value) })), ...(top.scalars ?? []).filter((v) => passed(v, place))];
      // No Python o nome não traz a classe; o tipo do self traz.
      const self = top.refs?.find((r) => isSelf(r.name));
      owner = top.heap?.find((o) => o.id === self?.ref)?.type ?? owner;
    } else {
      // Uma chamada que falha em responder não deve esconder as outras.
      const { scopes, locals: all } = await ctx.localsOf(f).catch(() => ({ scopes: [], locals: [] as DapVariable[] }));
      const locals = await ctx.born(f, all);
      listed = locals;
      own = new Set(locals.map((v) => v.name));
      if (program && name !== '<module>' && scopes.length > 0 && !isModuleFrame(scopes, locals)) [program, kind] = [false, 'anonymous'];
      place = await findUnnamed(own);
      vars = [];
      for (const v of locals.filter((x) => !adapter.returnValue?.(x))) {
        if (vars.length >= MAX_CALL_VARS) break;
        vars.push(...(await summarizeCall(session, adapter, v, f, userTypes)).filter((x) => passed(x, place)));
      }
      const self = locals.find((v) => isSelf(v.name));
      const shape = self ? adapter.shape(self) : undefined;
      if (shape?.kind === 'object') owner = shape.type;
    }
    const params = kind === 'anonymous' ? adapter.blockParams?.(ctx.lines, f.line) : undefined;
    const fn = program ? baseName(f.source?.path ?? '') : kind === 'anonymous' && !place ? undefined : await identity(f, name, place);
    const aliases = adapter.id === 'php' || (adapter.id === 'c' && !/\.c$/i.test(f.source?.path ?? ''));
    const fixed = vars.filter((v) => (params ? params.includes(v.name) : place && isParameter(place, v.name) && !mayChange(place, v.name, aliases)) && isAtomic(adapter, listed.find((x) => x.name === v.name))).map((v) => v.name);
    const call: CallFrame = { name, line: f.line, ...(fn && fn !== name ? { fn } : {}), ...(program ? { program } : {}), ...(kind ? { kind } : {}), ...(fixed.length > 0 ? { fixed } : {}), vars };
    const alone = k === all.length - 1;
    /** No C#, quem chamou com .Result ou .Wait() ficou preso na linha enquanto a tarefa andava em outra thread. */
    const held = adapter.id === 'csharp' && heldBefore(ctx.past ?? [], call);
    const pauses = NO_PAUSES.has(adapter.id) || place?.classBody ? {} : program ? await pausesOutside(f) : place?.pauses;
    // Na linha parada, a palavra pode estar num texto, numa função de dentro ou querer dizer outra coisa.
    const pausing = pauses?.here ?? (k === 0 && pauses && pauseIn(ctx.lines[f.line - 1] ?? '') ? false : undefined);
    const resumed =
      held ||
      (alone && gap === 'await') ||
      // A que ela espera, na própria linha, já tinha pausado: ela pausou junto.
      (pauses?.here !== undefined && calls.at(-1)?.resumed === true) ||
      (program
        ? alone && !gap && (pauses?.before ?? pauses?.maybe) !== undefined
        : place !== undefined && pauses === place.pauses && hadPaused(adapter, place, f.line, { walked: k === 0 && ctx.walked === true, alone, gap, named: !kind, seen: () => pausedBefore(ctx.past ?? [], call, own) }));
    const later = !resumed && !program && (alone ? gap !== undefined : adapter.id === 'python' && place?.async === true && !(await waitsFor(all[k + 1], name)));
    const args = vars.filter((v) => own.has(v.name) && (params ? params.includes(v.name) : !place || resumed || isParameter(place, v.name))).map((v) => v.name);
    // O debugpy dá as variáveis em ordem alfabética; a frase segue a ordem dos parâmetros.
    if (place && !resumed) args.sort((x, y) => parameterOrder(place, x) - parameterOrder(place, y));
    calls.push({
      ...call,
      ...(owner && !program ? { owner } : {}),
      ...(program || (args.length === vars.length && args.every((n, i) => n === vars[i].name)) ? {} : { args }),
      ...(resumed ? { resumed } : {}),
      ...(held ? { held } : {}),
      ...(adapter.id === 'csharp' && pauses?.holds ? { holds: true as const } : {}),
      ...(pauses?.ahead ? { pauses: pauses.ahead } : {}),
      ...(pausing === undefined ? {} : { pausing }),
      ...(later ? { later } : {}),
      ...(isLibrary(f) ? { library: true as const } : {}),
      ...(k === 0 && callbacks.has(f) ? { callback: true as const } : {}),
    });
  }
  const rest = all.slice(MAX_CALLS);
  if (rest.length === 0) return { calls: calls.reverse() };
  const below: CallsBelow = { total: rest.length, functions: 0, same: {} };
  for (const [k, f] of rest.entries()) {
    const { name, program, kind } = functionName(f.name);
    // O "<anonymous>" do JavaScript lá embaixo é o arquivo; no meio da pilha, uma arrow.
    if (program && (name === '<module>' || k === rest.length - 1)) continue;
    below.functions++;
    if (program || kind) continue;
    const key = await identity(f, name, await placeOf(f, name));
    below.same[key] = (below.same[key] ?? 0) + 1;
  }
  return { calls: calls.reverse(), below };
}

/** Itens de um array mostrados numa chamada de baixo; o resto vira "…". */
export const MAX_CALL_ITEMS = 8;

/**
 * Variável de uma chamada de baixo. Arrays e listas mostram os itens
 * ("[38, 27, 43]"): na recursão sobre arrays (merge sort, busca binária
 * recursiva), cada chamada guarda um pedaço diferente, e é isso que o aluno
 * precisa ver na pilha. O resto fica como em summarize.
 */
async function summarizeCall(session: Session, adapter: LanguageAdapter, v: DapVariable, f: DapStackFrame, userTypes?: ReadonlySet<string>): Promise<Scalar[]> {
  const shape = adapter.shape(v);
  if (adapter.pointsTo && shape.kind === 'null') return [{ name: v.name, value: nullWord(f.source?.path ?? '') }];
  // O endereço que um ponteiro guarda não diz nada: o que está lá aparece em quem é dono do lugar.
  if (shape.kind === 'scalar' && ((/^0x/.test(shape.value) && adapter.pointsTo?.(v)) || adapter.pointerTo?.(v))) return [];
  // Objeto de uma classe do aluno: o tipo e os primeiros campos. Na recursão sobre uma árvore,
  // cada chamada guarda um nó diferente. O this e o self já aparecem como dono da chamada.
  if (shape.kind === 'object' && !isSelf(v.name) && (!userTypes || userTypes.has(shape.type))) {
    const text = await objectText(session, adapter, v, shape.type).catch(() => undefined);
    return text ? [{ name: v.name, value: clip(text) }] : [];
  }
  if (shape.kind !== 'sequence') return summarize(adapter, v);
  // O mesmo texto curto do campo com array: objeto vira a classe, lista dentro de lista vira os itens dela.
  const text = await itemsText(session, adapter, v, shape, f.id).catch(() => undefined);
  return text === undefined ? summarize(adapter, v) : [{ name: v.name, value: clip(text) }];
}

/**
 * Primeiros itens de uma coleção como texto ("[1, 2, …]"). Matriz numa fileira só (int[,] do C#) fica de fora: os itens
 * vêm em linhas, e uma linha de texto não dá conta.
 */
async function itemsText(session: Session, adapter: LanguageAdapter, v: DapVariable, shape: Sequence, frameId: number): Promise<string | undefined> {
  if (shape.grid) return undefined;
  const short = [MAX_CALL_ITEMS, MAX_NESTED_ITEMS];
  return shortItems(await innerItems(session, adapter, v, v.name, shape, frameId, { max: (level) => short[level] ?? 0 }), MAX_CALL_ITEMS);
}

/** Itens de cada lista de dentro, numa lista de listas mostrada como texto. */
const MAX_NESTED_ITEMS = 4;
/** Posições de arrays guardados em campos lidas por passo: um tabuleiro de 20 por 20. Cada linha dele é um pedido ao debugger. */
const MAX_FIELD_CELLS = 400;

const shortItems = (a: Pick<ArrayVar, 'values' | 'length'>, max: number): string => `[${a.values.slice(0, max).join(', ')}${a.length > Math.min(max, a.values.length) ? ', …' : ''}]`;

const itemsOf = ({ values, length, first, kind, rows, fields }: ArrayVar): ObjectField['items'] => ({ values, length, ...(first ? { first } : {}), ...(kind ? { kind } : {}), ...(rows ? { rows } : {}), ...(fields ? { fields } : {}) });

/** Quanto ler do que está dentro de outra coisa. */
interface Reach {
  /** Quantas posições ler da lista (nível 0) e das listas de dentro dela (nível 1); com 0, elas ficam como […]. */
  max(level: number): number;
  read?(cells: number): void;
  enumText?(c: DapVariable): Promise<string | undefined>;
}

/**
 * As posições de um array guardado dentro de outra coisa (um campo, uma variável de outra chamada). O tipo vai no lugar de
 * cada objeto: o texto do debugger ("<__main__.No object at 0x7f...>" no Python) não diz nada ao aluno. Lista de listas (o
 * tabuleiro, a lista de adjacência) abre um nível.
 */
async function innerItems(session: Session, adapter: LanguageAdapter, v: DapVariable, name: string, shape: Sequence, frameId: number, reach: Reach, level = 0): Promise<ArrayVar> {
  const { array, children } = await readSequence(session, adapter, v, name, shape, reach.max(level), 0, undefined, frameId);
  reach.read?.(array.rows ? array.rows.reduce((n, r) => n + r.values.length, 0) : array.values.length);
  if (array.rows) return array;
  const cells = array.values.map((_, i) => children.find((c) => adapter.elementIndex(c.name) === i));
  const shapes = cells.map((c) => c && adapter.shape(c));
  const matrix = reach.max(level + 1) > 0 && shapes.some((s) => s?.kind === 'sequence') && shapes.every((s) => s?.kind === 'sequence' || s?.kind === 'empty-list' || s?.kind === 'null');
  const rows: ArrayVar[] = [];
  for (const [i, s] of shapes.entries()) {
    const c = cells[i];
    const place = `${name}[${i + (array.first ?? 0)}]`;
    const row = c && s?.kind === 'sequence' && !s.grid && reach.max(level + 1) > 0 ? await innerItems(session, adapter, c, place, s, frameId, reach, level + 1).catch(() => undefined) : undefined;
    if (s?.kind === 'sequence') array.values[i] = row ? shortItems(row, MAX_NESTED_ITEMS) : s.length === 0 ? '[]' : '[…]';
    else if (s?.kind === 'map') array.values[i] = s.length === 0 ? '{}' : '{…}';
    else if (c && s?.kind === 'object') array.values[i] = (await reach.enumText?.(c)) ?? s.type;
    if (matrix) rows.push(row ?? { name: place, values: [], length: (s?.kind === 'sequence' && s.length) || 0 });
  }
  return matrix ? { ...array, rows } : array;
}

/** Itens do dicionário mostrados no valor devolvido; o resto vira "…". */
const MAX_RETURNED_ENTRIES = 4;
/** Valor que já vem escrito como no código: coleção literal, texto, número, verdadeiro/falso ou nulo. */
const LITERAL = /^(?:[[({'"]|-?\d|(?:true|false|True|False|None|null|undefined|nil)$)/;

/** Valor devolvido que é coleção, dicionário ou objeto, como texto curto; undefined para o resto. */
async function returnedText(session: Session, adapter: LanguageAdapter, v: DapVariable, frameId: number): Promise<string | undefined> {
  const shape = adapter.shape(v);
  switch (shape.kind) {
    case 'sequence':
      return itemsText(session, adapter, v, shape, frameId);
    case 'empty-list':
      return '[]';
    case 'map': {
      const { entries, size } = await readMap(session, adapter, v, MAX_RETURNED_ENTRIES);
      const shown = entries.slice(0, MAX_RETURNED_ENTRIES).map((e) => `${e.key}: ${e.value}`);
      const total = size ?? shape.length ?? entries.length;
      return `{${shown.join(', ')}${total > shown.length ? ', …' : ''}}`;
    }
    case 'object':
      return objectText(session, adapter, v, shape.type);
    default:
      return undefined;
  }
}

/** "No {valor: 5, esq: No, dir: null}": o tipo e os primeiros campos, cada um em texto curto. */
async function objectText(session: Session, adapter: LanguageAdapter, v: DapVariable, type: string): Promise<string> {
  const all = await fieldsOf(adapter, v, (x) => variables(session, x.variablesReference));
  const fields = adapter.objectFields?.(all) ?? all;
  const shown = fields.slice(0, MAX_CELL_FIELDS).map((f) => `${f.name}: ${shortValue(adapter, f)}`);
  return `${type} {${shown.join(', ')}${fields.length > MAX_CELL_FIELDS ? ', …' : ''}}`;
}

/** Campo de um objeto numa chamada de baixo: outro objeto vira só o tipo, sem abrir. */
function shortValue(adapter: LanguageAdapter, f: DapVariable): string {
  const shape = adapter.shape(f);
  switch (shape.kind) {
    case 'object':
      return shape.type;
    case 'null':
      return 'null';
    default:
      return summarize(adapter, f)[0]?.value ?? adapter.formatElement(f);
  }
}

/** Variável como texto curto, sem abrir coleções. */
function summarize(adapter: LanguageAdapter, v: DapVariable): Scalar[] {
  const shape = adapter.shape(v);
  switch (shape.kind) {
    case 'integer':
      return [{ name: v.name, value: String(shape.value) }];
    case 'scalar':
      return [{ name: v.name, value: shape.value, ...(shape.callable ? { callable: true as const } : {}) }];
    // Sem abrir, o tamanho não vai entre colchetes: "[3]" seria lido como um array com o 3 dentro,
    // e "{3}" como um conjunto.
    case 'sequence':
      return [{ name: v.name, value: shape.length === 0 ? '[]' : '[…]' }];
    case 'empty-list':
      return [{ name: v.name, value: '[]' }];
    case 'map':
      return [{ name: v.name, value: shape.length === 0 ? '{}' : '{…}' }];
    case 'null':
      // No caso base da recursão sobre uma árvore, no = null é o que faz a chamada parar.
      return [{ name: v.name, value: adapter.formatElement(v) }];
    default:
      return [];
  }
}

/** Posições que guardam objetos: a referência, se é classe do aluno, ou a constante, se é enum. */
interface ElementReader {
  objectId(c: DapVariable): Promise<string | undefined>;
  enumText(c: DapVariable): Promise<string | undefined>;
  freedAt?(c: DapVariable): string | undefined;
  structs(array: DapVariable, items: readonly DapVariable[]): Promise<(StructCell | undefined)[]>;
  /** As linhas para onde as posições apontam: int **m. */
  rows?(cells: readonly (DapVariable | undefined)[]): Promise<(PointerRow | undefined)[]>;
}

/** O struct do C é o próprio conteúdo da posição, e não uma seta para fora dela. */
function livesIn(adapter: LanguageAdapter, c: DapVariable): boolean {
  const shape = adapter.shape(c);
  return shape.kind === 'object' && !!shape.inline;
}

async function readMemory(session: Session, address: bigint, count: number): Promise<string | undefined> {
  const res = (await session.customRequest('readMemory', { memoryReference: hexAddress(address), offset: 0, count })) as { data?: string };
  return res.data === undefined ? undefined : atob(res.data);
}

/**
 * Lê as posições de uma coleção. Com depth, uma coleção cujos elementos também
 * são coleções vira matriz: cada linha é lida uma vez, até depth níveis abaixo.
 * Depois disso, os níveis ficam só como texto.
 */

async function readSequence(
  session: Session,
  adapter: LanguageAdapter,
  v: DapVariable,
  name: string,
  shape: Sequence,
  max: number,
  depth: number,
  objects?: ElementReader,
  frameId?: number,
  /** Leitura por expressões já decidida por quem chama (o ponteiro que é array). */
  given?: IndirectSequence,
): Promise<{ array: ArrayVar; children: DapVariable[] }> {
  if (shape.grid) return { array: await readGrid(session, adapter, v, name, shape.grid, max), children: [] };
  let children: DapVariable[];
  const indirect = given ?? (frameId !== undefined ? adapter.indirectSequence?.(v) : undefined);
  if (indirect) {
    const read = await readIndirect(session, indirect, Math.max(max, 1), frameId as number);
    children = read.children;
    shape = { ...shape, length: read.length };
  } else if (shape.collection === 'set' && adapter.setItem) {
    const items = (await firstChildren(session, v, max)).filter((c) => adapter.setItem?.(c));
    children = await Promise.all(items.map(async (c, i) => ({ ...((await unwrapped(session, adapter, c, c.value)) ?? c), name: String(i) })));
  } else if (shape.length === 0) {
    children = [];
  } else if (shape.length === undefined) {
    children = await variables(session, v.variablesReference);
  } else {
    try {
      const count = Math.min(shape.length, max);
      children = await readPages(session, adapter, v.variablesReference, count);
    } catch {
      // Debugger sem suporte a paginação: pede tudo e corta aqui.
      children = await variables(session, v.variablesReference);
    }
  }
  // Alguns debuggers ignoram o filtro "indexed" e devolvem também "length", "__proto__"...
  // e outros não preenchem indexedVariables: quem decide o que é posição é o nome.
  if (!indirect && shape.length !== 0 && !children.some((c) => adapter.elementIndex(c.name) !== undefined)) {
    const all = await variables(session, v.variablesReference);
    if (all.some((c) => adapter.elementIndex(c.name) !== undefined)) children = all;
  }

  // Coleções grandes podem vir agrupadas em "[0..99]"; o primeiro grupo basta.
  const group = children.find((c) => isRangeGroup(c.name));
  if (group) children = await variables(session, group.variablesReference);

  // Lista de funções: o debugpy tira essas posições da lista e põe no grupo das funções.
  const reported = adapter.variableGroup ? adapter.reportedSize?.(children) : undefined;
  if (reported !== undefined && children.filter((c) => adapter.elementIndex(c.name) !== undefined).length < Math.min(reported, max)) children = [...children, ...(await grouped(session, adapter, children))];

  const indices = children.map((c) => adapter.elementIndex(c.name)).filter((i) => i !== undefined);
  const length = adapter.reportedSize?.(children) ?? shape.length ?? (indices.length > 0 ? Math.max(...indices) + 1 : 0);
  const count = Math.min(length, max);
  const byIndex: DapVariable[] = [];
  for (const c of children) {
    const i = adapter.elementIndex(c.name);
    if (i !== undefined && i < count) byIndex[i] = c;
  }
  // Struct que mora na própria posição (Aluno turma[30]): os campos dele. Numa lista escrita como texto, basta o tipo.
  const structs = byIndex.filter((c) => livesIn(adapter, c));
  const read = objects && structs.length > 0 ? await objects.structs(v, structs) : [];
  const fields: (CellField[] | null)[] = [];
  const values: string[] = [];
  const refs: (string | null)[] = [];
  for (let i = 0; i < count; i++) {
    const c = byIndex[i];
    refs.push(null);
    fields.push(null);
    if (!c) {
      values.push(adapter.hole ?? '?');
      continue;
    }
    const home = structs.indexOf(c);
    if (home >= 0) {
      const cell = read[home];
      if (cell) fields[i] = cell.fields.map((f) => ({ ...f, value: clip(f.value) }));
      values.push(clip(cell?.text ?? UNREAD_CELL));
      continue;
    }
    // O ponteiro ficou, e o que estava lá é lixo.
    const gone = objects?.freedAt?.(c);
    if (gone) {
      values.push(gone);
      continue;
    }
    // Objeto de uma classe do aluno: a posição guarda a referência, e o rótulo vem depois.
    const ref = objects ? await objects.objectId(c) : undefined;
    if (ref) {
      refs[i] = ref;
      values.push(clip(adapter.formatElement(c)));
      continue;
    }
    const constant = objects ? await objects.enumText(c) : undefined;
    if (constant !== undefined) {
      values.push(clip(constant));
      continue;
    }
    const unbox = adapter.unbox?.(c);
    if (unbox) {
      const inner = boxedField(await variables(session, c.variablesReference));
      const indirect = !inner && frameId !== undefined ? await indirectText(session, adapter, c, frameId) : undefined;
      values.push(clip(inner ? unbox(inner) : (indirect ?? adapter.formatElement(c))));
    } else {
      const indirect = frameId !== undefined ? await indirectText(session, adapter, c, frameId) : undefined;
      const text = indirect ?? adapter.formatElement(c);
      const blank = (text === '' || text === '{...}') && c.variablesReference > 0 && adapter.shape(c).kind !== 'sequence';
      values.push(clip(blank ? await fieldsText(session, c) : text));
    }
  }
  const array: ArrayVar = { name, values, length, ...(shape.first ? { first: shape.first } : {}) };
  if (refs.some((r) => r !== null)) array.refs = refs;
  if (objects && structs.length > 0) array.fields = fields;
  if (shape.collection === 'list') array.kind = 'list';
  else if (shape.collection === 'set') array.kind = 'set';

  const far = depth > 0 ? ((await objects?.rows?.(Array.from({ length: count }, (_, i) => byIndex[i]))) ?? []) : [];
  if (far.some((row) => row)) {
    array.rows = far.map((row, i) => ({ name: `${name}[${i}]`, values: [], length: 0, ...row }));
    far.forEach((row, i) => row && (values[i] = shortItems(row, row.values.length)));
    return { array, children };
  }

  const rowShapes = byIndex.slice(0, count).map((c) => (c ? adapter.shape(c) : undefined));
  const isMatrix = rowShapes.some((s) => s?.kind === 'sequence') && rowShapes.every((s) => s?.kind === 'sequence' || s?.kind === 'empty-list' || s?.kind === 'null');
  if (depth > 0 && isMatrix) {
    array.rows = [];
    for (let i = 0; i < count; i++) {
      const rowShape = rowShapes[i];
      // Linha vazia ou nula: comum numa lista de adjacência, e não muda que o resto é matriz.
      if (rowShape?.kind !== 'sequence') {
        array.rows.push({ name: `${name}[${i + (array.first ?? 0)}]`, values: [], length: 0 });
        continue;
      }
      // Só as primeiras camadas de um cubo abrem: 50 x 50 x 50 posições travariam o F10.
      const below = i < MAX_LAYERS ? depth - 1 : 0;
      // frameId vai junto: no gdb sem pretty-printers, cada linha de um vector<vector<int>> também é lida por expressões.
      const row = (await readSequence(session, adapter, byIndex[i], `${name}[${i + (array.first ?? 0)}]`, rowShape, max, below, objects, frameId)).array;
      array.rows.push(row);
      // O texto da linha é o dela, não o do debugger ("ArrayList@1452 size=3"): a frase do passo e a tabela usam este.
      array.values[i] = row.rows ? '[…]' : `[${row.values.join(', ')}${row.length > row.values.length ? ', …' : ''}]`;
    }
  }
  return { array, children };
}

/** Maior texto guardado por valor: o histórico guarda todos os passos, e um texto de 5 MB vai junto em cada um. */
const MAX_TEXT = 500;

const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);

/**
 * Texto que o debugger não mostra, lido por uma expressão: std::string no gdb
 * sem pretty-printers. A resposta ('0x5ffb10 "abc"') passa pelo formatElement.
 */
async function indirectText(session: Session, adapter: LanguageAdapter, v: DapVariable, frameId: number): Promise<string | undefined> {
  const expression = adapter.indirectText?.(v);
  if (!expression) return undefined;
  try {
    const res = (await session.customRequest('evaluate', { expression, frameId, context: 'watch' })) as { result?: string };
    return res.result ? adapter.formatElement({ ...v, value: res.result, variablesReference: 0 }) : undefined;
  } catch {
    return undefined;
  }
}

/** Struct sem texto no debugger (C e C++): os primeiros campos, para a célula não ficar em branco. */
async function fieldsText(session: Session, v: DapVariable): Promise<string> {
  const fields = await variables(session, v.variablesReference);
  const shown = fields.slice(0, MAX_CELL_FIELDS).map((f) => `${f.name}: ${f.value}`);
  return `{${shown.join(', ')}${fields.length > MAX_CELL_FIELDS ? ', …' : ''}}`;
}

/** Matriz numa fileira só ("[0, 0]", "[0, 1]"...): cada linha é um trecho dela. */
async function readGrid(session: Session, adapter: LanguageAdapter, v: DapVariable, name: string, grid: { rows: number; cols: number }, max: number): Promise<ArrayVar> {
  const rows: ArrayVar[] = [];
  const want = Math.min(grid.cols, max);
  for (let i = 0; i < Math.min(grid.rows, max); i++) {
    // O vsdbg responde no máximo 25 posições por vez e junta outro filho à página: só valem as "[i, j]".
    const values: string[] = [];
    while (values.length < want) {
      const page = await variables(session, v.variablesReference, { filter: 'indexed', start: i * grid.cols + values.length, count: want - values.length });
      const cells = page.filter((c) => /^\[\d+, \d+\]$/.test(c.name));
      if (cells.length === 0) break;
      values.push(...cells.slice(0, want - values.length).map((c) => adapter.formatElement(c)));
    }
    rows.push({ name: `${name}[${i}]`, values, length: grid.cols });
  }
  return { name, values: rows.map(() => ''), length: grid.rows, rows };
}

/** Primeiras posições de uma coleção. O vsdbg responde menos do que foi pedido: continua de onde parou. */
async function readPages(session: Session, adapter: LanguageAdapter, reference: number, count: number): Promise<DapVariable[]> {
  const children = await variables(session, reference, { filter: 'indexed', start: 0, count });
  const seen = new Set(children.map((c) => adapter.elementIndex(c.name)).filter((i) => i !== undefined));
  while (seen.size > 0 && seen.size < count) {
    const page = await variables(session, reference, { filter: 'indexed', start: seen.size, count: count - seen.size });
    const fresh = page.filter((c) => {
      const i = adapter.elementIndex(c.name);
      return i !== undefined && !seen.has(i);
    });
    if (fresh.length === 0) break;
    for (const c of fresh) seen.add(adapter.elementIndex(c.name) as number);
    children.push(...fresh);
  }
  return children;
}

/** Camadas abertas de uma matriz de três dimensões. */
export const MAX_LAYERS = 8;

/** O que o debugger escreve no lugar do valor quando o endereço não é de nada. */
const UNREADABLE = /^(?:$|<error|Cannot access memory)/;

/** Coleção lida por expressões: pede o tamanho e depois os itens. */
async function readIndirect(
  session: Session,
  indirect: IndirectSequence,
  max: number,
  frameId: number,
): Promise<{ children: DapVariable[]; length: number }> {
  // O tamanho que já é um número não precisa de pergunta.
  const size = /^\d+$/.test(indirect.length) ? { result: indirect.length } : ((await session.customRequest('evaluate', { expression: indirect.length, frameId, context: 'watch' })) as { result?: string });
  const length = Number(size.result);
  if (!Number.isInteger(length) || length <= 0) return { children: [], length: 0 };
  const count = Math.min(length, max);
  if (indirect.bits) return { children: await readBits(session, indirect, count, frameId), length };
  const items = (await session.customRequest('evaluate', { expression: indirect.items(count), frameId, context: 'watch' })) as { variablesReference?: number };
  return { children: items.variablesReference ? await variables(session, items.variablesReference) : [], length };
}

/** Itens de um std::vector<bool>: as palavras de máquina, e o bit i de cada uma, do menos significativo. */
async function readBits(session: Session, indirect: IndirectSequence, count: number, frameId: number): Promise<DapVariable[]> {
  const size = (await session.customRequest('evaluate', { expression: indirect.bits?.width, frameId, context: 'watch' })) as { result?: string };
  const width = Number(size.result) * 8;
  if (!Number.isInteger(width) || width <= 0) return [];
  const res = (await session.customRequest('evaluate', { expression: indirect.items(Math.ceil(count / width)), frameId, context: 'watch' })) as { variablesReference?: number };
  const words = res.variablesReference ? await variables(session, res.variablesReference) : [];
  const out: DapVariable[] = [];
  for (let i = 0; i < count; i++) {
    const word = words[Math.floor(i / width)];
    if (!word || !/^(?:0x[0-9a-f]+|\d+)$/i.test(word.value)) break;
    const bit = (BigInt(word.value) >> BigInt(i % width)) & 1n;
    out.push({ name: `[${i}]`, value: bit === 1n ? 'true' : 'false', type: 'bool', variablesReference: 0 });
  }
  return out;
}

/** O item de verdade, dentro do embrulho do debugger. Texto que já é o valor (5, "x", null) não precisa abrir. */
async function unwrapped(session: Session, adapter: LanguageAdapter, c: DapVariable, text: string): Promise<DapVariable | undefined> {
  if (!adapter.wrappedItem?.(c) || LITERAL.test(text)) return undefined;
  return (await variables(session, c.variablesReference).catch(() => [])).find((k) => k.name === 'value');
}

/**
 * Entradas de um dicionário. O Map do JavaScript guarda as entradas num
 * filho "[[Entries]]"; coleções grandes podem vir em grupos "[0..99]".
 */
async function readMap(session: Session, adapter: LanguageAdapter, v: DapVariable, max: number): Promise<{ entries: MapVar['entries']; size?: number }> {
  if (v.variablesReference <= 0 || !adapter.mapEntry) return { entries: [] };
  let children = await firstChildren(session, v, max);
  const size = adapter.reportedSize?.(children);
  const inner = children.find((c) => c.name === '[[Entries]]') ?? children.find((c) => isRangeGroup(c.name));
  if (inner) children = await variables(session, inner.variablesReference);
  const entries: MapVar['entries'] = [];
  for (const c of children) {
    const raw = adapter.mapEntry(c);
    if (!raw) continue;
    const inner = entries.length < MAX_LIST_ENTRIES ? await unwrapped(session, adapter, c, raw.value) : undefined;
    const e = { key: clip(raw.key), value: clip(inner ? adapter.formatElement(inner) : raw.value) };
    const items = entries.length < MAX_LIST_ENTRIES ? await entryList(session, adapter, inner ?? c, e.value, max) : undefined;
    entries.push(items ? { ...e, value: `[${items.join(', ')}]`, items } : e);
    if (entries.length >= max) break;
  }
  return { entries, size };
}

/** Mensagem do erro capturado: no valor (Python, JavaScript) ou num campo do objeto (Java). */
async function caughtMessage(
  session: Session,
  v: DapVariable,
  error: { message?: string; messageField?: string; messageCall?: string },
  frameId: number,
): Promise<{ message?: string }> {
  if (error.message !== undefined) return { message: error.message };
  if (!error.messageField) return {};
  let fields = await variables(session, v.variablesReference);
  // Variável "lazy" do Java: o primeiro nível é o próprio objeto; os campos vêm no seguinte.
  if (!fields.some((f) => f.name === error.messageField) && fields.length === 1 && fields[0].variablesReference > 0) {
    fields = await variables(session, fields[0].variablesReference);
  }
  const field = fields.find((f) => f.name === error.messageField);
  if (field && field.value !== 'null') return { message: field.value.replace(/^"(.*)"$/s, '$1') };
  if (!error.messageCall) return {};
  // Último recurso: perguntar ao programa. getMessage() só lê.
  try {
    const res = (await session.customRequest('evaluate', { expression: `${v.evaluateName ?? v.name}.${error.messageCall}`, frameId, context: 'watch' })) as { result?: string };
    return res.result && res.result !== 'null' ? { message: res.result.replace(/^"(.*)"$/s, '$1') } : {};
  } catch {
    return {};
  }
}

/** Entradas cujo valor é lista são abertas até aqui: é o que um grafo (cidade e vizinhas) precisa. */
const MAX_LIST_ENTRIES = 20;

/**
 * Itens da lista guardada numa entrada. No JavaScript e no Python a própria
 * entrada é a lista; no Java a entrada é um nó com "key" e "value", e a lista
 * está em "value" ('"A":ImmutableCollections$List12@38' não mostra os itens).
 * No C# a entrada é um KeyValuePair, e a lista está em "Value"
 * ('{[k, System.Collections.Generic.List`1[System.Int32]]}').
 */
async function entryList(session: Session, adapter: LanguageAdapter, c: DapVariable, value: string, max: number): Promise<string[] | undefined> {
  let list: DapVariable | undefined;
  if (adapter.shape(c).kind === 'sequence') list = c;
  else if (c.variablesReference > 0 && (/@\d+$/.test(value) || /`\d+\[/.test(c.value))) {
    const inner = (await variables(session, c.variablesReference)).find((k) => k.name === 'value' || k.name === 'Value');
    const kind = inner ? adapter.shape(inner).kind : undefined;
    if (kind === 'empty-list') return [];
    if (inner && kind === 'sequence') list = inner;
  }
  const shape = list ? adapter.shape(list) : undefined;
  if (!list || shape?.kind !== 'sequence') return undefined;
  return (await readSequence(session, adapter, list, '', shape, max, 0)).array.values;
}

/**
 * Filhos de um Map ou Set que o debugger pagina (indexedVariables): só as
 * primeiras posições. Sem filtro, o js-debug devolve todos os itens, e um Map
 * de 50 mil levava de 3 a 4 s por passo. Coleção pequena segue como antes.
 */
async function firstChildren(session: Session, v: DapVariable, max: number): Promise<DapVariable[]> {
  if ((v.indexedVariables ?? 0) > max) {
    try {
      const page = await variables(session, v.variablesReference, { filter: 'indexed', start: 0, count: max });
      if (page.length > 0) return page;
    } catch {
      // Debugger sem paginação: pede tudo, logo abaixo.
    }
  }
  return variables(session, v.variablesReference);
}

async function variables(session: Session, variablesReference: number, extra: object = {}): Promise<DapVariable[]> {
  if (variablesReference <= 0) return [];
  const res = (await session.customRequest('variables', { variablesReference, ...extra })) as {
    variables?: DapVariable[];
  };
  return res.variables ?? [];
}

/** Posições que guardam objetos mostram o valor principal do objeto ("Ana"), não "Turma$Aluno@30". */
function labelObjectCells(arrays: ArrayVar[], heap: HeapObject[]): void {
  const byId = new Map(heap.map((o) => [o.id, o]));
  for (const a of arrays.flatMap((x) => [x, ...(x.rows ?? [])])) {
    a.refs?.forEach((id, i) => {
      const obj = id ? byId.get(id) : undefined;
      if (obj) a.values[i] = nodeValue(obj);
    });
  }
}
