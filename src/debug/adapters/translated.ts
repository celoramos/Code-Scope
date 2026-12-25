import type { DapScope, DapVariable } from '../dap';
import type { Session } from '../dapCollector';
import { numericIndex, type LanguageAdapter, type VariableShape } from './adapter';

/*
 * PHP, Ruby, Lua, Dart e Rust não cabem em "olhar o texto do valor": o PHP chama lista e dicionário
 * de array, o Ruby manda até o número 7 com filhos, o Lua só entrega os itens a quem pede com filtro.
 * Aqui a sessão de debug passa por um tradutor: cada variável volta com o que ela é (shape), com os
 * itens chamados "0", "1"..., as entradas de dicionário chamadas pela chave e sem o que é interno do
 * debugger. O resto do coletor lê essa sessão como a de qualquer outra linguagem.
 */

/** Variável já traduzida: o debugger mandou o texto, e o leitor da linguagem disse o que ela é. */
export interface Translated extends DapVariable {
  shape: VariableShape;
  /** Texto legível de um objeto que não é do aluno (uma data, por exemplo). */
  text?: string;
  /** Erro que o programa capturou e guardou nesta variável. */
  error?: { type: string; message?: string };
}

export interface Page {
  start: number;
  count: number;
}

/** O que o leitor pode pedir ao debugger. Cada pedido igual é feito uma vez só por parada. */
export interface Ask {
  /** Filhos como o debugger manda. */
  raw(v: { variablesReference: number }, extra?: object): Promise<DapVariable[]>;
  /** Valor de uma expressão no quadro parado; undefined quando ela dá erro. */
  evaluate(expression: string): Promise<DapVariable | undefined>;
  /** Uma variável como texto curto: 2, "Ana", [1, 2, …]. */
  text(v: DapVariable): Promise<string>;
  /** Linhas do arquivo parado. */
  lines: readonly string[];
}

export interface Reader {
  /** Escopos do quadro, quando os do debugger precisam de ajuste. */
  scopes?(scopes: DapScope[]): DapScope[];
  /** A resposta de uma expressão é o erro que ela deu (o rdbg responde com o próprio erro). */
  failed?(v: DapVariable): boolean;
  /** O que a variável é; undefined esconde a que é do debugger, e não do programa. */
  read(v: DapVariable, ask: Ask, parent?: Translated): Promise<Translated | undefined> | Translated | undefined;
  /** Itens, entradas ou campos de uma variável, com os nomes que o painel usa. */
  children(v: Translated, page: Page | undefined, ask: Ask): Promise<DapVariable[]>;
}

/** Itens e campos mostrados quando uma coleção aparece dentro de outra, só como texto. */
const PREVIEW = 3;
/** Página pedida quando ninguém diz quantos itens quer. */
const WHOLE: Page = { start: 0, count: 100 };

export function translating(session: Session, reader: Reader, lines: readonly string[]): Session {
  const known = new Map<number, Translated>();
  const answers = new Map<string, Promise<DapVariable[]>>();
  let frameId: number | undefined;

  const ask: Ask = {
    lines,
    text: async (v) => v.value,
    raw(v, extra = {}) {
      const key = `${v.variablesReference} ${JSON.stringify(extra)}`;
      const answer = answers.get(key) ?? Promise.resolve(session.customRequest('variables', { variablesReference: v.variablesReference, ...extra })).then((r: { variables?: DapVariable[] }) => r?.variables ?? []);
      answers.set(key, answer);
      return answer;
    },
    async evaluate(expression) {
      try {
        const res = await session.customRequest('evaluate', { expression, frameId, context: 'watch' });
        const v = res?.result === undefined ? undefined : fromResult(res, expression);
        return v && !reader.failed?.(v) ? v : undefined;
      } catch {
        return undefined;
      }
    },
  };

  ask.text = async (v) => {
    const read = await translate(v);
    return read ? preview(read) : v.value;
  };

  const translate = async (v: DapVariable, parent?: Translated): Promise<Translated | undefined> => {
    const read = await reader.read(v, ask, parent);
    if (!read) return undefined;
    // O texto com quebra de linha cabe numa linha, como se escreve no código.
    if (read.shape.kind === 'scalar' && /[\r\n]/.test(read.value)) {
      read.value = read.value.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
      read.shape = { ...read.shape, value: read.value };
    }
    if (read.variablesReference > 0) known.set(read.variablesReference, read);
    return read;
  };

  const childrenOf = async (parent: Translated, page?: Page): Promise<Translated[]> => {
    const kids = await reader.children(parent, page, ask);
    return (await Promise.all(kids.map((k) => translate(k, parent)))).filter((k) => k !== undefined);
  };

  /** "{nome: "Ana", nota: 9}": o texto de uma coleção ou de um objeto guardado dentro de uma coleção. */
  const preview = async (v: Translated, depth = 1): Promise<string> => {
    const { shape } = v;
    if (shape.kind !== 'sequence' && shape.kind !== 'map' && shape.kind !== 'object') return v.value;
    const total = shape.kind === 'object' ? undefined : shape.length;
    const [open, close] = shape.kind === 'sequence' ? ['[', ']'] : shape.kind === 'map' ? ['{', '}'] : [`${shape.type} {`, '}'];
    if (total === 0) return open + close;
    if (depth === 0) return `${open}…${close}`;
    const kids = await childrenOf(v, shape.kind === 'sequence' ? { start: 0, count: Math.min(total ?? PREVIEW, WHOLE.count) } : undefined);
    const shown = await Promise.all(kids.slice(0, PREVIEW).map(async (k) => (shape.kind === 'sequence' ? '' : `${k.name.replace(/^:/, '')}: `) + (await preview(k, depth - 1))));
    return `${open}${shown.join(', ')}${(total ?? kids.length) > shown.length ? ', …' : ''}${close}`;
  };

  /** Coleção dentro de coleção vira texto; a matriz (só listas dentro) quem desenha é o coletor. */
  const withPreviews = async (parent: Translated, kids: Translated[]): Promise<Translated[]> => {
    if (parent.shape.kind !== 'sequence' && parent.shape.kind !== 'map') return kids;
    const rows = parent.shape.kind === 'map' || kids.every((k) => k.shape.kind === 'sequence' || k.shape.kind === 'empty-list');
    return Promise.all(
      kids.map(async (k) => {
        const text = k.shape.kind === 'map' || (k.shape.kind === 'sequence' && !rows) || (k.shape.kind === 'object' && parent.shape.kind === 'map' && k.text === undefined);
        return text ? { ...k, value: await preview(k) } : k;
      }),
    );
  };

  return {
    async customRequest(command: string, args?: { variablesReference?: number; filter?: string; start?: number; count?: number; frameId?: number }) {
      if (command === 'scopes') {
        frameId = args?.frameId;
        const res = await session.customRequest(command, args);
        return reader.scopes ? { ...res, scopes: reader.scopes(res.scopes) } : res;
      }
      if (command === 'evaluate') {
        const res = await session.customRequest(command, args);
        if (res?.result === undefined) return res;
        const answer = fromResult(res, (args as { expression?: string }).expression ?? '');
        if (reader.failed?.(answer)) throw new Error(answer.value);
        const v = await translate(answer);
        return v ? { ...res, ...v, result: v.value } : res;
      }
      if (command !== 'variables') return session.customRequest(command, args);
      const parent = known.get(args?.variablesReference ?? 0);
      if (!parent) {
        const all = await ask.raw({ variablesReference: args?.variablesReference ?? 0 });
        return { variables: (await Promise.all(all.map((v) => translate(v)))).filter((v) => v !== undefined) };
      }
      const page = args?.count !== undefined ? { start: args.start ?? 0, count: args.count } : undefined;
      return { variables: await withPreviews(parent, await childrenOf(parent, page)) };
    },
  };
}

function fromResult(res: { result: string; type?: string; variablesReference?: number; indexedVariables?: number; namedVariables?: number; memoryReference?: string }, expression: string): DapVariable {
  const { result, variablesReference, ...rest } = res;
  return { ...rest, name: expression, value: result, variablesReference: variablesReference ?? 0, evaluateName: expression };
}

/** Só a página pedida de uma lista de filhos que o debugger entregou inteira. */
export const cut = (kids: DapVariable[], page: Page | undefined): DapVariable[] => (page ? kids.slice(page.start, page.start + page.count) : kids);

const read = (v: DapVariable) => v as Partial<Translated>;

/** O que um adaptador traduzido não precisa escrever: as respostas já vêm prontas do leitor. */
export function translatedAdapter(own: Pick<LanguageAdapter, 'id' | 'label' | 'debugTypes' | 'extensions' | 'localScopes'> & Partial<LanguageAdapter>, reader: Reader): LanguageAdapter {
  return {
    translate: (session, lines) => translating(session, reader, lines),
    shape: (v) => read(v).shape ?? { kind: 'skip' },
    elementIndex: numericIndex,
    formatElement: (v) => {
      const { shape } = read(v);
      return shape?.kind === 'sequence' && shape.length !== 0 ? (/^\[/.test(v.value) ? v.value : '[…]') : v.value;
    },
    mapEntry: (child) => ({ key: child.name, value: child.value }),
    isNull: (v) => /^(?:null|nil|None|NULL)$/.test(v.value),
    libraryText: async (v) => read(v).text,
    caughtError: (v) => read(v).error,
    saysUnread: true,
    ...own,
  };
}
