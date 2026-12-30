import { indexAccesses } from './indexExpr';
import { MESSAGES, type CatchWord, type ErrorKindName, type Language } from './messages';
import type { ExceptionInfo, Snapshot } from './snapshot';

/**
 * Explica o erro que parou o programa. A mensagem do debugger é escrita para
 * quem já programa ("Index 3 out of bounds for length 3"); aqui ela vira o
 * que aconteceu, com os nomes do código do aluno, e uma dica de onde olhar.
 */

export type ErrorKind = ErrorKindName;

export interface ErrorView {
  type: string;
  message: string;
  kind: ErrorKind;
  title: string;
  sentences: string[];
  /** Erro tratado por um catch: o programa continua. */
  handled?: boolean;
  /** Posição que o código tentou usar e não existe: o painel desenha uma caixa fantasma. */
  missing?: { array: string; index: number };
}

const RULES: [ErrorKind, RegExp][] = [
  ['index', /IndexOutOfBounds|IndexError|index out of range|out of bounds|Not in (?:inclusive )?range|Undefined array key -?\d/i],
  ['recursion', /StackOverflow|RecursionError|Maximum call stack|stack level too deep|stack overflow|overflowed its stack/i],
  ['zero', /ArithmeticException|by ?zero|ZeroDivision|'n(?:\/\/|%%)0'/i],
  ['null', /NullPointer|Cannot read propert|Cannot set propert|of undefined|of null|NoneType|undefined is not|null is not|\bnil value\b|for nil\b|null value|(?:on|for) null\b|`None` value/i],
  ['key', /KeyError|Undefined array key ["']/],
  ['format', /NumberFormat|invalid literal for int|could not convert string|invalid value for (?:Integer|Float)|FormatException|ParseIntError|ParseFloatError/i],
  ['name', /NameError|ReferenceError|is not defined|Undefined variable/i],
  ['type', /ClassCast|TypeError|attempt to (?:compare|call|concatenate|perform arithmetic)/],
];

/** Linguagens em que ler uma posição que não existe devolve um vazio, sem erro. */
const QUIET: [RegExp, string, string][] = [
  [/\.[cm]?[jt]sx?$/i, 'JavaScript', 'undefined'],
  [/\.lua$/i, 'Lua', 'nil'],
  [/\.rb$/i, 'Ruby', 'nil'],
  [/\.php$/i, 'PHP', 'null'],
];

export function classifyError(ex: ExceptionInfo): ErrorKind {
  const text = `${ex.type} ${ex.message}`;
  return RULES.find(([, re]) => re.test(text))?.[0] ?? 'other';
}

const catchWord = (file: string): CatchWord => (/\.pyw?$/i.test(file) ? 'except' : /\.rb$/i.test(file) ? 'rescue' : 'catch');

/** A função em que o programa está. Vazio: ela não tem nome. */
function homeOf({ calls }: Snapshot): string {
  const top = calls?.at(-1);
  return top && !top.program && !top.kind ? top.name : '';
}

/** O erro tirou chamadas da pilha neste passo. */
const crossed = ({ fault }: Snapshot): boolean => fault?.broke !== undefined || fault?.maybe !== undefined;

/**
 * Erro tratado: o passo em que o programa entrou no catch, e o resto do try
 * não rodou. Sem o caminho do erro (fault), a linha que falhou é a que acabou
 * de rodar.
 */
export function explainHandled(prev: Snapshot | undefined, next: Snapshot, language: Language): ErrorView | undefined {
  const c = next.caught;
  if (!c || !prev) return undefined;
  const was = prev.caught;
  if (was && was.name === c.name && was.type === c.type && was.message === c.message) return undefined;
  const m = MESSAGES[language];
  const kind = classifyError({ type: c.type, message: c.message ?? '' });
  const { line, fn }: { line?: number; fn?: string } = !next.fault ? prev : next.fault.at === 'catch' ? next.fault : {};
  return {
    type: c.type,
    message: c.message ?? '',
    kind,
    title: m.handledTitle(c.type),
    handled: true,
    // "other" diz que o programa parou, e aqui ele continua.
    sentences: [m.handledJump(line, c.name, catchWord(next.file), fn, fn || crossed(next) ? homeOf(next) : undefined), ...(kind === 'other' ? [] : [m.errorKind(kind, c.message ?? '')])],
  };
}

/**
 * Aonde o erro chegou neste passo: o catch que vai tratar, o except que ainda confere se é com ele, o finally que roda
 * no caminho. handled: o cartão do erro já conta a chegada ao catch.
 */
export function explainFault(prev: Snapshot | undefined, next: Snapshot, handled: boolean, language: Language): string[] {
  const { fault } = next;
  if (!fault?.at || fault.stays || (fault.at === 'catch' && handled)) return [];
  const m = MESSAGES[language];
  const word = catchWord(next.file);
  const home = crossed(next) ? homeOf(next) : undefined;
  const checked = prev?.fault?.at === 'check' ? prev.line : undefined;
  /** O except de antes, nesta mesma função, não era para este erro. */
  const refused = fault.still && home === undefined && (fault.at === 'check' || word === 'except') ? checked : undefined;
  const first = checked === undefined && !fault.still && home === undefined;
  const arrival = {
    catch: () => m.faultCaught(word, home),
    check: () => (refused !== undefined ? m.faultChecksNext(next.line) : m.faultChecks(word, next.line, home)),
    finally: () => m.faultFinally(home),
    with: () => m.faultWith(home),
  }[fault.at]();
  return [[...(refused !== undefined ? [m.faultRefused(word, refused)] : first ? [m.faultHere(fault.line, fault.at !== 'with', fault.fn)] : []), arrival].join(' ')];
}

export function explainError(snapshot: Snapshot, language: Language): ErrorView | undefined {
  const ex = snapshot.exception;
  if (!ex) return undefined;
  const m = MESSAGES[language];
  const kind = classifyError(ex);
  const view: ErrorView = { type: ex.type, message: ex.message, kind, title: m.errorTitle(ex.type), sentences: [] };

  // A linha parada tem um arr[expr] fora dos limites? Em JavaScript isso não dá erro de
  // índice: dá undefined, e o erro aparece depois, ao ler um campo desse undefined.
  const lengths = new Map(snapshot.arrays.map((a) => [a.name, a.length]));
  const outside = indexAccesses(snapshot.code, snapshot).find((a) => {
    const n = lengths.get(a.array);
    return a.index !== undefined && n !== undefined && (a.index < 0 || a.index >= n);
  });
  if (outside && outside.index !== undefined && (kind === 'index' || kind === 'null' || kind === 'other')) {
    const length = lengths.get(outside.array) ?? 0;
    // O número que está no código: no Lua, a primeira posição é a 1.
    const start = snapshot.arrays.find((a) => a.name === outside.array)?.first ?? 0;
    const asked = outside.index + start;
    view.missing = { array: outside.array, index: asked };
    view.sentences.push(
      length === 0
        ? m.errorIndexEmpty(outside.array, outside.expr, asked)
        : m.errorIndex(outside.array, outside.expr, asked, length - 1 + start, start),
    );
    const [, quiet, empty] = QUIET.find(([ext]) => ext.test(snapshot.file)) ?? [];
    if (kind === 'null' && quiet && empty) view.sentences.push(m.errorUndefinedFromIndex(outside.array, asked, quiet, empty));
    // Trocar <= por < só conserta o laço que começa em 0.
    if (outside.index >= 0 && start === 0) view.sentences.push(m.errorIndexTip(length));
    return view;
  }

  view.sentences.push(m.errorKind(kind, ex.message));
  return view;
}
