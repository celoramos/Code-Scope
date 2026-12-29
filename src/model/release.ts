import { ALL, field, fieldsAfter, named, parsePath, passes, rebuilt, textOf, type Path } from './cPath';
import { CALLED, DECLARES, declaresName, Functions, HEADER, LEAVES, MAX_DEPTH, passed, PLACE, WORD, type Fn } from './cProgram';
import { closing, parseStatements, splitArguments, type Statement } from './cStatements';
import { masked } from './cTypes';
import { IDENT, NAME_START } from './names';

/*
 * O que um pedaço de C ou C++ devolve à memória: free(p), delete p, e as chamadas de funções do programa que fazem isso por
 * dentro (libera(lista)). O pedaço é seguido comando por comando, sem valores, só com de onde veio cada ponteiro. Conta o free
 * que roda com certeza, havendo o que liberar. Na função que procura um nó e tira só ele, ninguém sabe qual foi, e ela não conta.
 */

export interface Release {
  /** O ponteiro liberado, com o valor que tinha antes. Com links, o do primeiro nó. */
  path: Path;
  /** Um laço ou a recursão libera também os seguintes: os campos por onde se chega a eles. */
  links?: ReadonlySet<string>;
  /** Com links, os campos de cada nó até o que é liberado: em free(atual->dados), dados. */
  rest?: readonly string[];
}

export interface Effect {
  releases: Release[];
  /** Os lugares que receberam memória nova, talvez a que acabou de ser liberada. */
  fills: string[];
  /** Pediu memória, e não dá para dizer onde ela ficou. */
  allocates: boolean;
  /** O ponteiro continua com o valor que tinha antes do pedaço. */
  kept: (pointer: Path) => boolean;
}

/** O que precisa ser verdade para um comando rodar, visto pelo que ele libera: se lista->prox existe, lista não era NULL. */
type Need = (released: Path) => boolean;
/** undefined: ninguém sabe se roda. */
type Needs = readonly Need[] | undefined;

/** Um ponto do programa. */
interface Flow {
  state: State;
  needs: Needs;
  /** Saiu com return ou break. */
  gone: boolean;
  /** Um dos caminhos até aqui saiu antes. */
  cut: boolean;
}

const FREED = /(?<![\p{L}\p{N}_$.>])(?:(?:free|realloc)\s*(?=\()|delete\b\s*(?:\[\s*\])?)/gu;
/** p = x, p->prox = x; e p += 1, p++ e ++p, que guardam uma conta. */
const ASSIGNED = new RegExp(`(?<![\\p{L}\\p{N}_$])(${PLACE})\\s*(?:(=)(?!=)\\s*|\\+\\+|--|[-+*/%&|^]=)|(?:\\+\\+|--)\\s*(${PLACE})`, 'gu');
const ALLOCATES = /\b(?:malloc|calloc|realloc|strdup|new|make_unique|make_shared)\b/g;
const GIVES = /^(?:\([^()]*\)\s*)?(?:(?:malloc|calloc|realloc|strdup)\s*\(|new\b)/;
/** Funções da biblioteca que não pedem memória para o programa. */
const KEEPS_MEMORY = /^(?:free|f?printf|puts|f?putc|putchar|f?scanf|f?getc|getchar|fgets|fclose|fflush|system|exit|mem(?:set|cpy|cmp|move)|str(?:n?cpy|n?cmp|n?cat|len|chr)|f?abs|sqrt|pow|floor|ceil|s?rand|time|assert|size|empty|front|back|top|at|begin|end|length|c_str|get|move|swap|max|min)$/;

/** source: o texto do programa, para as funções chamadas. result: no que deu a condição que abre o pedaço, se ele começa com uma. */
export function effectOf(code: string, source: string, result?: boolean): Effect {
  const piece: Fn = { name: '', params: [], header: '', body: masked(code).replace(HEADER, ''), method: false };
  return new Walk(piece, new Program(source), [], result);
}

class Program extends Functions {
  private readonly walks = new Map<Fn, Walk>();

  /** running: as funções que já estão sendo seguidas, para a recursão não girar. */
  walk(fn: Fn, running: readonly string[]): Walk {
    const known = this.walks.get(fn) ?? new Walk(fn, this, running);
    this.walks.set(fn, known);
    return known;
  }
}

const pointerOf = (r: Release): Path => (r.rest ?? []).reduce((of, name) => field(of, name), r.path);

/** O que cada lugar guarda, escrito com o que existia no começo. */
class State {
  private readonly values: Map<string, Path | undefined>;
  /** Os campos em que alguém escreveu: por outro ponteiro, pode ter sido no mesmo nó. */
  private readonly written: Set<string>;

  constructor(
    /** Onde mora um nome da função: dentro de um método, ele pode ser um campo do objeto. */
    private readonly place: (name: string) => Path,
    /** O nome já tinha valor no começo? */
    private readonly given: (name: string) => boolean,
    from?: State,
  ) {
    this.values = new Map(from?.values);
    this.written = new Set(from?.written);
  }

  copy(): State {
    return new State(this.place, this.given, this);
  }

  /** O que o lugar guarda. undefined: ninguém sabe. */
  value(path: Path): Path | undefined {
    const at = this.at(path);
    if (!at) return undefined;
    const text = textOf(at);
    if (this.values.has(text)) return this.values.get(text);
    if (at.kind === 'name') return this.given(at.name) ? at : undefined;
    return at.kind === 'field' && this.written.has(at.name) ? undefined : at;
  }

  /** O lugar, com o que está em cada ponteiro do caminho. */
  private at(path: Path): Path | undefined {
    if (path.kind === 'name') return this.place(path.name);
    const inPlace = path.kind === 'address' || (path.kind === 'field' && !path.arrow);
    const of = inPlace ? this.at(path.of) : this.value(path.of);
    return of && rebuilt({ ...path, of: named('') }, () => of, (i) => this.index(i));
  }

  private index(i: string): string | undefined {
    if (i === ALL || /^\d+$/.test(i)) return i;
    if (!new RegExp(`^${IDENT}$`, 'u').test(i)) return undefined;
    const value = this.value(named(i));
    return value?.kind === 'name' ? value.name : undefined;
  }

  set(path: Path, value: Path | undefined): void {
    const at = this.at(path);
    if (path.kind === 'field') this.forget([path.name]);
    if (at) this.values.set(textOf(at), value);
  }

  /** Alguém escreveu nestes campos, e ninguém sabe em que nó. */
  forget(fields: Iterable<string>): void {
    for (const name of fields) {
      this.written.add(name);
      for (const text of this.values.keys()) if (text.endsWith(`->${name}`) || text.endsWith(`.${name}`)) this.values.set(text, undefined);
    }
  }

  /** Depois de um if, vale o que os dois lados dizem igual. */
  joined(other: State): State {
    const both = this.copy();
    for (const name of other.written) both.written.add(name);
    for (const text of new Set([...this.values.keys(), ...other.values.keys()])) {
      const [a, b] = [this.values.get(text), other.values.get(text)];
      if (!a || !b || textOf(a) !== textOf(b)) both.values.set(text, undefined);
    }
    return both;
  }
}

/** Uma função, ou um pedaço de código, seguida do começo ao fim. */
class Walk implements Effect {
  releases: Release[] = [];
  readonly fills: string[] = [];
  allocates = false;
  /** Os campos em que a função escreve. */
  readonly writes = new Set<string>();
  /** Tudo o que recebeu valor: o que um laço mudou não se sabe depois dele. */
  private readonly changed: Path[] = [];
  /** As chamadas à própria função. */
  private readonly again: { given: (Path | undefined)[]; needs: readonly Need[] }[] = [];
  private readonly end: Flow;

  constructor(
    private readonly fn: Fn,
    private readonly program: Program,
    private readonly running: readonly string[],
    private result?: boolean,
  ) {
    this.end = { state: this.start(false), needs: [], gone: false, cut: false };
    this.run(parseStatements(fn.body), this.end);
    if (this.again.length > 0) this.releases = this.releases.map((r) => this.repeated(r));
  }

  kept = (pointer: Path): boolean => {
    const now = this.end.state.value(pointer);
    return now !== undefined && textOf(now) === textOf(pointer);
  };

  /** anywhere: no meio de um laço, em que as variáveis da função já têm valor. */
  private start(anywhere: boolean): State {
    const { name, params, method, body } = this.fn;
    const own = (n: string) => params.includes(n) || n === 'this' || name === '';
    return new State((n) => (method && !own(n) && !declaresName(body, n) ? field(named('this'), n) : named(n)), (n) => anywhere || own(n));
  }

  private run(list: readonly Statement[], flow: Flow): void {
    for (const s of list) if (!flow.gone) this.step(s, flow);
  }

  private step(s: Statement, flow: Flow): void {
    const { result } = this;
    this.result = undefined;
    switch (s.kind) {
      case 'simple':
        this.simple(s.code, flow);
        flow.gone ||= LEAVES.test(s.code);
        return;
      case 'block':
        this.run(s.body, flow);
        return;
      case 'maybe':
        this.simple(s.test, flow);
        this.fork(flow, [s.body, undefined], [undefined, undefined]);
        return;
      case 'if': {
        this.simple(s.test, flow);
        const ran = result ? s.then : s.other;
        if (result !== undefined) {
          if (ran) this.step(ran, flow);
          return;
        }
        const asked = this.program.nullTest(s.test, this.fn);
        const pointer = asked && flow.state.value(asked.path);
        const needs = pointer && flow.needs && [...flow.needs, (r: Path) => passes(r, pointer)];
        this.fork(flow, [s.then, asked?.alive ? needs : undefined], [s.other, asked?.alive ? undefined : needs]);
        return;
      }
      default:
        this.loop(s, flow);
    }
  }

  /** Os dois lados de um if, com o que precisa valer para cada um rodar. */
  private fork(flow: Flow, ...sides: [Statement | undefined, Needs][]): void {
    const ends = sides.map(([body, needs]): Flow => {
      const side: Flow = { state: flow.state.copy(), needs, gone: false, cut: false };
      if (body) this.step(body, side);
      return side;
    });
    const [on, other] = ends.filter((e) => !e.gone);
    const cut = ends.some((e) => e.gone || e.cut);
    flow.cut ||= cut;
    // Se um lado saiu, daqui para baixo só roda o outro: if (p == NULL) return;
    if (!on) flow.gone = true;
    else if (!other) Object.assign(flow, { state: on.state, needs: on.needs });
    else Object.assign(flow, { state: on.state.joined(other.state), needs: cut ? undefined : flow.needs });
  }

  private loop(s: Extract<Statement, { kind: 'loop' | 'each' }>, flow: Flow): void {
    const loop = s.kind === 'loop' ? s : undefined;
    if (loop) this.simple(loop.init, flow);
    const [released, changed, filled] = [this.releases, this.changed.length, this.fills.length];
    if (loop) this.simple(loop.test, flow);
    /** Uma volta, com o que ela libera. whole: ela sempre vai até o fim. */
    const turn = (state: State, needs: Needs) => {
      this.releases = [];
      const end: Flow = { state, needs, gone: false, cut: false };
      this.step(s.body, end);
      if (loop && !end.gone) this.simple(loop.step, end);
      return { releases: this.releases, state, whole: !end.gone && !end.cut, end };
    };

    const asked = loop && this.program.nullTest(loop.test, this.fn);
    const head = asked?.alive ? asked.path : undefined;
    const first = flow.state.copy();
    const pointer = head && first.value(head);
    let needs: Needs;
    // As posições por onde o laço passa: todas, em for (i = 0; i < n; i++) e em for (No *p : v).
    const counter = s.kind === 'each' ? s.name : counterOf(s);
    if (loop?.after) needs = flow.needs;
    else if (pointer) needs = flow.needs && [...flow.needs, (r) => passes(r, pointer)];
    else if (counter) {
      needs = flow.needs && [...flow.needs, (r) => textOf(r).includes(`[${ALL}]`)];
      const of = s.kind === 'each' ? parsePath(s.of) : undefined;
      first.set(named(counter), s.kind === 'each' ? of && { kind: 'index', of, at: ALL } : named(ALL));
    }
    const one = turn(first, needs);
    let all = counter && !one.whole ? [] : one.releases;
    if (head && pointer && flow.needs) {
      // Uma volta qualquer, para saber para onde o laço anda: atual = atual->prox.
      const node = this.start(true).value(head);
      const any = node && turn(this.start(true), [(r) => passes(r, node)]);
      const next = any?.whole ? any.end.state.value(head) : undefined;
      const links = next && node && fieldsAfter(next, node);
      if (any && node && links?.length === 1) {
        const each = any.releases.flatMap((r): Release[] => {
          const rest = r.links ? undefined : fieldsAfter(r.path, node);
          return rest ? [{ path: pointer, links: new Set(links), rest }] : [];
        });
        all = [...each.filter((r) => flow.needs?.every((need) => need(pointerOf(r)))), ...one.releases.filter((r) => r.links)];
      }
    }
    this.releases = [...released, ...all];
    for (const path of this.changed.slice(changed)) flow.state.set(path, undefined);
    if (this.fills.length > filled) this.allocates = true;
    if (!one.whole) Object.assign(flow, { needs: undefined, cut: true });
  }

  /** Um comando sem outro dentro: o que ele libera, chama e guarda. */
  private simple(code: string, flow: Flow): void {
    for (const m of code.matchAll(FREED)) {
      const open = m.index + m[0].length;
      const text = m[0].startsWith('delete') ? /^[^,;)}]*/.exec(code.slice(open))?.[0] : splitArguments(code.slice(open + 1, closing(code, open)))[0];
      this.release({ path: parsePath(text ?? '') }, flow);
    }
    for (const m of code.matchAll(CALLED)) this.call(m, code, flow);
    const declares = DECLARES.test(code);
    let placed = 0;
    for (const m of code.matchAll(ASSIGNED)) {
      const place = (m[1] ?? m[3]).replace(declares ? /^[*\s]+/ : '', '');
      const to = parsePath(place);
      if (!to) continue;
      const value = m[2] ? code.slice(m.index + m[0].length) : '';
      if (GIVES.test(value) && !/\[[^\]]*[^\w\s\]]/.test(place)) {
        placed++;
        this.fills.push(place.trim());
      }
      // a = b = NULL: a não recebe o que b tinha.
      const [, piece = '', chain] = /^((?:[^,;([{=]|\([^()]*\)|\[[^\]]*\])*)(=(?!=))?/.exec(value) ?? [];
      const from = chain ? undefined : parsePath(piece);
      this.write(to, from && flow.state.value(from), flow);
    }
    if ((code.match(ALLOCATES) ?? []).length > (this.fn.name === '' ? placed : 0)) this.allocates = true;
  }

  private write(to: Path, value: Path | undefined, flow: Flow): void {
    if (to.kind === 'field') this.writes.add(to.name);
    this.changed.push(to);
    flow.state.set(to, value);
  }

  private release(r: Omit<Release, 'path'> & { path: Path | undefined }, flow: Flow): void {
    const path = r.path && flow.state.value(r.path);
    if (path && flow.needs?.every((need) => need(pointerOf({ ...r, path })))) this.releases.push({ ...r, path });
  }

  private call(m: RegExpExecArray, code: string, flow: Flow): void {
    const [text, object, arrow, name] = m;
    if (WORD.test(name)) return;
    const open = m.index + text.length - 1;
    const given = splitArguments(code.slice(open + 1, closing(code, open)));
    if (name === this.fn.name) {
      // A função que chama ela mesma faz no próximo nó o que faz neste.
      const values = given.map((g) => parsePath(g)).map((path) => path && flow.state.value(path));
      if (flow.needs) this.again.push({ given: values, needs: flow.needs });
      return;
    }
    if (this.running.includes(name)) return;
    const callees = this.program.functions(name, object !== undefined || this.fn.method);
    const walks = this.running.length < MAX_DEPTH ? callees.map((f) => this.program.walk(f, [...this.running, this.fn.name])) : [];
    // Uma função de fora do programa, que não seja um construtor que ninguém escreveu.
    if (walks.length === 0 ? !KEEPS_MEMORY.test(name) && !/\bnew\s+$/.test(code.slice(0, m.index)) : walks.some((w) => w.allocates)) this.allocates = true;
    const [only, ...others] = walks;
    if (only && others.length === 0 && !only.allocates) for (const r of only.releases) this.release({ ...r, path: passed(r.path, callees[0], given, object, arrow) }, flow);
    for (const w of walks) {
      flow.state.forget(w.writes);
      for (const f of w.writes) this.writes.add(f);
    }
    // f(&x) pode guardar outra coisa em x.
    for (const g of given) {
      const to = g.startsWith('&') ? parsePath(g.slice(1)) : undefined;
      if (to) this.write(to, undefined, flow);
    }
  }

  /** Um free da função que chama a si mesma com um vizinho do que recebeu: ele roda também nos vizinhos. */
  private repeated(r: Release): Release {
    for (const [k, param] of this.fn.params.entries()) {
      const rest = r.links ? undefined : fieldsAfter(r.path, named(param));
      const links = this.again.flatMap(({ given, needs }) => {
        const to = given[k];
        const steps = to && needs.every((need) => need(to)) ? fieldsAfter(to, named(param)) : undefined;
        return steps?.length === 1 ? steps : [];
      });
      if (rest && links.length > 0) return { path: named(param), links: new Set(links), rest };
    }
    return r;
  }
}

/** O contador do for que passa por todas as posições: int i = 0; i < n; i++. */
function counterOf(s: Extract<Statement, { kind: 'loop' }>): string | undefined {
  const name = new RegExp(`^\\s*(${IDENT})\\s*(?:<|!=)[^&|]+$`, 'u').exec(s.test)?.[1];
  if (!name) return undefined;
  const fromZero = new RegExp(`${NAME_START}${name}\\s*=\\s*0\\s*(?:,|$)`, 'u').test(s.init);
  return fromZero && new RegExp(`^\\s*(?:${name}\\s*(?:\\+\\+|\\+=\\s*1)|\\+\\+\\s*${name})\\s*$`, 'u').test(s.step) ? name : undefined;
}
