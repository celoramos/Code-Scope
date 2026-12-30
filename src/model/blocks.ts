import { cConstants } from './constants';
import { bare, CALLED, counterOf, DECLARES, declaresName, Functions, HEADER, LEAVES, MAX_DEPTH, NULL, PLACE, WORD, type Fn } from './cProgram';
import { ALL, field, moved, named, parsePath, pathAt, rebuilt, star, textOf, type Path } from './cPath';
import { closing, parseStatements, splitArguments, type Statement } from './cStatements';
import { masked } from './cTypes';
import { replaceNames } from './forHeader';
import { braceFunctions } from './functionAt';
import { usesName } from './names';

/*
 * Quantos itens cabem na memória que o programa de C pediu: em v = malloc(n * sizeof(int)), n. A conta vale na hora do
 * pedido, e o n de depois pode ser outro. Aqui o código é seguido comando por comando, sem valores, e a conta é refeita a
 * cada vez que um número dela muda: depois de um n++, o tamanho é (n - 1). O que sai é uma conta para perguntar ao debugger
 * depois que tudo rodou. Quando não dá para saber, não sai conta nenhuma.
 */

export interface Allocation {
  /** Quem guarda o endereço: v, p->itens, m[i]. Em m[*], todas as posições de m, cada uma com a sua. */
  target: string;
  /** Quantos itens. undefined: não dá para saber, ou é um item só. */
  count?: string;
  /** Um if ou um laço decide se o pedido acontece. */
  maybe?: true;
}

/** Um pedaço de uma conta. given: o parâmetro, com o valor que a função recebeu. */
type Piece = string | Path | { given: string };
type Sum = readonly Piece[];

/** A conta que devolve o valor de antes: depois de n += 2, é n - 2. */
interface Undo {
  sign: '+' | '-' | '/';
  by: Sum;
}

interface Block {
  /** Quem guarda o endereço. */
  at: Path;
  /** Quantos itens, com os valores de agora. */
  count?: Sum;
  /** A memória foi pedida aqui. Sem isso, o lugar recebeu um endereço que já existia. */
  asked?: true;
  maybe?: true;
}

/** Memória nova que um valor traz. */
interface Memory {
  /** Quantos itens. undefined: ninguém sabe quantos são, ou é um só. */
  count?: Sum;
  /** A que já foi pedida para guardar dentro dela: as linhas da matriz, o array do struct. O caminho de cada uma começa em HELD. */
  inner: readonly Block[];
}

/** A memória nova, enquanto ninguém a guarda. */
const HELD = named('');

/** O que cada comando faz com um número: n++ se desfaz com - 1. */
const UNDO: Record<string, Undo['sign'] | undefined> = { '+': '-', '-': '+', '*': '/' };
/** Voltas seguidas de cada laço. Duas ou três bastam. */
const MAX_ROUNDS = 6;
/** O que não muda nada por um ponteiro que recebe. */
const READS = /^(?:free|f?printf|puts|f?putc|putchar|strlen|strcmp|fclose|exit|assert)$/;
/** (int *) antes de um malloc, e (size_t) antes de um número. */
const DELETES = /(?<![\p{L}\p{N}_$.>])delete\b\s*(?:\[\s*\])?/gu;
const POINTER_CAST = /^(?:\([^()]*\*\s*\)\s*)+/;
const NUMBER_CAST = /\(\s*(?:(?:unsigned|signed|long|short|int|size_t)\s*)+\)(?=\s*[\p{L}\d_(*])/gu;
const CPP_CAST = /^(?:static|reinterpret)_cast\s*<[^<>]*>\s*\((.*)\)$/s;
const PLAIN_PLACE = PLACE.replace('\\**\\s*', '');
/** cin >> n: o que o >> escreve. */
const TYPED = new RegExp(`>>\\s*(${PLACE})`, 'gu');
/** n = x, n += 2, n++ e ++n. O n de p->n não começa um lugar. */
const CHANGES = new RegExp(`(?<![\\p{L}\\p{N}_$.]|->)(?:(${PLACE})\\s*((?:[-+*/%&|^]|<<|>>)?=(?!=)|\\+\\+|--)|(\\+\\+|--)\\s*(${PLACE}))`, 'gu');

const isPath = (p: Piece): p is Path => typeof p !== 'string' && 'kind' in p;
const sumText = (sum: Sum): string => sum.map((p) => (typeof p === 'string' ? p : 'given' in p ? p.given : textOf(p))).join('');
const all = (pieces: readonly (Piece | undefined)[] | undefined): Sum | undefined => (pieces?.every((p) => p !== undefined) ? (pieces as Sum) : undefined);

/** Ler este lugar depende do que está no outro: p->cap depende de p, de *p e dele mesmo; v[i], também de i. */
function uses(path: Path, place: Path): boolean {
  if (textOf(path) === textOf(place)) return true;
  if (path.kind === 'name') return false;
  if (path.kind === 'index' && place.kind === 'name' && usesName(path.at, place.name)) return true;
  if (path.kind === 'index' && place.kind === 'index' && (path.at === ALL || place.at === ALL) && textOf(path.of) === textOf(place.of)) return true;
  if (place.kind === 'star' && textOf(path.of) === textOf(place.of) && (path.kind !== 'field' || path.arrow)) return true;
  return uses(path.of, place);
}

/** A conta com o que ela mesma já mudou: depois de ++n, n; depois de n++, (n - 1). */
const settled = (code: string): string =>
  code
    .replace(new RegExp(`(${PLAIN_PLACE})\\s*(\\+\\+|--)`, 'gu'), (_, place: string, sign: string) => `(${place} ${sign === '++' ? '-' : '+'} 1)`)
    .replace(new RegExp(`(?:\\+\\+|--)\\s*(${PLACE})`, 'gu'), '$1')
    .replace(new RegExp(`\\(\\s*(${PLACE})\\s*(?:[-+*/%&|^]|<<|>>)?=(?!=)[^()]*\\)`, 'gu'), '$1');

/** Uma conta de números e lugares. undefined para a que chama uma função: perguntar por ela mudaria o programa. */
function readSum(text: string): Sum | undefined {
  const code = settled(text).replace(NUMBER_CAST, '').trim();
  const sum: Piece[] = [];
  let at = 0;
  const take = (re: RegExp) => {
    re.lastIndex = at;
    const found = re.exec(code)?.[0];
    if (found) sum.push(found);
    at += found?.length ?? 0;
    return found;
  };
  /** Já veio um valor: agora, só um sinal ou o fim do parêntese. */
  let ready = false;
  for (;;) {
    take(/\s+/y);
    if (at >= code.length) return ready ? sum : undefined;
    if (ready) {
      const sign = take(/[<>!=]=|&&|\|\||[-+*/%<>?:]/y);
      if (!sign && !take(/\)/y)) return undefined;
      ready = !sign;
      continue;
    }
    if (take(/\d+(?![\p{L}\p{N}_.])/uy)) {
      ready = true;
      continue;
    }
    const place = pathAt(code, at);
    if (place && place.path.kind !== 'address' && !/^\s*\(/.test(code.slice(place.end))) {
      sum.push(place.path);
      at = place.end;
      ready = true;
    } else if (!take(/\(/y)) return undefined;
  }
}

/** Uma conta dentro de outra leva parênteses; um número ou uma variável, não. */
const grouped = (sum: Sum): Sum => (sum.length === 1 ? sum : ['(', ...sum, ')']);

/** "n * sizeof(int)" e "sizeof *v * n" viram "n". undefined para só o sizeof, que é um item, e para o que não é uma multiplicação. */
function countOf(bytes: string): string | undefined {
  const text = settled(bytes).replace(new RegExp(`\\bsizeof(?:\\s*\\*+\\s*|\\s+)(${PLAIN_PLACE})`, 'gu'), 'sizeof(_)');
  const factors: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(' || text[i] === '[') i = closing(text, i);
    else if (/[+/%]/.test(text[i]) || (text[i] === '-' && text[i + 1] !== '>')) return undefined;
    // No *n de *n * sizeof(int), o primeiro * segue o ponteiro.
    else if (text[i] === '*' && text.slice(start, i).trim() !== '') {
      factors.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  factors.push(text.slice(start).trim());
  const count = factors.filter((f) => f && !/^sizeof\b/.test(f));
  return count.length > 0 && count.length < factors.length ? count.join(' * ') : undefined;
}

/** A conta dos itens de um malloc, calloc, realloc ou new. null: ninguém sabe quantos são. undefined: não é um pedido de memória. */
function requested(text: string): Sum | null | undefined {
  const list = /^new\s+[^([{;]*\[/.exec(text)?.[0];
  if (list) return readSum(text.slice(list.length, closing(text, list.length - 1))) ?? null;
  const [start, name] = /^(malloc|calloc|realloc|strdup)\s*\(/.exec(text) ?? [];
  if (start === undefined) return /^new\b/.test(text) ? null : undefined;
  const given = splitArguments(text.slice(start.length, closing(text, start.length - 1)));
  const count = name === 'calloc' ? given.find((g) => !/^sizeof\b/.test(g)) : name === 'strdup' ? undefined : countOf(given[name === 'realloc' ? 1 : 0] ?? '');
  // calloc(1, sizeof(No)) é um nó, e não um array.
  return count === undefined || count === '1' ? null : (readSum(count) ?? null);
}

const blockText = (b: Block): string => `${textOf(b.at)}=${b.count ? sumText(b.count) : '?'}${b.asked ? '!' : ''}${b.maybe ? '~' : ''}`;
const memoryText = ({ count, inner }: Memory): string => [count ? sumText(count) : '?', ...inner.map(blockText)].join();

/** A memória e a conta dela, vistas de outro lugar: em q = p, a de p->itens é a de q->itens. */
function rooted(b: Block, from: Path, to: Path): Block | undefined {
  const at = moved(b.at, from, to);
  return at && { ...b, at, count: b.count?.map((p) => (isPath(p) ? (moved(p, from, to) ?? p) : p)) };
}

/** O que se sabe num ponto do código. */
class Known {
  constructor(
    readonly blocks: Map<string, Block> = new Map(),
    /** Onde mais está o valor de uma variável: depois de p->cap = nova, nova está em p->cap. */
    readonly copies: Map<string, Path> = new Map(),
    /** Os lugares que guardam o endereço de uma memória que já foi devolvida. */
    readonly freed: Map<string, Path> = new Map(),
  ) {}

  /** Dois pontos que sabem o mesmo têm o mesmo texto. */
  get text(): string {
    return [...[...this.blocks.values()].map(blockText), ...[...this.copies].map(([from, to]) => `${from}>${textOf(to)}`), ...[...this.freed.keys()].map((at) => `-${at}`)].sort().join();
  }

  copy(): Known {
    return new Known(new Map(this.blocks), new Map(this.copies), new Map(this.freed));
  }

  /** A memória que um lugar guarda. */
  memoryAt(at: Path): Memory {
    const own = this.blocks.get(textOf(at));
    return { count: own?.count, inner: [...this.blocks.values()].flatMap((b) => (b === own || !b.asked ? [] : (rooted(b, at, HELD) ?? []))) };
  }

  put(b: Block): void {
    this.blocks.set(textOf(b.at), b);
  }

  /** O lugar recebeu outro valor. */
  wrote(place: Path, undo?: Undo): void {
    for (const [key, b] of this.blocks) {
      if (uses(b.at, place)) this.blocks.delete(key);
      else if (b.count) this.blocks.set(key, { ...b, count: before(b.count, place, undo) });
    }
    for (const [from, to] of this.copies) if (from === textOf(place) || uses(to, place)) this.copies.delete(from);
    for (const [key, at] of this.freed) if (uses(at, place)) this.freed.delete(key);
  }

  /** A memória que o lugar guarda pode ter sido devolvida: não se conta mais com ela. */
  gone(place: Path): void {
    for (const [key, b] of this.blocks) if (uses(b.at, place)) this.blocks.delete(key);
  }

  /** Ela foi devolvida, com certeza. */
  free(place: Path): void {
    this.gone(place);
    this.freed.set(textOf(place), place);
  }

  /** A conta na saída da função: a variável que some dá lugar a onde mais está o valor dela. */
  leaving(count: Sum): Sum {
    return count.map((p) => (isPath(p) && p.kind === 'name' ? (this.copies.get(p.name) ?? p) : p));
  }

  outside(): Known {
    const out = new Known();
    for (const b of this.blocks.values()) out.put({ ...b, count: b.count && this.leaving(b.count) });
    for (const [key, at] of this.freed) out.freed.set(key, at);
    return out;
  }

  /** Onde dois caminhos se encontram, vale o que os dois dizem igual. */
  joined(other: Known): Known {
    const both = new Known();
    for (const key of new Set([...this.blocks.keys(), ...other.blocks.keys()])) {
      const [a, b] = [this.blocks.get(key), other.blocks.get(key)];
      const known = (a ?? b) as Block;
      const same = a?.count && b?.count && sumText(a.count) === sumText(b.count);
      both.put({ at: known.at, count: !a || !b || same ? known.count : undefined, ...(a?.asked || b?.asked ? { asked: true } : {}), ...(!a || !b || a.maybe || b.maybe ? { maybe: true } : {}) });
    }
    for (const [from, to] of this.copies) if (textOf(other.copies.get(from) ?? named('')) === textOf(to)) both.copies.set(from, to);
    for (const [key, at] of this.freed) if (other.freed.has(key)) both.freed.set(key, at);
    return both;
  }
}

/** O que se sabe onde estes caminhos se encontram. undefined: não chega nenhum. */
const meeting = (ways: readonly Known[]): Known | undefined => (ways.length > 0 ? ways.reduce((a, b) => a.joined(b)) : undefined);

/** A conta com o valor que o lugar tinha antes de mudar. */
function before(count: Sum, place: Path, undo?: Undo): Sum | undefined {
  return all(count.flatMap((p): (Piece | undefined)[] => (!isPath(p) || !uses(p, place) ? [p] : undo && textOf(p) === textOf(place) ? ['(', p, ` ${undo.sign} `, ...undo.by, ')'] : [undefined])));
}

class Program extends Functions {
  private readonly walks = new Map<Fn, Walk>();

  walk(fn: Fn, running: readonly string[]): Walk {
    const known = this.walks.get(fn) ?? new Walk(this, fn, running);
    this.walks.set(fn, known);
    return known;
  }
}

/** Um ponto do caminho que o programa faz. */
interface Flow {
  known: Known;
  /** Saiu com return, break ou continue: o que vem agora não roda. */
  gone: boolean;
  /** O que vem agora roda uma vez, com certeza. */
  sure: boolean;
}

interface Options {
  /** No que deu a condição que abre o pedaço, se ele começa com uma. */
  result?: boolean;
  /** Onde o corpo começa no texto, e a posição em que o programa está parado: dali em diante, nada rodou. */
  start?: number;
  until?: number;
}

/** Uma função, ou um pedaço de código, seguida do começo ao fim. */
class Walk {
  readonly known: Known;
  /** Os lugares que ela mudou, na ordem. */
  readonly writes: { place: Path; undo?: Undo }[] = [];
  /** Quem guardava a memória que ela liberou, na ordem. */
  readonly frees: Path[] = [];
  /** A memória que ela devolve. undefined: o que ela devolve não é memória nova. */
  gives?: Memory;
  /** As variáveis e os parâmetros que ela mudou. */
  readonly moved = new Set<string>();
  /** Um return devolve outra coisa. */
  private other = false;
  /** Os caminhos que já saíram: da função, e de cada laço ou switch em volta. */
  private readonly returns: Known[] = [];
  private readonly breaks: Known[][] = [];
  private readonly turns: Known[][] = [];
  private result?: boolean;
  private until: number;
  private arrived = false;

  constructor(
    private readonly program: Program,
    private readonly fn: Fn,
    private readonly running: readonly string[],
    { result, start = 0, until = Infinity }: Options = {},
  ) {
    this.result = result;
    this.until = until;
    const flow: Flow = { known: new Known(), gone: false, sure: true };
    this.run(parseStatements(fn.body, start), flow);
    const ends = [...this.returns, ...(flow.gone ? [] : [flow.known])];
    this.known = this.arrived ? flow.known : (meeting(fn.name ? ends.map((k) => k.outside()) : ends) ?? new Known());
    if (this.other && this.gives) this.gives = { inner: [] };
  }

  /** O programa está parado dentro deste comando. */
  private holds(s: Statement): boolean {
    return s.from <= this.until && this.until < s.to;
  }

  /** cases: o corpo de um switch, em que cada case começa do mesmo ponto. */
  private run(list: readonly Statement[], flow: Flow, cases = false): void {
    const start = flow.known.copy();
    for (const s of list) {
      if (this.arrived) return;
      if (flow.gone) {
        if (!cases && !this.holds(s)) continue;
        Object.assign(flow, { known: start.copy(), gone: false });
      }
      this.step(s, flow);
    }
  }

  private step(s: Statement, flow: Flow): void {
    const { result } = this;
    this.result = undefined;
    const holds = this.holds(s);
    const loops = s.kind === 'loop' || s.kind === 'each';
    // No cabeçalho de um laço, uma volta pode já ter rodado.
    if (s.from > this.until || (holds && s.kind === 'simple') || (s.from === this.until && !loops)) {
      this.arrived = true;
      return;
    }
    const returned = this.returns.length;
    switch (s.kind) {
      case 'simple':
        this.simple(s.code, flow);
        this.leave(LEAVES.exec(s.code)?.[1], flow);
        return;
      case 'block':
        this.run(s.body, flow);
        break;
      case 'if': {
        this.simple(s.test, flow);
        const sides = [s.then, s.other];
        const inside = holds ? sides.findIndex((side) => side && this.holds(side)) : -1;
        const ran = inside >= 0 ? inside === 0 : (result ?? this.answer(s.test, flow.known));
        if (holds && inside < 0) break;
        if (ran === undefined) this.fork(flow, sides);
        else if (ran || s.other) this.step(ran ? s.then : (s.other as Statement), flow);
        break;
      }
      case 'maybe':
        this.simple(s.test, flow);
        if (s.word === 'catch') this.fork(flow, [s.body, undefined]);
        else this.cases(s.body.kind === 'block' ? s.body.body : [s.body], flow, holds);
        break;
      default:
        this.loop(s, flow, holds);
    }
    if (holds) this.arrived = true;
    // Se um dos caminhos saiu, ninguém sabe se o que vem agora roda.
    if (this.returns.length > returned) flow.sure = false;
  }

  private leave(word: string | undefined, flow: Flow): void {
    if (!word) return;
    flow.gone = true;
    (word === 'return' ? this.returns : word === 'break' ? this.breaks.at(-1) : word === 'continue' ? this.turns.at(-1) : undefined)?.push(flow.known);
  }

  /** if (v == NULL), logo depois do malloc: ele não falha nos programas de uma aula. */
  private answer(test: string, known: Known): boolean | undefined {
    const [inside, place] = new RegExp(`\\(\\s*(${PLACE})\\s*=(?!=)`, 'u').exec(test) ?? [];
    const from = inside === undefined ? 0 : test.indexOf(inside);
    const asked = this.program.nullTest(inside === undefined ? test : `${test.slice(0, from)}${place}${test.slice(closing(test, from) + 1)}`, this.fn);
    const block = asked && known.blocks.get(textOf(asked.path));
    return block?.asked && !block.maybe ? asked?.alive : undefined;
  }

  private fork(flow: Flow, sides: readonly (Statement | undefined)[]): void {
    const ends = sides.map((body) => {
      const side: Flow = { known: flow.known.copy(), gone: false, sure: false };
      if (body) this.step(body, side);
      return side;
    });
    this.meet(flow, ends.flatMap((e) => (e.gone ? [] : [e.known])));
  }

  private meet(flow: Flow, ways: readonly Known[]): void {
    const known = meeting(ways);
    if (known) flow.known = known;
    flow.gone = !known;
  }

  private cases(list: readonly Statement[], flow: Flow, holds: boolean): void {
    const breaks: Known[] = [];
    this.breaks.push(breaks);
    const side: Flow = { known: flow.known.copy(), gone: false, sure: false };
    this.run(list, side, true);
    this.breaks.pop();
    if (holds) flow.known = side.known;
    else this.meet(flow, [flow.known, ...breaks, ...(side.gone ? [] : [side.known])]);
  }

  private loop(s: Extract<Statement, { kind: 'loop' | 'each' }>, flow: Flow, holds: boolean): void {
    const loop = s.kind === 'loop' ? s : undefined;
    const { until } = this;
    const outside = flow.known.copy();
    const [before, returned] = [this.writes.length, this.returns.length];
    if (loop) this.simple(loop.init, flow);
    // As voltas são seguidas até não haver nada de novo: aí se sabe o que vale em qualquer uma.
    this.until = Infinity;
    /** O que uma volta muda. As outras mudam o mesmo. */
    let written: number | undefined;
    /** Depois do corpo, e onde o laço acaba. */
    let body: Known | undefined;
    let out: Known[] = [];
    /** Toda volta vai até o fim. */
    let whole = true;
    for (let round = 0; round <= MAX_ROUNDS; round++) {
      const turn: Flow = { known: flow.known.copy(), gone: false, sure: false };
      const [breaks, turns]: Known[][] = [[], []];
      if (loop && !loop.after) this.simple(loop.test, turn);
      const end = turn.known.copy();
      this.breaks.push(breaks);
      this.turns.push(turns);
      this.step(s.body, turn);
      this.breaks.pop();
      this.turns.pop();
      body = meeting([...turns, ...(turn.gone ? [] : [turn.known])]);
      whole = !turn.gone && breaks.length + turns.length === 0;
      const next: Flow = { known: body?.copy() ?? new Known(), gone: false, sure: false };
      if (loop?.after) this.simple(loop.test, next);
      // while (1) só acaba com um break.
      const endless = loop && /^\s*(?:1|true)?\s*$/.test(loop.test);
      out = [...breaks, ...(endless || (loop?.after && !body) ? [] : [loop?.after ? next.known.copy() : end])];
      if (loop) this.simple(loop.step, next);
      this.writes.length = written ??= this.writes.length;
      const head: Known = body ? flow.known.joined(next.known) : flow.known;
      if (head.text === flow.known.text) break;
      flow.known = head;
    }
    this.until = until;
    if (!holds) {
      const all = loop && body && whole && this.returns.length === returned ? this.everyPosition(loop, body, outside, this.writes.slice(before)) : [];
      this.meet(flow, out);
      for (const b of all) flow.known.put(b);
    } else if (s.from === until) flow.known = body ? outside.joined(body) : outside;
    else if (this.holds(s.body)) {
      if (loop && !loop.after) this.simple(loop.test, flow);
      this.step(s.body, flow);
    } else flow.known = body ?? flow.known;
  }

  /** for (i = 0; i < l; i++) m[i] = malloc(...): cada posição de m guarda a memória que a volta dela pediu. */
  private everyPosition(loop: Extract<Statement, { kind: 'loop' }>, body: Known, outside: Known, writes: readonly { place: Path }[]): Block[] {
    const counter = loop.after ? undefined : counterOf(loop);
    if (!counter) return [];
    const same = (p: Path) => !writes.some((w) => uses(p, w.place));
    const limit = readSum(counter.limit);
    const until = limit && this.received(limit);
    return [...body.blocks.values()].flatMap(({ at, count, asked, maybe }): Block[] => {
      if (!asked || maybe || at.kind !== 'index' || at.at !== counter.name || !same(at.of) || !count?.every((p) => !isPath(p) || same(p))) return [];
      // Um laço que para antes do fim deixa posições sem nada.
      const positions = outside.blocks.get(textOf(at.of))?.count;
      return positions && (!until || sumText(positions) !== sumText(until)) ? [] : [{ at: { ...at, at: ALL }, count, asked }];
    });
  }

  /** Um comando sem outro dentro: as chamadas e o que recebe valor, na ordem em que acontecem. */
  private simple(code: string, flow: Flow): void {
    const events: { at: number; run: () => void }[] = [];
    /** A memória que cada chamada devolveu, pelo texto dela. */
    const answers = new Map<string, Memory | undefined>();
    for (const m of code.matchAll(CALLED)) {
      if (WORD.test(m[3])) continue;
      const open = m.index + m[0].length - 1;
      const close = closing(code, open);
      events.push({ at: close, run: () => answers.set(code.slice(m.index, close + 1), this.call(m, splitArguments(code.slice(open + 1, close)), flow)) });
    }
    for (const m of code.matchAll(DELETES)) events.push({ at: m.index, run: () => this.released(pathAt(code, m.index + m[0].length)?.path, flow, true) });
    const declares = DECLARES.test(code);
    const changes = (text: string, start: number) => {
      for (const m of text.matchAll(CHANGES)) {
        const written = m[1] ?? m[4];
        const op = m[2] ?? m[3];
        for (const i of written.matchAll(/\[([^\]]*)\]/g)) changes(i[1], start + m.index + m[0].indexOf(written) + i.index + 1);
        // Em *p++, quem anda é p. Em int *p = x, o * é do tipo.
        const place = parsePath(declares || m[2] === '++' || m[2] === '--' ? written.replace(/^[*\s]+/, '') : written);
        if (!place) continue;
        const from = m.index + m[0].length;
        const to = op.endsWith('=') ? valueEnd(text, from) : from;
        events.push({ at: start + to, run: () => this.write(place, op, text.slice(from, to).trim(), answers, flow) });
      }
    };
    changes(code, 0);
    for (const m of /\bcin\b/.test(code) ? code.matchAll(TYPED) : []) events.push({ at: m.index, run: () => this.written(m[1], flow) });
    for (const e of events.sort((a, b) => a.at - b.at)) e.run();
    const returned = /^\s*return\b(.*)$/s.exec(code)?.[1].trim();
    if (!returned) return;
    const given = this.memoryIn(returned, answers, flow.known);
    if (!given) {
      this.other ||= !NULL.test(bare(returned));
      return;
    }
    const leaving = (count: Sum | undefined) => count && flow.known.leaving(count);
    const memory: Memory = { count: leaving(given.count), inner: given.inner.map((b) => ({ ...b, count: leaving(b.count) })) };
    this.gives = !this.gives || memoryText(this.gives) === memoryText(memory) ? memory : { inner: [] };
  }

  private write(place: Path, op: string, value: string, answers: ReadonlyMap<string, Memory | undefined>, flow: Flow): void {
    if (op !== '=') return this.change(place, UNDO[op[0]], op.endsWith('=') ? value : '1', flow);
    // n = n + 1 e cap = 2 * cap são n += 1 e cap *= 2.
    const [, first = '', sign = '', last = ''] = /^(.*?)\s*([-+*])\s*([^-+*/%]*)$/s.exec(bare(value)) ?? [];
    const own = (text: string) => textOf(parsePath(text) ?? named('')) === textOf(place);
    if (own(first)) return this.change(place, UNDO[sign], last, flow);
    if (own(last) && sign !== '-') return this.change(place, UNDO[sign], first, flow);
    const memory = this.memoryIn(value, answers, flow.known);
    this.change(place, undefined, '', flow);
    if (memory) for (const b of [{ at: HELD, count: memory.count, asked: true as const }, ...memory.inner]) flow.known.put(rooted(b, HELD, place) ?? b);
    else if (!NULL.test(bare(value))) flow.known.put({ at: place });
    const from = parsePath(value);
    if (from && !memory) flow.known.copies.set(textOf(from), place);
  }

  private change(place: Path, sign: Undo['sign'] | undefined, by: string, flow: Flow): void {
    const sum = sign && readSum(by);
    const mine = sum && this.received(grouped(sum));
    const undo = sign && mine ? { sign, by: mine } : undefined;
    flow.known.wrote(place, undo);
    this.writes.push({ place, undo: flow.sure ? undo : undefined });
    if (place.kind === 'name') this.moved.add(place.name);
  }

  /** sure: a linha libera este lugar. Sem isso, uma função pode ter liberado. */
  private released(path: Path | undefined, flow: Flow, sure = false): void {
    if (!path) return;
    if (sure) flow.known.free(path);
    else flow.known.gone(path);
    this.frees.push(path);
  }

  /** Um valor que veio de fora: ninguém sabe qual. */
  private written(place: string, flow: Flow): void {
    const path = parsePath(place);
    if (path) this.change(path, undefined, '', flow);
  }

  /** A memória nova que um valor traz. undefined quando não é memória nova. */
  private memoryIn(value: string, answers: ReadonlyMap<string, Memory | undefined>, known: Known): Memory | undefined {
    const text = bare(value).replace(POINTER_CAST, '');
    const inner = CPP_CAST.exec(text)?.[1];
    if (inner !== undefined) return this.memoryIn(inner, answers, known);
    const direct = requested(text);
    if (direct !== undefined) return { count: direct ? this.received(direct) : undefined, inner: [] };
    if (answers.has(text)) return answers.get(text);
    const from = parsePath(text);
    return from && known.blocks.get(textOf(from))?.asked ? known.memoryAt(from) : undefined;
  }

  /** Numa função, o parâmetro que entra na conta é o valor que ela recebeu, e quem chamou não vê o que ela faz com ele depois. */
  private received(sum: Sum): Sum | undefined {
    return all(sum.map((p) => (isPath(p) && p.kind === 'name' && isCopy(this.fn, p.name) ? (this.moved.has(p.name) ? undefined : { given: p.name }) : p)));
  }

  private call([, object, arrow, name]: RegExpExecArray, given: readonly string[], flow: Flow): Memory | undefined {
    const running = [...this.running, this.fn.name];
    const [callee, ...others] = running.includes(name) || running.length > MAX_DEPTH ? [] : this.program.functions(name, object !== undefined || this.fn.method);
    if (!callee || others.length > 0) {
      // De fora do programa, ou duas com o mesmo nome: ela pode ter mudado tudo o que recebeu por ponteiro.
      if (name === 'free') this.released(parsePath(given[0] ?? ''), flow, true);
      for (const path of READS.test(name) ? [] : given.map((g) => parsePath(g))) if (path) this.change(star(path), undefined, '', flow);
      return undefined;
    }
    const did = this.program.walk(callee, running);
    const argument = (n: string) => given[callee.params.indexOf(n)] ?? '';
    const self = parsePath(arrow === '.' ? `&${object}` : (object ?? 'this'));
    const start = (n: string): Path | undefined => {
      if (callee.params.includes(n)) return isCopy(callee, n) && did.moved.has(n) ? undefined : parsePath(argument(n));
      if (n === 'this') return self;
      if (n === '') return HELD;
      if (declaresName(callee.body, n)) return undefined;
      return callee.method && self ? field(self, n) : named(n);
    };
    /** Um lugar da função, escrito como quem chamou o vê. O parâmetro é uma cópia: ninguém vê o que ela põe nele. */
    const outside = (path: Path, other?: string) => rebuilt(path, start, (at) => (at === ALL || /^\d+$/.test(at) ? at : callee.params.includes(at) && !did.moved.has(at) ? argument(at) : other));
    const place = (path: Path, other?: string): Path | undefined => (path.kind === 'name' && isCopy(callee, path.name) ? undefined : outside(path, other));
    const sum = (count: Sum | undefined): Sum | undefined =>
      all(count?.flatMap((p): (Piece | undefined)[] => {
        if (typeof p === 'string') return [p];
        const path = 'given' in p ? undefined : place(p);
        const value = 'given' in p ? readSum(argument(p.given)) : path && [path];
        return value ? [...grouped(value)] : [undefined];
      }));
    for (const path of did.frees) this.released(outside(path, ALL), flow);
    for (const w of did.writes) {
      // Ninguém sabe em que posição ela escreveu: pode ter sido em qualquer uma.
      const to = place(w.place, ALL);
      const by = w.undo && sum(w.undo.by);
      if (!to) continue;
      const undo = w.undo && by ? { sign: w.undo.sign, by } : undefined;
      flow.known.wrote(to, undo);
      this.writes.push({ place: to, undo: flow.sure ? undo : undefined });
      if (to.kind === 'name') this.moved.add(to.name);
    }
    // O que ela liberou em todos os caminhos, e não recebeu outra memória.
    for (const at of did.known.freed.values()) {
      const path = outside(at);
      if (path) flow.known.free(path);
    }
    const seen = (b: Block): Block[] => {
      const at = place(b.at);
      return at ? [{ ...b, at, count: sum(b.count) }] : [];
    };
    for (const b of did.known.blocks.values()) if (b.asked) seen(b).forEach((x) => flow.known.put(x));
    return did.gives && { count: sum(did.gives.count), inner: did.gives.inner.flatMap(seen) };
  }
}

/** O parâmetro passado por valor: a função mexe numa cópia. No C++, int &n é a própria variável de quem chamou. */
const isCopy = (fn: Fn, name: string): boolean => fn.params.includes(name) && !new RegExp(`&\\s*${name.replace(/\$/g, '\\$')}\\s*(?:,|$)`, 'u').test(fn.header);

/** Onde acaba o valor que começa ali: na vírgula, ou no parêntese que já estava aberto. */
function valueEnd(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (/[([{]/.test(text[i])) i = closing(text, i);
    else if (/[,;)\]}]/.test(text[i])) return i;
  }
  return text.length;
}

const allocations = ({ known }: Walk): Allocation[] =>
  [...known.blocks.values()].flatMap((b) => (b.asked ? [{ target: textOf(b.at), ...(b.count ? { count: sumText(b.count) } : {}), ...(b.maybe ? { maybe: true as const } : {}) }] : []));

/** A memória que um pedaço de código pediu, com a conta de cada parte, para perguntar depois que ele rodou. result: no que deu a condição que o abre. */
export function allocatedBy(code: string, source: string, result?: boolean): Allocation[] {
  const constants = cConstants(source);
  const body = replaceNames(masked(code), constants).replace(HEADER, '');
  if (!body.includes('(') && !/\bnew\b/.test(body)) return [];
  return allocations(new Walk(new Program(replaceNames(masked(source), constants)), { name: '', params: [], header: '', body, method: false }, [], { result }));
}

export interface Done {
  /** A memória que ela pediu, com a conta de cada parte, para perguntar com o programa parado ali. */
  asked: readonly Allocation[];
  /** As variáveis e os parâmetros que ela pode ter mudado. */
  changed: ReadonlySet<string>;
  /** Quem ainda guarda o endereço de uma memória que ela já liberou, com certeza: v, p->itens. */
  freed: readonly string[];
}

const NOTHING: Done = { asked: [], changed: new Set(), freed: [] };

/** O que a função já fez quando chega nesta linha. program: o texto em que estão as funções que ela chama. */
export function doneBefore(source: string, line: number, program = source): Done {
  const constants = cConstants(program);
  const text = replaceNames(masked(source), constants);
  const f = braceFunctions(text).filter((x) => x.start <= line && x.end >= line).pop();
  if (!f) return NOTHING;
  const lines = text.split('\n');
  const startOf = (n: number) => lines.slice(0, n - 1).reduce((sum, l) => sum + l.length + 1, 0);
  const start = startOf(f.open) + f.from + 1;
  const until = startOf(line) + (/^\s*/.exec(lines[line - 1]) as RegExpExecArray)[0].length;
  if (until < start) return NOTHING;
  const others = program === source ? text : replaceNames(masked(program), constants);
  const walk = new Walk(new Program(others), { name: '', params: [], header: '', body: text.slice(start, startOf(f.end) + f.to), method: false }, [], { start, until });
  return { asked: allocations(walk), changed: walk.moved, freed: [...walk.known.freed.keys()] };
}
