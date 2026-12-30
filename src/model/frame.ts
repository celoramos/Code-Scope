import { checkExercise, type ExerciseView } from './annotations';
import { callChanges, describeCalls, filterSwaps, returnNote, toldCalls, type CallChange } from './calls';
import { callerBefore, lastHere } from './callerLine';
import { buildCallTree, type CallTree } from './callTree';
import { stepDetails } from './details';
import { mayGoBack } from './detour';
import { changedCells, diff, type Change } from './diff';
import { explain, missingNote, nothingShown, unreadNote } from './explain';
import { explainCondition, storesNote } from './condition';
import { explainError, explainFault, explainHandled, type ErrorView } from './errors';
import { explainFlow } from './flow';
import { ranNote } from './ran';
import { algorithmStats, arrayFocus, countSteps, rangeNote, type AlgorithmStats, type ArrayFocus } from './focus';
import { freedNote } from './freed';
import { aliasNotes, arrayAliases, explainHeap, heapDelta, heapView, type HeapDelta, type HeapView } from './heap';
import { MESSAGES, type Language } from './messages';
import type { Step } from './history';
import { addressArrows, arrowsFor, matrixAxesFor, VALUE_NAMES, type Arrow, type MatrixAxes } from './pointers';
import { sameThread } from './sameThread';
import type { Comparison } from './session';
import type { Snapshot } from './snapshot';
import { graphNotes, graphViews, type GraphView } from './graph';
import { numberNotes } from './numbers';
import { priorityNames, priorityNotes } from './priority';
import { mutationNotes } from './mutation';
import { setNotes } from './sets';
import { samenessNotes } from './sameness';
import { inputNote } from './input';
import { variableKinds, type VarKind } from './kinds';
import { outputView, type OutputView } from './output';
import { variableNames } from './declared';
import { loopsAt, type LoopRounds } from './loops';
import { answers, questionFor, type Question } from './predict';
import { scopeNotes, shadowChanges, shadows } from './scope';
import { isThrough } from './through';
import { traceTable, type TraceTable } from './trace';

/** Tudo que o painel precisa para desenhar um passo. */
export interface Frame {
  snapshot: Snapshot;
  /**
   * A linha que rodou para chegar aqui: a parada anterior. O snapshot aponta
   * para a próxima linha, que ainda não executou.
   */
  executed?: { line: number; code?: string };
  /** O que mudou em relação ao passo anterior; guia as animações. */
  changes: Change[];
  /** Chamadas que começaram ou terminaram neste passo. */
  calls: CallChange[];
  /** Número, texto, verdadeiro ou falso...: o tipo de cada variável simples. */
  kinds: Record<string, VarKind>;
  /** A tela do programa até este passo; sem nada escrito, não existe. */
  output?: OutputView;
  /** Função do arquivo que a próxima linha chama: o painel oferece entrar. */
  enters?: string;
  /** O programa terminou a partir deste passo. */
  finished?: true;
  /** Variáveis que escondem outra de mesmo nome, com o valor da escondida. */
  shadows: Record<string, string>;
  /** Dicionários que são grafos (lista de adjacência), com o estado da busca. */
  graphs: GraphView[];
  /** Modo de adivinhar: o que perguntar antes da próxima linha rodar. */
  prediction?: Question;
  /** Laços que acabaram neste passo, para conferir o palpite das voltas. */
  loopsEnded: LoopRounds[];
  /** As frases da explicação que dizem o que a condição vai dar: o painel as segura até o palpite. */
  conditionNotes: string[];
  /** Valor de cada variável e posição neste passo, para conferir o palpite do passo anterior. */
  answers: Record<string, string>;
  /** Árvore de todas as chamadas, quando a recursão se divide (fib). */
  callTree?: CallTree;
  /** Posições comparadas e intervalo da busca, por array. */
  focus: Record<string, ArrayFocus>;
  /** Comparações entre posições e trocas desde o começo. */
  stats: AlgorithmStats;
  /** Objetos prontos para desenhar: listas ligadas, árvores e cartões. */
  heap: HeapView;
  /** Objetos novos e campos alterados neste passo, para destacar. */
  heapDelta: HeapDelta;
  /** Setas por nome de array (vazio para matrizes). */
  arrows: Record<string, Arrow[]>;
  /** Linha e coluna apontadas em cada matriz, lidas do código. */
  axes: Record<string, MatrixAxes>;
  /** Frases do modo iniciante; vazio quando o modo está desligado. */
  explanation: string[];
  /** Erro que parou o programa neste passo, já explicado. */
  error?: ErrorView;
  /** Notas do professor na linha parada. */
  notes: string[];
  /** Nível detalhado: linhas e mudanças escritas como estado da memória. */
  details: string[];
  /** Exercício do arquivo, conferido até este passo. */
  exercise?: ExerciseView;
  /** Esta sessão ao lado de uma sessão salva. */
  compare?: Comparison;
  /** Teste de mesa até este passo. */
  trace: TraceTable;
  /** Posição no histórico, a partir de 1. */
  step: number;
  total: number;
}

export interface FrameOptions {
  /** Nomes de inteiros que guardam valor e não viram seta. */
  valueNames: ReadonlySet<string>;
  beginnerMode: boolean;
  /** Idioma das frases do modo iniciante. */
  language: Language;
}

export const DEFAULT_FRAME_OPTIONS: FrameOptions = { valueNames: VALUE_NAMES, beginnerMode: true, language: 'pt' };

/**
 * O quadro do passo. Se ele, ou um de antes, estiver estragado (uma sessão salva mexida à mão, um defeito do painel),
 * vem só a linha, com o motivo em failure: a pessoa continua sabendo onde está e pode andar para os outros.
 */
export function frameOrLine(step: Step, options: FrameOptions): { frame: Frame; failure?: unknown } {
  try {
    return { frame: makeFrame(step, options) };
  } catch (failure) {
    const snapshot: Snapshot = { line: step.snapshot.line, file: step.snapshot.file, arrays: [], pointers: [] };
    const frame = makeFrame({ snapshot, past: [snapshot], index: step.index, total: step.total }, options);
    return { frame: { ...frame, explanation: options.beginnerMode ? [MESSAGES[options.language].firstStop(snapshot.line)] : [] }, failure };
  }
}

export function makeFrame(step: Step, options: FrameOptions = DEFAULT_FRAME_OPTIONS): Frame {
  const { snapshot, prev, older } = step;
  const own = sameThread(step.past);
  // O debugger parou em outra thread: o passo anterior não é desta.
  const elsewhere = own.length < step.past.length && step.past.at(-2)?.thread !== snapshot.thread;
  const arrows: Record<string, Arrow[]> = {};
  const axes: Record<string, MatrixAxes> = {};
  for (const arr of snapshot.arrays) {
    if (arr.rows) {
      arrows[arr.name] = [];
      axes[arr.name] = matrixAxesFor(arr, snapshot.pointers, [snapshot.code, prev?.code, older?.code]);
    } else if (arr.kind === 'stack' || arr.kind === 'queue' || arr.kind === 'deque' || arr.kind === 'heap') {
      // Pilha e fila não têm índice para o aluno: as pontas ganham etiquetas no painel.
      arrows[arr.name] = [];
    } else {
      arrows[arr.name] = [...arrowsFor(arr, snapshot.pointers, options.valueNames, snapshot.indexNames), ...addressArrows(arr, snapshot.scalars)];
    }
  }
  const calls = toldCalls(callChanges(prev, snapshot));
  // Entrar ou sair de uma função troca todas as variáveis de uma vez: comparar as
  // de uma função com as de outra diria que tudo "saiu de escopo". O passo vira só
  // a chamada, e as variáveis da função nova aparecem como estão.
  const switched = calls.length > 0 || filterSwaps(prev, snapshot);
  const changes = switched ? [] : diff(prev, snapshot, older);
  const { detour } = snapshot;
  /** O programa não saiu do lugar: a condição e o resto da linha já foram contados. */
  const still = detour !== undefined && detour.kind !== 'back';
  // F10 que cai num breakpoint na linha de baixo é só mais um passo.
  const jumped = Boolean(snapshot.jumped && prev && snapshot.line !== prev.line + 1);
  // Passos que o painel não leu: a linha anterior não é a que acabou de rodar.
  const skipped = prev ? (snapshot.skipped ?? 0) : 0;
  const executed = prev && prev.file === snapshot.file && !jumped && skipped === 0 && !detour ? { line: prev.line, code: prev.code } : undefined;
  const { fault } = snapshot;
  const error = explainError(snapshot, options.language) ?? (switched && !fault ? undefined : explainHandled(prev, snapshot, options.language));
  const arrival = explainFault(prev, snapshot, error !== undefined, options.language);
  /** A linha de antes não terminou. */
  const broke = snapshot.exception !== undefined || (fault !== undefined && !fault.stays);
  // No gdb, a linha da chamada termina no mesmo passo em que a função.
  const caller = switched && !broke ? callerBefore(own, snapshot, calls) : undefined;
  const lineChanges = caller ? diff(caller, snapshot) : changes;
  let explanation: string[] = [];
  if (options.beginnerMode && switched) {
    const line = caller && explainLine({ prev: caller, snapshot, changes: lineChanges, executed: { line: caller.line, code: caller.code }, notes: [], ran: () => '' }, options.language);
    explanation = [...describeCalls(calls, snapshot, options.language), ...arrival, ...(line ?? []).filter((text) => text !== '')];
  } else if (options.beginnerMode) {
    const note = [...(skipped > 0 ? [MESSAGES[options.language].skipped(skipped)] : jumped ? [MESSAGES[options.language].jumped(snapshot.line)] : []), ...arrival];
    const ran = () => {
      if (still || broke) return '';
      if (detour) return MESSAGES[options.language].ranPart(snapshot.line);
      if (prev?.detour?.kind === 'back' && !mayGoBack(prev, snapshot)) return MESSAGES[options.language].lineDone(prev.line);
      if (prev?.detour) return nothingShown(snapshot, options.language);
      if (!prev) return MESSAGES[options.language].firstStop(snapshot.line, variableNames(snapshot).filter((n) => !isThrough(n)));
      return (executed && ranNote(prev, snapshot, older, options.language)) ?? nothingShown(snapshot, options.language);
    };
    const place = still ? { ...snapshot, code: undefined, condition: undefined, block: undefined } : snapshot;
    explanation = explainLine({ prev, snapshot: place, changes, executed: broke ? undefined : executed, error, notes: note, ran }, options.language).filter((text) => text !== '');
  }
  if (options.beginnerMode && still) explanation.push(detour.kind === 'end' ? MESSAGES[options.language].leaving : MESSAGES[options.language].detour(detour.at));
  // Na chamada e na primeira parada, a frase do passo não passa por explainLine com as notas.
  if (options.beginnerMode && !error && (switched ? !caller : !prev)) {
    const here = lastHere(own);
    explanation.push(...[here && freedNote(here, snapshot, options.language), ...aliasNotes(here, snapshot, options.language), unreadNote(here, snapshot, options.language), missingNote(snapshot, options.language)].filter(isText));
  }
  if (options.beginnerMode && elsewhere) explanation.unshift(MESSAGES[options.language].elsewhere);
  if (options.beginnerMode && snapshot.finished) explanation.push(MESSAGES[options.language].finished(snapshot.line));
  return {
    snapshot,
    executed,
    changes,
    calls,
    heap: heapView(snapshot),
    focus: arrayFocus(snapshot),
    callTree: buildCallTree(own),
    prediction: still ? undefined : questionFor(own),
    loopsEnded: loopsAt(own).ended,
    conditionNotes: explainCondition(snapshot.condition, options.language),
    answers: elsewhere || still ? {} : answers(snapshot),
    graphs: graphViews(snapshot),
    kinds: variableKinds(snapshot),
    output: outputView(step.past),
    enters: snapshot.finished ? undefined : snapshot.enters,
    ...(snapshot.finished ? { finished: true as const } : {}),
    shadows: shadows(snapshot),
    stats: algorithmStats(step.counts ?? countSteps(step.past)),
    heapDelta: switched ? { added: [], fields: {} } : heapDelta(prev, snapshot),
    arrows,
    axes,
    explanation,
    error,
    notes: snapshot.notes ?? [],
    details: stepDetails(lineChanges, snapshot, executed?.line, options.language),
    exercise: checkExercise(snapshot.exercise, step.past, step.index - step.past.length + 1),
    trace: traceTable(step.past, step.index - step.past.length + 1),
    step: step.index,
    total: step.total,
  };
}

interface Line {
  prev?: Snapshot;
  snapshot: Snapshot;
  changes: Change[];
  /** A linha que rodou, quando o painel sabe qual foi. */
  executed?: Frame['executed'];
  error?: ErrorView;
  /** O que dizer antes de tudo. */
  notes: string[];
  /** O que dizer quando nada mudou. */
  ran: () => string | undefined;
}

/** O que a linha que rodou mudou, o caminho que o programa tomou e o que a próxima vai testar. */
function explainLine({ prev, snapshot, changes, executed, error, notes, ran }: Line, language: Language): string[] {
  const heapNotes = prev
    ? [freedNote(prev, snapshot, language), ...explainHeap(prev, snapshot, language, changedCells(changes)), ...scopeNotes(prev, snapshot, language), ...numberNotes(prev, snapshot, language), ...mutationNotes(prev, snapshot, language), ...setNotes(prev, snapshot, language), ...graphNotes(prev, snapshot, language), ...priorityNotes(prev, snapshot, language)].filter(isText)
    : [];
  // Dois nomes para o mesmo array: as mudanças aparecem nos dois, mas basta contar uma vez.
  const extraNames = new Set([...arrayAliases(snapshot).values()].flatMap((names) => names.slice(1)));
  // A total de dentro começando (ou deixando) de existir não é a total mudando de valor.
  const shadowFlip = shadowChanges(prev, snapshot);
  // No heap, uma entrada mexe em várias posições: quem conta é priorityNotes.
  const heaps = priorityNames(prev, snapshot);
  const told = changes.filter(
    (c) =>
      !('array' in c && extraNames.has(c.array)) &&
      !('array' in c && c.kind !== 'array-added' && heaps.has(c.array)) &&
      !((c.kind === 'scalar' || c.kind === 'pointer') && shadowFlip.has(c.name)),
  );
  // No erro, "nada mudou" só atrapalha: o cartão do erro é o que importa.
  if (error && told.length === 0 && heapNotes.length === 0) return [];
  return explain(
    told,
    prev === undefined,
    [
      ...notes,
      ...heapNotes,
      peekNote(executed?.code, snapshot, changes, language),
      executed && inputNote(prev, snapshot, language),
      returnNote(snapshot, prev, language),
      explainFlow(executed && { ...executed, block: prev?.block, here: prev?.here, breaks: prev?.breaks, condition: prev?.condition }, snapshot, language),
      rangeNote(prev, snapshot, language),
      ...explainCondition(snapshot.condition, language),
      storesNote(snapshot.code, snapshot.file, language),
      ...samenessNotes(snapshot, language),
      prev && !error ? unreadNote(prev, snapshot, language) : undefined,
      prev && !error ? missingNote(snapshot, language) : undefined,
    ].filter(isText),
    language,
    ran,
  );
}

/**
 * peek() não muda nada, então o diff não vê. Mas é justamente o que o aluno
 * precisa entender: olhar a ponta não tira o item de lá.
 */
export function peekNote(
  code: string | undefined,
  snapshot: Snapshot,
  changes: Change[],
  language: Language = 'pt',
): string | undefined {
  const m = code && /(?<![\p{L}\p{N}_$])([\p{L}_$][\p{L}\p{N}_$]*)\s*\.\s*peek\s*\(/u.exec(code);
  if (!m) return undefined;
  const arr = snapshot.arrays.find((a) => a.name === m[1]);
  if (!arr || (arr.kind !== 'stack' && arr.kind !== 'queue')) return undefined;
  if (changes.some((c) => 'array' in c && c.array === arr.name)) return undefined;
  const value = arr.kind === 'stack' ? arr.values.at(-1) : arr.values[0];
  if (value === undefined) return undefined;
  const msg = MESSAGES[language];
  return arr.kind === 'stack' ? msg.peekStack(arr.name, value) : msg.peekQueue(arr.name, value);
}

function isText(s: string | undefined): s is string {
  return s !== undefined;
}
