import { callChanges, otherCall, sameFunction, stackSize, type CallChange } from './calls';
import { lastHere, lastStop } from './callerLine';
import { braceFunctions, plainOf, plainPython } from './functionAt';
import { literal, NAME_START } from './names';
import type { CallFrame, Fault, Snapshot } from './snapshot';

/*
 * O caminho de um erro: a linha que falhou, as chamadas que ele interrompeu e aonde ele chegou. O debugger não conta
 * nada disso: a pilha encolhe como numa volta normal, e a parada seguinte já é no catch. O que separa os dois casos é
 * onde uma volta normal teria parado antes, e cada debugger faz isso do seu jeito. É leitura de texto e de paradas:
 * sem certeza, o painel não diz que o erro interrompeu a função.
 */

/** Só nestas o painel sabe onde uma volta normal teria parado. */
export const FAULT_LANGUAGES = ['python', 'java', 'javascript', 'csharp'] as const;
type FaultLanguage = (typeof FAULT_LANGUAGES)[number];

export interface FaultStep {
  prev: Snapshot;
  next: Snapshot;
  past: readonly Snapshot[];
  language: FaultLanguage;
  /** O programa veio do prev até aqui num passo só, sem rodar nada que o painel não viu. */
  walked: boolean;
  /** O debugger é um dos que o painel conhece. Outro, da mesma linguagem, pode não parar na volta da função. */
  known: boolean;
  /** O debugger mostra um erro que ninguém tratou ainda (o $exception do C#). */
  thrown: boolean;
  /** O texto do arquivo em que o programa parou, e o do passo anterior. */
  source: string;
  before: string;
}

interface Clause {
  word: 'catch' | 'finally';
  /** Fim do corpo do try. */
  tried: number;
  /** Posições no texto: onde a palavra está, e onde o corpo começa e acaba. */
  at: number;
  from: number;
  to: number;
}

interface Try {
  from: number;
  to: number;
  clauses: Clause[];
}

/** Espaço entre a chave que fecha e a palavra catch. */
const MAX_GAP = 200;

const count = (text: string, ch: string) => text.split(ch).length - 1;

type Left = Extract<CallChange, { kind: 'return' }>;

/** O texto de um arquivo, com os try dele. */
class Places {
  readonly tries: Try[];
  private readonly lines: string[];
  private readonly starts: number[];
  private readonly text: string;

  constructor(
    readonly source: string,
    readonly python: boolean,
  ) {
    this.lines = python ? plainPython(source.split(/\r?\n/)) : plainOf(source);
    this.starts = [0];
    for (const l of this.lines) this.starts.push((this.starts.at(-1) as number) + l.length + 1);
    this.text = this.lines.join('\n');
    this.tries = python ? this.pythonTries() : this.braceTries();
  }

  /** O texto de uma linha, sem os textos e os comentários. */
  code(line: number): string {
    return this.lines[line - 1] ?? '';
  }

  /** Sem a coluna, "} catch (E e) {" é a linha do catch, e não a do fim do try. */
  position(line: number, column?: number): number {
    const code = this.code(line);
    return this.starts[Math.min(line, this.starts.length) - 1] + (column ?? /^\s*\}?\s*(?=(?:catch|finally)\b)/.exec(code)?.[0].length ?? Math.max(0, code.search(/\S/)));
  }

  /** Os try da função em que a posição está, e não os de quem está em volta dela. */
  private around(pos: number): Try[] {
    const near = this.tries.filter((t) => t.from <= pos && pos <= (t.clauses.at(-1)?.to ?? t.to));
    if (near.length === 0) return near;
    const start = this.python ? this.pythonFunction(pos) : this.braceFunction(pos);
    return near.filter((t) => t.from > start);
  }

  private braceFunction(pos: number): number {
    const bodies = braceFunctions(this.source).map((f) => ({ from: this.position(f.open, f.from), to: this.position(f.end, f.to) }));
    return Math.max(-1, ...bodies.filter((f) => f.from < pos && pos <= f.to).map((f) => f.from));
  }

  /** O catch ou o finally em que a posição está: o de dentro, se houver um no outro. */
  clauseAt(pos: number): Clause | undefined {
    const inside = this.around(pos).flatMap((t) => t.clauses.filter((c) => c.at <= pos && pos <= c.to));
    return inside.sort((a, b) => b.at - a.at)[0];
  }

  /** Um erro nesta posição ainda pode parar num catch da própria função. */
  guarded(pos: number): boolean {
    return this.around(pos).some((t) => pos <= t.to && t.clauses.some((c) => c.word === 'catch'));
  }

  /** A posição está no corpo do with que começa nesta linha? */
  inWith(line: number, pos: number): boolean {
    return /^\s*(?:async\s+)?with\b/.test(this.code(line)) && pos > this.position(line) && pos <= this.blockEnd(line - 1);
  }

  /** A função cabe na linha: ao terminar, ela não para em outro lugar. */
  oneLine(line: number): boolean {
    return /->(?!\s*\{\s*$)/.test(this.code(line)) || braceFunctions(this.source).some((f) => f.open === line && f.end === line);
  }

  private indent(i: number): number {
    return this.lines[i].search(/\S/);
  }

  /** Fim do bloco do Python que tem o cabeçalho na linha i (de 0). */
  private blockEnd(i: number): number {
    let end = i;
    for (let k = i + 1; k < this.lines.length && (this.indent(k) < 0 || this.indent(k) > this.indent(i)); k++) if (this.indent(k) >= 0) end = k;
    return this.starts[end] + this.lines[end].length;
  }

  private pythonFunction(pos: number): number {
    let i = this.starts.findIndex((s) => s > pos) - 1;
    for (let inside = this.indent(i); i >= 0; i--) {
      const indent = this.indent(i);
      if (indent < 0 || indent >= inside) continue;
      if (/^\s*(?:async\s+)?(?:def|class)\b/.test(this.lines[i])) return this.starts[i];
      inside = indent;
    }
    return -1;
  }

  private pythonTries(): Try[] {
    const found: Try[] = [];
    for (let i = 0; i < this.lines.length; i++) {
      if (!/^\s*try\s*:/.test(this.lines[i])) continue;
      const clauses: Clause[] = [];
      const tried = this.blockEnd(i);
      let to = tried;
      found.push({ from: this.position(i + 1), to, clauses });
      for (;;) {
        let k = this.starts.findIndex((s) => s > to);
        while (k < this.lines.length && this.indent(k) < 0) k++;
        const word = k < this.lines.length && this.indent(k) === this.indent(i) ? /^\s*(except|else|finally)\b/.exec(this.lines[k])?.[1] : undefined;
        if (!word) break;
        to = this.blockEnd(k);
        if (word === 'else') continue;
        // except (ValueError,
        //         KeyError) as e:
        let last = k;
        for (let open = 0; last < this.lines.length - 1; last++) if ((open += count(this.lines[last], '(') - count(this.lines[last], ')')) <= 0) break;
        clauses.push({ word: word === 'finally' ? 'finally' : 'catch', tried, at: this.position(k + 1), from: this.starts[last + 1], to });
      }
    }
    return found;
  }

  private braceTries(): Try[] {
    const found: Try[] = [];
    for (const m of this.text.matchAll(new RegExp(`${NAME_START}try(?=\\s*[({])`, 'gu'))) {
      const clauses: Clause[] = [];
      const tried = this.closing(this.bodyFrom(m.index));
      let to = tried;
      found.push({ from: m.index, to, clauses });
      for (;;) {
        const next = /^\s*(catch|finally)\b/.exec(this.text.slice(to + 1, to + 1 + MAX_GAP));
        if (!next) break;
        const at = to + 1 + next[0].length - next[1].length;
        const from = this.bodyFrom(at);
        to = this.closing(from);
        clauses.push({ word: next[1] as Clause['word'], tried, at, from, to });
      }
    }
    return found;
  }

  /** A chave do corpo: a primeira fora dos parênteses do cabeçalho. */
  private bodyFrom(at: number): number {
    while (at < this.text.length && this.text[at] !== '{') at = this.text[at] === '(' ? this.closing(at) + 1 : at + 1;
    return at;
  }

  private closing(open: number): number {
    const [a, b] = this.text[open] === '(' ? '()' : '{}';
    for (let i = open, depth = 0; i < this.text.length; i++) {
      if (this.text[i] === a) depth++;
      else if (this.text[i] === b && --depth === 0) return i;
    }
    return this.text.length;
  }
}

let last: Places | undefined;
let older: Places | undefined;

/** A mesma parada pergunta por dois arquivos, e a seguinte, quase sempre pelos mesmos. */
function placesIn(source: string, python: boolean): Places {
  const found = [last, older].find((p) => p?.source === source && p.python === python) ?? new Places(source, python);
  if (found !== last) [last, older] = [found, last];
  return found;
}

const where = (c: Clause, pos: number): 'out' | 'head' | 'body' => (pos < c.at || pos > c.to ? 'out' : pos < c.from ? 'head' : 'body');
/** A chamada desta altura da pilha. */
const frameAt = (s: Snapshot, height: number): CallFrame | undefined => s.calls?.[height - 1 - (s.callsBelow?.total ?? 0)];
const nameOf = (f: CallFrame | undefined) => (f && !f.program && !f.kind ? f.name : undefined);
const statement = (s: Snapshot) => s.here?.code ?? s.code ?? '';
/** O erro que ainda não chegou a quem o trata. */
const inAir = (f: Fault | undefined) => (f?.at !== undefined && f.at !== 'catch' ? f : undefined);

/** O que o erro fez neste passo; undefined quando não houve erro, ou quando não dá para ter certeza. */
export function faultOf(step: FaultStep): Fault | undefined {
  const { prev, next, past, language, walked } = step;
  const python = language === 'python';
  const [top, home] = [prev.calls?.at(-1), next.calls?.at(-1)];
  if (!top || !home || next.exception) return undefined;
  const text = placesIn(step.source, python);
  const inside = placesIn(step.before, python);

  const here = text.position(next.line, next.here?.from);
  const clause = text.clauseAt(here);
  const now = clause ? where(clause, here) : 'out';
  // C#: o when de um catch roda por cima de quem falhou, numa chamada que só existe para ele.
  const filtering = language === 'csharp' && step.thrown && clause !== undefined && now === 'head' && here > clause.at;
  const thrower = filtering && home.callback ? next.calls?.at(-2) : undefined;
  if (thrower) return { ...lineOf(thrower.line, sameFunction(thrower, home) ? undefined : thrower), at: 'check', ...(inAir(prev.fault) ? { still: true as const } : {}) };

  const changes = callChanges(prev, next);
  const left = changes.filter((c): c is Left => c.kind === 'return');
  const entered = changes.some((c) => c.kind === 'call' && !c.library);
  /** A chamada em que o programa está, como ela estava na parada anterior. */
  const waiting = !entered ? frameAt(prev, stackSize(next)) : home.resumed ? prev.calls?.filter((f) => sameFunction(f, home) && !otherCall(f, home)).at(-1) : undefined;
  const from = waiting && text.position(waiting.line, waiting === top ? prev.here?.from : undefined);
  const came = clause && from !== undefined ? where(clause, from) : 'out';
  /** O F5 deu a volta no laço e parou de novo no mesmo catch, com outro erro. */
  const around = !walked && waiting === top && from !== undefined && (here <= from || (next.caught !== undefined && !sameError(prev, next)));

  // O erro continua no ar enquanto o finally roda, com ou sem chamadas no meio.
  if (clause?.word === 'finally' && came !== 'out' && !around) {
    const kept = (waiting === top ? prev : lastHere([...past, next]))?.fault;
    return kept?.at === 'finally' ? { ...lineOf(kept.line, kept.fn), at: 'finally', stays: true } : undefined;
  }

  // No Python e no Java, o nome que guarda o erro só existe na parada depois da do cabeçalho.
  const checked = came === 'head' && now === 'body' && (python || language === 'java' || prev.fault?.at === 'check');
  const arrived = clause !== undefined && (came === 'out' || checked || around);
  /** Só um erro leva até ali. No Java, a linha do catch e a chave do fim dele também são paradas do caminho normal. */
  const landed = arrived && (clause.word === 'finally' ? step.thrown && (from ?? 0) <= clause.tried : language !== 'java' || (now === 'body' && !/^\s*\}/.test(next.code ?? '')));
  // O programa está em outra função, e não na que esperava: de onde este erro veio, o painel não viu.
  if (landed && entered && !waiting) return { at: 'catch' };
  const closing = python && from !== undefined && text.inWith(next.line, from);

  const raised = (python ? /^raise\b/ : /^throw\b/).test(statement(prev));
  const air = raised ? undefined : inAir(prev.fault);
  // Quem pausou num await não foi interrompido, nem quem está embaixo dele. O yield teria parado em quem pediu o item.
  const paused = left.findIndex((c, k) => c.paused && !(k === 0 && c.paused === 'yield'));
  const chain = paused < 0 ? left : left.slice(0, paused);
  const frame = (c: Left) => frameAt(prev, c.depth + 1);
  const guarded = (f: CallFrame | undefined, column?: number) => !f || !sameFile(f, top) || inside.guarded(inside.position(f.line, column));
  /** Ela saiu por causa do erro, e não porque acabou. */
  const cut =
    (raised && !guarded(top, prev.here?.from)) ||
    // Embaixo do when está quem falhou.
    (prev.fault?.at === 'check' && top.callback === true) ||
    (walked && (arrived || closing) && ((air !== undefined && !/\breturn\b/.test(statement(prev))) || (step.known && cutShort(step, inside, top, landed))));
  /** Sem ver o caminho, o erro só derruba até a primeira que pode ter tratado ele. */
  const safe = walked ? -1 : chain.findIndex((c, k) => k > 0 && guarded(frame(c)));
  const rest = hasEnded(prev, language) ? chain.slice(1) : chain;
  const broken = cut ? chain.slice(0, safe < 0 ? undefined : safe) : landed && walked ? rest.filter((c) => c !== chain[0]) : [];
  const unsure = !cut && landed ? rest.filter((c) => !broken.includes(c)) : [];

  const known = landed || raised || air !== undefined || broken.length > 0;
  const reached = closing && known && !clause ? 'with' : !arrived || !known || (cut && safe >= 0) ? undefined : clause.word === 'finally' ? 'finally' : now === 'head' && (python || filtering) ? 'check' : 'catch';
  if (reached === undefined && broken.length === 0 && unsure.length === 0) return undefined;

  /** Onde o erro começou: a chamada, e a parada em que ela estava. */
  const failed = broken.map(frame).find((f) => f && !f.library) ?? waiting;
  const stop = failed === top ? prev : failed && lastStop(past, (prev.calls as CallFrame[]).indexOf(failed) + 1 + (prev.callsBelow?.total ?? 0), failed.name, true);
  const before = raised && failed === top ? undefined : checked || top.callback ? prev.fault : inAir(stop?.fault);
  const fn = failed === waiting ? undefined : failed;
  const origin = () => {
    if (!failed || !(walked || raised)) return {};
    if (before) return lineOf(before.line, before.fn ?? (before.line === undefined ? undefined : fn));
    if (checked && language === 'java') return lineOf(beforeHead(past, home));
    return !raised && ranBefore(failed, stop, past, sameFile(failed, top) ? inside : text) ? {} : lineOf(failed.line, fn);
  };
  return {
    ...origin(),
    ...(reached ? { at: reached } : {}),
    ...(broken.length > 0 ? { broke: broken.map((c) => c.depth) } : {}),
    ...(unsure.length > 0 ? { maybe: unsure.map((c) => c.depth) } : {}),
    ...(before && !checked ? { still: true as const } : {}),
    ...(checked && prev.fault?.at === 'catch' ? { stays: true as const } : {}),
  };
}

const lineOf = (line: number | undefined, fn?: CallFrame | string): Pick<Fault, 'line' | 'fn'> => {
  const name = typeof fn === 'string' ? fn : nameOf(fn);
  return { ...(line === undefined ? {} : { line }), ...(name === undefined ? {} : { fn: name }) };
};

const sameError = ({ caught: a }: Snapshot, { caught: b }: Snapshot): boolean => a?.type === b?.type && a?.name === b?.name && a?.message === b?.message;

/** As chamadas só guardam o nome do arquivo. */
function sameFile(a: CallFrame, b: CallFrame): boolean {
  const file = (f: CallFrame) => /@(.*):\d+$/.exec(f.fn ?? '')?.[1];
  return a === b || (file(a) !== undefined && file(a) === file(b));
}

/** O erro pode ser de antes desta linha: ela está num finally, ou é a do with, que roda de novo no fim dele. */
function ranBefore(f: CallFrame, stop: Snapshot | undefined, past: readonly Snapshot[], places: Places): boolean {
  if (places.clauseAt(places.position(f.line))?.word === 'finally') return true;
  const before = places.python && stop === past.at(-1) ? lastHere(past) : undefined;
  return before !== undefined && places.inWith(f.line, places.position(before.line));
}

/** A parada anterior já era a da volta: a função terminou, e o erro veio depois. */
const hasEnded = (prev: Snapshot, language: FaultLanguage): boolean => (language === 'csharp' ? prev.code === '}' : language !== 'python' && Boolean(prev.ends || prev.returned?.pending));

/** A função saiu da pilha sem parar onde uma volta normal pararia. */
function cutShort({ prev, language, source }: FaultStep, inside: Places, top: CallFrame, landed: boolean): boolean {
  if (hasEnded(prev, language)) return false;
  const code = prev.code ?? '';
  const caller = frameAt(prev, stackSize(prev) - 1);
  /** Quem chamou foi o código do aluno, e não uma biblioteca que recebeu a função. */
  const direct = caller !== undefined && !top.callback;
  switch (language) {
    // O js-debug sempre para com o valor devolvido na mão.
    case 'javascript':
      return true;
    // O vsdbg para na chave do fim. A de uma expressão só (=>) não tem chave, mas a volta para de novo em quem chamou.
    case 'csharp':
      return direct || !code.includes('=>');
    // Com um valor a entregar, a volta para de novo em quem chamou. Sem ele, na chave do fim, se ela tem uma linha só dela.
    case 'java':
      return /\breturn\b(?!\s*;)/.test(code) ? direct : !/\breturn\b/.test(code) && (inside.oneLine(prev.line) ? direct && landed : true);
    // A volta para de novo em quem chamou. A biblioteca que recebeu a função não aparece na pilha: vale o que a linha diz.
    default: {
      const line = direct ? (sameFile(caller, top) ? inside : placesIn(source, true)).code(caller.line) : '';
      return [top.name, top.owner].some((n) => n !== undefined && new RegExp(`${NAME_START}${literal(n)}\\s*\\(`, 'u').test(line));
    }
  }
}

/** Java: a parada na linha do catch não dizia se houve erro. A linha que falhou é a de antes dela. */
function beforeHead(past: readonly Snapshot[], home: CallFrame): number | undefined {
  const [before, head] = past.slice(-2);
  const f = head && !head.jumped && !head.skipped && !head.steppedOut ? frameAt(before, stackSize(head)) : undefined;
  return f && sameFunction(f, home) ? f.line : undefined;
}
