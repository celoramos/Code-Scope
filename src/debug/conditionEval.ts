import { combine, isSafe, substitute, type ConditionInfo, type ConditionPart, type ParsedCondition } from '../model/condition';
import { afterAhead, replaceNames, type Ahead, type Assignment } from '../model/forHeader';
import { usesName } from '../model/names';
import type { Snapshot } from '../model/snapshot';

/** O começo ou o passo do for, que rodam nesta linha antes da condição. */
export interface HeaderRun extends Omit<Ahead, 'vars'> {
  vars: Assignment[];
}
import type { LanguageAdapter } from './adapters/adapter';
import type { Session } from './dapCollector';

/** O que muda de uma linguagem para outra na hora de perguntar. */
export interface Asking {
  constants?: ReadonlyMap<string, string>;
  truth?: LanguageAdapter['truth'];
  truthy?: LanguageAdapter['truthy'];
}

/** O valor já é verdadeiro ou falso: comparação, negação. O que está entre parênteses e colchetes não conta. */
const IS_BOOLEAN = /^(?:!|not\b)|[<>]|[=!]=|(?<![\p{L}\p{N}_$])(?:in|is|instanceof)(?![\p{L}\p{N}_$])/u;

function isBoolean(expression: string): boolean {
  let bare = expression;
  for (let before = ''; before !== bare; ) [before, bare] = [bare, bare.replace(/\([^()[\]]*\)|\[[^()[\]]*\]/g, ' ')];
  return IS_BOOLEAN.test(bare.trim());
}

/** Gerador ou iterador do Python: procurar um item dentro dele gasta os que vêm antes. */
const SPENT = /^<(?:generator|coroutine|async_generator|map|filter|zip|enumerate|\w*_?iterator|\w*iterator)\b/;

/** A pergunta gastaria um iterador do programa: "3 in g", "max(g) > 3". */
function spends(expression: string, s: Snapshot): boolean {
  if (!/(?<![\p{L}\p{N}_$])in(?![\p{L}\p{N}_$])|\(/u.test(expression)) return false;
  return (s.scalars ?? []).some((v) => SPENT.test(v.value) && usesName(expression, v.name));
}

/**
 * Avalia cada parte da condição no próprio programa, da esquerda para a
 * direita, como a linguagem faria: com && (and), uma parte falsa decide o
 * grupo e as seguintes nem rodam; com || (or), um grupo verdadeiro decide
 * tudo. Isso evita perguntar arr[i] quando i < n já deu falso, que daria erro.
 */
export async function evaluateCondition(
  session: Session,
  frameId: number,
  parsed: ParsedCondition,
  snapshot: Snapshot,
  run?: HeaderRun,
  { constants = new Map(), truth, truthy }: Asking = {},
): Promise<ConditionInfo> {
  // Os valores que o começo ou o passo vão deixar: quem faz a conta é o programa, com os tipos dele.
  const ahead: Ahead | undefined = run && { ...run, vars: [] };
  for (const { name, expr } of run?.vars ?? []) {
    const value = await evalNumber(session, frameId, replaceNames(expr, constants));
    ahead?.vars.push({ name, ...(value !== undefined ? { value } : {}) });
  }
  const names = new Map([...constants, ...(run?.vars ?? []).map((v): [string, string] => [v.name, replaceNames(v.expr, constants)])]);
  const now = ahead ? afterAhead(snapshot, ahead) : snapshot;
  // v < N aparece como 0 < 4.
  const numbers = [...constants].filter(([name, value]) => /^\d/.test(value) && !WORDS.has(name)).map(([name, value]) => ({ name, value }));
  const then = numbers.length > 0 ? { ...now, scalars: [...(now.scalars ?? []), ...numbers] } : now;
  const parts: ConditionPart[] = [];
  const values: (boolean | undefined)[] = [];
  let groupFailed = false;
  let groupUnknown = false;
  let decided = false;

  for (const [k, text] of parsed.parts.entries()) {
    const op = parsed.ops[k - 1];
    if (op === '||') {
      // Fim de um grupo de &&: se ele deu verdadeiro, a condição inteira já é verdadeira.
      if (!groupFailed && !groupUnknown) decided = true;
      groupFailed = false;
      groupUnknown = false;
    }
    const part: ConditionPart = { text };
    const shown = substitute(text, then);
    if (shown) part.values = shown;
    if (decided || groupFailed) {
      part.skipped = true;
      values.push(undefined);
      parts.push(part);
      continue;
    }
    const expression = replaceNames(text, names);
    const value = isSafe(text) && !spends(text, snapshot) ? await evalBoolean(session, frameId, truthy && !isBoolean(expression) ? truthy(expression) : expression, truth) : undefined;
    if (value !== undefined) part.value = value;
    if (value === false) groupFailed = true;
    if (value === undefined) groupUnknown = true;
    values.push(value);
    parts.push(part);
  }

  const result = combine(values, parsed.ops);
  return {
    keyword: parsed.keyword,
    line: snapshot.line,
    text: parsed.text,
    parts,
    ops: parsed.ops,
    ...(result !== undefined ? { result } : {}),
    ...(ahead ? { ahead } : {}),
  };
}

/** Constantes que todo aluno lê melhor pelo nome. */
const WORDS = new Set(['NULL', 'nullptr', 'true', 'false']);

/** Um número do programa; texto, objeto ou erro ficam sem valor, e a frase não diz qual é. */
async function evalNumber(session: Session, frameId: number, expression: string): Promise<string | undefined> {
  try {
    const res = (await session.customRequest('evaluate', { expression, frameId, context: 'watch' })) as { result?: string };
    return /^-?\d+(?:\.\d+)?$/.test(res.result ?? '') ? res.result : undefined;
  } catch {
    return undefined;
  }
}

/** true/false do programa; qualquer outra resposta (ou erro) fica sem valor. */
async function evalBoolean(session: Session, frameId: number, expression: string, truth?: Asking['truth']): Promise<boolean | undefined> {
  try {
    const res = (await session.customRequest('evaluate', { expression, frameId, context: 'watch' })) as { result?: string };
    if (res.result === 'true' || res.result === 'True') return true;
    if (res.result === 'false' || res.result === 'False') return false;
    return res.result === undefined ? undefined : truth?.(res.result);
  } catch {
    return undefined;
  }
}
