import type { ArrayVar, HeapObject, ObjectField, Reference } from '../model/snapshot';
import { className } from '../model/cTypes';
import { boxedField, type LanguageAdapter, type VariableShape } from './adapters/adapter';
import type { DapVariable } from './dap';
import type { Session } from './dapCollector';
import { hexAddress } from './places';
import { StructCells, type CellSource, type StructCell } from './structCells';

/*
 * Objetos alcançados pelas variáveis locais: os campos de cada um e quem
 * aponta para quem. É o que permite desenhar referências, listas ligadas e
 * árvores.
 *
 * A parte difícil é a identidade. Java e Python mostram um número no valor
 * ("@12", "0x...") e duas variáveis com o mesmo número são o mesmo objeto. O
 * js-debug não mostra nada, então a pergunta vai para o próprio programa:
 * evaluate("atual === inicio.proximo"). Para o mesmo objeto manter o id de um
 * passo para o outro, alignHeap (src/model/heapIdentity.ts) compara os
 * caminhos que levam a cada objeto nos dois passos.
 */

type ObjectShape = Extract<VariableShape, { kind: 'object' }>;
type Collection = Extract<VariableShape, { kind: 'sequence' | 'map' }>;

/** Objetos lidos por passo: uma lista de mil nós não deve travar o F10. */
export const MAX_OBJECTS = 40;
/** Perguntas "a === b" por passo, para debuggers sem identidade no valor. */
const MAX_EVALS = 80;
/** Perguntas "&x" por passo, uma para cada struct guardado numa variável. */
const MAX_ADDRESSES = 20;
/** Campos com array ou dicionário lidos por passo: um grafo de 40 nós com lista de vizinhos não deve travar o F10. */
export const MAX_SEQUENCE_FIELDS = 20;

/** Ids inventados quando o debugger não dá um; únicos durante toda a sessão da extensão. */
let syntheticIds = 0;

export interface HeapOptions {
  frameId: number;
  /** Classes declaradas no arquivo; sem esta lista, todo objeto é desenhado. */
  userTypes?: ReadonlySet<string>;
  /** As classes de que outra do programa herda: um ponteiro para uma delas pode apontar para um objeto da filha. */
  parents?: ReadonlySet<string>;
  /** Enums declarados no arquivo: viram a constante, não um objeto. */
  enums?: ReadonlySet<string>;
  /**
   * O array ou o dicionário guardado num campo: o texto curto que cabe no desenho do objeto e o que há dentro, para contar o
   * que muda. home: o endereço do campo; sem ele, quem pergunta só quer o texto. Sem isto, o campo mostra […] ou {…}.
   */
  contents?: (v: DapVariable, shape: Collection, home?: () => Promise<string | undefined>) => Promise<Pick<ObjectField, 'value' | 'items' | 'entries'> | undefined>;
  /** O array a que um campo leva por um ponteiro do C (int *itens), ou só o lugar, no Go (&n). undefined quando não se sabe quantos itens há. */
  pointed?: (v: DapVariable) => Promise<Pick<ObjectField, 'value' | 'items' | 'at'> | undefined>;
  /** O ponteiro com o endereço de agora: no Go, o que mora na pilha muda de lugar quando ela cresce. */
  current?: (v: DapVariable) => Promise<DapVariable>;
  /** Texto que o debugger não mostra e uma expressão lê: a std::string num gdb sem os pretty-printers. */
  indirectText?: (v: DapVariable) => Promise<string | undefined>;
  /** O endereço da variável: o struct que mora nela é o mesmo objeto para onde um ponteiro aponta. */
  addressOf?: (v: DapVariable) => Promise<string | undefined>;
  /** O endereço de um campo de um struct que mora em address, pelo mesmo motivo. */
  fieldAddress?: (type: string, address: string, field: DapVariable) => Promise<string | undefined>;
  /** O programa já devolveu a memória deste endereço, ou a deu a outro: para holder ("id do objeto.campo"), o que está lá é lixo. */
  isFreed?: (address: string, holder?: string) => boolean;
  /** De onde vêm os bytes dos structs que moram num array. */
  cells?: Pick<CellSource, 'memory' | 'sizeOf' | 'startOf' | 'bytes'>;
  /** Como o código escreve o ponteiro que não aponta para nada. */
  nullWord?: string;
}

/**
 * Lê objetos sob demanda durante um passo: as variáveis locais e as posições
 * de arrays que guardam objetos usam o mesmo contexto, então o mesmo objeto
 * tem o mesmo id onde quer que apareça.
 */
export class HeapCollector {
  private readonly ctx: HeapContext;
  private readonly cells: StructCells | undefined;

  constructor(session: Session, adapter: LanguageAdapter, opts: HeapOptions) {
    const ctx = new HeapContext(session, adapter, opts);
    this.ctx = ctx;
    this.cells =
      opts.cells &&
      new StructCells({
        ...opts.cells,
        open: async (v) => (await ctx.open(v)).fields,
        isStruct: (f) => {
          const shape = adapter.shape(f);
          return shape.kind === 'object' && !!shape.inline && (!opts.userTypes || opts.userTypes.has(shape.type));
        },
        textOf: (f) => ctx.textOf(f),
      });
  }

  /** Os structs que moram nas posições de um array. */
  async structs(array: DapVariable, items: readonly DapVariable[], home?: string): Promise<(StructCell | undefined)[]> {
    return (await this.cells?.read(array, items, home)) ?? [];
  }

  /** id do objeto guardado na variável, se for objeto de uma classe do aluno. */
  async objectId(v: DapVariable): Promise<string | undefined> {
    const shape = this.ctx.adapter.shape(v);
    // Struct guardado dentro do array (Aluno turma[3]) é o valor da célula, não uma seta para fora.
    return shape.kind === 'object' && !shape.inline && !this.ctx.freedAt(v) ? this.ctx.visit(v, shape) : undefined;
  }

  /** O endereço que a posição guarda, quando o que estava lá já foi liberado. */
  freedAt(c: DapVariable): string | undefined {
    return this.ctx.freedAt(c);
  }

  /** "Cor.AZUL" se a variável guarda uma constante de um enum do arquivo. */
  enumText(v: DapVariable): Promise<string | undefined> {
    return this.ctx.constant(v);
  }

  /** Variáveis locais que apontam para objetos (ou para null). */
  async references(locals: DapVariable[]): Promise<Reference[]> {
    const refs: Reference[] = [];
    const shapes = locals.map((v) => ({ v, shape: this.ctx.adapter.shape(v) }));
    // O struct da variável vem antes do ponteiro: o primeiro campo mora no mesmo endereço que ele, e é ele que dá o nome ao lugar.
    const ids = new Map<DapVariable, string | undefined>();
    for (const inline of [true, false]) {
      for (const { v, shape } of shapes) {
        if (shape.kind !== 'object' || !!shape.inline !== inline) continue;
        ids.set(v, await this.ctx.visit(v, inline ? { ...shape, id: (await this.ctx.addressOf(v)) ?? shape.id } : shape));
      }
    }
    for (const { v, shape } of shapes) {
      if (shape.kind === 'null') {
        refs.push({ name: v.name, ref: null });
      } else if (shape.kind === 'object') {
        const id = ids.get(v);
        if (id !== undefined) refs.push({ name: v.name, ref: id, ...(shape.address !== undefined ? { holds: true as const } : shape.inline ? { alias: true as const } : {}) });
      }
    }
    return refs;
  }

  get heap(): HeapObject[] {
    return [...this.ctx.objects.values()];
  }
}

/**
 * Arrays que são o mesmo objeto ganham o mesmo id. Java já traz o id no
 * valor; nos outros, dois arrays com o mesmo conteúdo são comparados com
 * evaluate ("a === b", "a is b").
 */
export async function linkSameArrays(
  session: Session,
  adapter: LanguageAdapter,
  arrays: { array: ArrayVar; v: DapVariable }[],
  frameId: number,
): Promise<void> {
  const sameExpr = adapter.sameArrayExpr ?? adapter.identityExpr;
  if (!sameExpr || adapter.arraysAreValues) return;
  const pending = arrays.filter((a) => !a.array.id && !a.array.rows);
  let evals = 0;
  for (let i = 0; i < pending.length; i++) {
    for (let j = 0; j < i && evals < MAX_EVALS; j++) {
      const a = pending[j];
      const b = pending[i];
      if (b.array.id || a.array.values.join('\u0000') !== b.array.values.join('\u0000')) continue;
      evals++;
      if (await evalTrue(session, frameId, sameExpr(exprOf(a.v), exprOf(b.v)))) {
        a.array.id ??= `~${++syntheticIds}`;
        b.array.id = a.array.id;
      }
    }
  }
}

class HeapContext {
  readonly objects = new Map<string, HeapObject>();
  /** As classes de cima de cada objeto lido. */
  private readonly bases = new Map<string, ReadonlySet<string>>();
  private evals = 0;
  private addresses = 0;
  private sequenceFields = 0;

  constructor(
    private readonly session: Session,
    readonly adapter: LanguageAdapter,
    private readonly opts: HeapOptions,
  ) {}

  /**
   * Constante de um enum do arquivo, como o aluno escreve: "Cor.AZUL". O
   * java-debug mostra só "Estresse$Cor@40"; aberto, a variável "lazy" tem um
   * único filho 'Estresse$Cor@40 "AZUL"', e o objeto em si tem o campo name.
   */
  async constant(v: DapVariable): Promise<string | undefined> {
    const shape = this.adapter.shape(v);
    if (shape.kind !== 'object' || !this.opts.enums?.has(shape.type)) return undefined;
    const fields = await variables(this.session, v.variablesReference);
    const lazy = fields.length === 1 ? /^\S+@\d+\s+"(.*)"$/.exec(fields[0].value)?.[1] : undefined;
    const name = lazy ?? fields.find((f) => f.name === 'name')?.value.replace(/^"(.*)"$/, '$1');
    return name ? `${shape.type}${this.adapter.enumSeparator ?? '.'}${name}` : undefined;
  }

  /** O endereço que um ponteiro guarda, quando o que estava lá já foi liberado. */
  freedAt(v: DapVariable, of?: HeapObject): string | undefined {
    const to = this.opts.isFreed && this.adapter.pointsTo?.(v);
    const address = to && hexAddress(to.address);
    return address && this.opts.isFreed?.(address, of && `${of.id}.${v.name}`) ? address : undefined;
  }

  async addressOf(v: DapVariable): Promise<string | undefined> {
    return this.opts.addressOf && this.addresses++ < MAX_ADDRESSES ? this.opts.addressOf(v) : undefined;
  }

  /** Lê o objeto (uma vez por id) e devolve o id, ou undefined se não é de uma classe do aluno. */
  async visit(v: DapVariable, shape: ObjectShape): Promise<string | undefined> {
    if (this.opts.userTypes && !this.opts.userTypes.has(shape.type)) return undefined;
    let id = await this.identify(v, shape);
    let known = this.objects.get(id);
    if (known?.type === shape.type || this.bases.get(id)?.has(shape.type)) return id;
    const whole = await this.whole(v, shape);
    if (whole) {
      [v, shape] = [whole, { ...shape, type: whole.type }];
      known = this.objects.get(id);
    }
    let read: { fields: DapVariable[]; bases: ReadonlySet<string> } | undefined;
    if (known) {
      // Um ponteiro para a classe de cima chegou antes: o objeto é o mesmo, e por este se vê ele inteiro. Um struct e o
      // primeiro campo dele também moram no mesmo endereço, e esses são dois.
      const other = `${id}:${shape.type}`;
      if (this.objects.has(other)) return other;
      read = await this.open(v);
      if (!read.bases.has(known.type)) id = other;
    }
    const obj: HeapObject = { id, type: shape.type, fields: [], ...((shape.address ?? v.evaluateName) ? { expr: shape.address ?? v.evaluateName } : {}) };
    this.objects.set(id, obj);
    if (this.objects.size > MAX_OBJECTS) {
      obj.truncated = true;
      return id;
    }

    read ??= await this.open(v);
    this.bases.set(id, read.bases);
    for (const c of read.fields) {
      const field = await this.field((await this.opts.current?.(c)) ?? c, obj);
      if (field) obj.fields.push(field);
    }
    return id;
  }

  /** O objeto inteiro, quando o ponteiro é para a classe de cima e o new foi de uma filha dela. */
  private async whole(v: DapVariable, shape: ObjectShape): Promise<(DapVariable & { type: string }) | undefined> {
    const real = this.adapter.realClass;
    if (!real || shape.inline || !this.opts.parents?.has(shape.type)) return undefined;
    const name = real.read((await this.ask(real.ask(exprOf(v))))?.value ?? '');
    const type = name && className(name);
    if (!type || type === shape.type || !this.opts.userTypes?.has(type)) return undefined;
    const found = await this.ask(`(${name} *)${exprOf(v)}`);
    return found && found.variablesReference > 0 ? { ...found, name: v.name, type } : undefined;
  }

  private async ask(expression: string): Promise<DapVariable | undefined> {
    try {
      const { result, ...rest } = (await this.session.customRequest('evaluate', { expression, frameId: this.opts.frameId, context: 'watch' })) as { result?: string; variablesReference?: number };
      return result === undefined ? undefined : { ...rest, name: expression, evaluateName: `(${expression})`, value: result, variablesReference: rest.variablesReference ?? 0 };
    } catch {
      return undefined;
    }
  }

  /** O texto de um campo de um struct que mora num array. O ponteiro fica pelo endereço: o que está lá não é lido. */
  async textOf(c: DapVariable): Promise<string> {
    const s = this.adapter.shape(c);
    if (s.kind === 'object') return (await this.constant(c)) ?? (s.inline ? `${s.type} {…}` : (s.id ?? s.type));
    if (s.kind === 'null') return this.opts.nullWord ?? c.value;
    this.sequenceFields--;
    return (await this.field(c))?.value ?? '…';
  }

  /** Os campos do objeto, com os que vêm das classes de cima ao lado dos dele, como no código. */
  async open(v: DapVariable): Promise<{ fields: DapVariable[]; bases: ReadonlySet<string> }> {
    const bases = new Set<string>();
    const own = async (list: DapVariable[]): Promise<DapVariable[]> => {
      const fields: DapVariable[] = [];
      for (const c of this.adapter.objectFields?.(list) ?? list) {
        const base = this.adapter.baseClass?.(c);
        if (base !== undefined) bases.add(base);
        fields.push(...(base === undefined ? [c] : await own(await variables(this.session, c.variablesReference))));
      }
      return fields;
    };
    return { fields: await own(await fieldsOf(this.adapter, v, (x) => variables(this.session, x.variablesReference))), bases };
  }

  /** O endereço de um campo do struct of. */
  private async homeOf(c: DapVariable, of: HeapObject | undefined): Promise<string | undefined> {
    const outer = /^0x[0-9a-f]+/.exec(of?.id ?? '')?.[0];
    return of && outer && (await this.opts.fieldAddress?.(of.type, outer, c));
  }

  /** O que há num array ou num dicionário guardado num campo; undefined depois do limite de um passo. */
  private async inside(c: DapVariable, shape: Collection, of: HeapObject | undefined): Promise<Pick<ObjectField, 'value' | 'items' | 'entries'> | undefined> {
    return this.sequenceFields++ < MAX_SEQUENCE_FIELDS ? this.opts.contents?.(c, shape, of && (() => this.homeOf(c, of))).catch(() => undefined) : undefined;
  }

  private async field(c: DapVariable, of?: HeapObject): Promise<ObjectField | undefined> {
    const freed = this.freedAt(c, of);
    if (freed) return { name: c.name, value: freed };
    const pointed = of && this.sequenceFields < MAX_SEQUENCE_FIELDS ? await this.opts.pointed?.(c).catch(() => undefined) : undefined;
    if (pointed) {
      this.sequenceFields++;
      return { name: c.name, ...pointed };
    }
    // Campo com um valor embrulhado: o T valor de um No<T> com Integer, o BigInteger, o StringBuilder.
    // O debugger mostra "Integer@41"; o valor de verdade está um nível abaixo.
    const text = this.adapter.fieldText?.(c);
    if (text !== undefined) return { name: c.name, value: text };
    const unbox = this.adapter.unbox?.(c);
    if (unbox) {
      const value = boxedField(await variables(this.session, c.variablesReference));
      if (value) return { name: c.name, value: unbox(value) };
    }
    const s = this.adapter.shape(c);
    switch (s.kind) {
      case 'object': {
        const constant = await this.constant(c);
        if (constant !== undefined) return { name: c.name, value: constant };
        const home = s.inline ? await this.homeOf(c, of) : undefined;
        const ref = await this.visit(c, home ? { ...s, id: home } : s);
        // O texto do debugger ("<__main__.No object at 0x...>", "No@13") não diz nada ao aluno: vale a classe.
        return { name: c.name, value: s.type, ...(ref !== undefined ? { ref, ...(home ? { holds: true as const } : {}) } : {}) };
      }
      case 'null':
        return { name: c.name, value: c.value, ref: null };
      case 'integer':
        return { name: c.name, value: String(s.value) };
      case 'scalar':
        // None/null/undefined num campo é uma referência vazia: a lista acaba ali.
        return this.adapter.isNull?.(c) ? { name: c.name, value: c.value, ref: null } : { name: c.name, value: s.value };
      case 'sequence': {
        if (s.length === 0) return { name: c.name, value: '[]', items: { values: [], length: 0, ...(s.collection === 'array' ? {} : { kind: s.role?.role ?? s.collection }) } };
        // Só o char[] se lê letra por letra: abrir o array de números aqui seria pedir os itens dele duas vezes.
        if (this.adapter.fieldTextFromItems?.(c, []) !== undefined && c.variablesReference > 0) {
          const chars = this.adapter.fieldTextFromItems(c, await variables(this.session, c.variablesReference));
          if (chars !== undefined) return { name: c.name, value: chars };
        }
        // Sem os itens, "[…]": o tamanho entre colchetes ("[3]") seria lido como um array com o 3 dentro.
        return { name: c.name, ...((await this.inside(c, s, of)) ?? { value: '[…]' }) };
      }
      case 'empty-list':
        return { name: c.name, value: '[]', items: { values: [], length: 0, kind: s.collection ?? 'list' } };
      case 'map':
        if (s.length === 0) return { name: c.name, value: '{}', entries: { entries: [], length: 0 } };
        // "{3}" seria lido como um conjunto com o 3 dentro.
        return { name: c.name, ...((of && (await this.inside(c, s, of))) ?? { value: '{…}' }) };
      default: {
        if (this.adapter.isNull?.(c)) return { name: c.name, value: c.value, ref: null };
        const read = await this.opts.indirectText?.(c);
        return read !== undefined ? { name: c.name, value: read } : undefined;
      }
    }
  }

  /**
   * Identidade do objeto: a do debugger; senão, a de um objeto já visto neste
   * passo que o próprio programa diz ser o mesmo. Entre passos, quem mantém o
   * id é alignHeap, pelos caminhos.
   */
  private async identify(v: DapVariable, shape: ObjectShape): Promise<string> {
    if (shape.id) return shape.id;
    const identity = this.adapter.identityExpr;
    if (identity && v.evaluateName) {
      // Mesmo texto primeiro: quase sempre é o mesmo objeto, e a primeira pergunta já acerta.
      const candidates = [...this.objects.values()]
        .filter((o) => o.type === shape.type && o.expr !== undefined)
        .sort((a, b) => Number(this.texts.get(b.id) === v.value) - Number(this.texts.get(a.id) === v.value));
      for (const o of candidates) {
        if (this.evals >= MAX_EVALS) break;
        this.evals++;
        if (await evalTrue(this.session, this.opts.frameId, identity(v.evaluateName, o.expr as string))) return o.id;
      }
    }
    const id = `~${++syntheticIds}`;
    this.texts.set(id, v.value);
    return id;
  }

  /** Texto do valor de cada objeto sem identidade, para ordenar as perguntas. */
  private readonly texts = new Map<string, string>();
}

/** Os campos do objeto. Um ponteiro os guarda um nível abaixo; um ponteiro dentro de uma interface, dois. */
export async function fieldsOf(adapter: LanguageAdapter, v: DapVariable, open: (v: DapVariable) => Promise<DapVariable[]>): Promise<DapVariable[]> {
  let fields = await open(v);
  for (let level = 0; level < 2; level++) {
    const inner = adapter.pointee?.(fields);
    if (!inner) break;
    fields = await open(inner);
  }
  return fields;
}

function exprOf(v: DapVariable): string {
  return v.evaluateName ?? v.name;
}

/** Pergunta ao programa se a expressão é verdadeira; erro (variável que não existe mais) conta como não. */
async function evalTrue(session: Session, frameId: number, expression: string): Promise<boolean> {
  try {
    const res = (await session.customRequest('evaluate', { expression, frameId, context: 'watch' })) as { result?: string };
    return res.result === 'true' || res.result === 'True';
  } catch {
    return false;
  }
}

async function variables(session: Session, variablesReference: number): Promise<DapVariable[]> {
  // Objeto sem campo nenhum: não há o que abrir.
  if (variablesReference <= 0) return [];
  const res = (await session.customRequest('variables', { variablesReference })) as { variables?: DapVariable[] };
  return res.variables ?? [];
}
