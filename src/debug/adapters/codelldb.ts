import type { DapVariable } from '../dap';
import type { Session } from '../dapCollector';
import type { LanguageAdapter } from './adapter';
import { cAdapter } from './c';

/*
 * C e C++ pelo CodeLLDB (vadimcn.vscode-lldb), comum no macOS. As respostas são trocadas pelo formato do gdb,
 * que o adaptador do C já lê. Observado no CodeLLDB 1.12.3 real:
 *   ponteiro:  value é o valor apontado ("7", "{valor:10, ...}"), e o endereço vem em memoryReference; NULL é
 *              "<null>" e o que não aponta para nada é "<invalid address>"
 *   referência: "int &" com o valor; "No *&" com "{0x0000007fca1ffa30}" e o ponteiro num filho "&p"
 *   coleções:  "size=3", com os itens e um filho "[raw]"; std::stack e std::queue são "{c:size=2}", com os itens
 *              dentro do filho "c"; cada entrada de std::map é um par, com os filhos first e second
 *   expressão: sem prefixo, passa por um tradutor para Python que lê "notas" como "not as" e não conhece
 *              sizeof nem cast; com /nat, é C e C++ de verdade
 */

const POINTER = /\*(?:\s*const)?$|\(\*\)(?:\[\d+\])+$/;
const POINTER_REFERENCE = /^(.*\*)(?:\s*const)?\s*&$/;
const WRAPPER = /^(?:const )?std::(?:__\w+::)?(?:stack|queue|priority_queue)</;
const MAP = /^(?:const )?std::(?:__\w+::)?(?:unordered_)?(?:multi)?map</;
const VECTOR = /^(?:const )?std::(?:__\w+::)?vector<(?!bool\b)/;
const TREE = /^(?:const )?std::(?:__\w+::)?(?:unordered_)?(?:multi)?(?:map|set)</;
/**
 * O CodeLLDB ignora o pedido de "só os 50 primeiros": lista tudo, por até 5 s. Medido: um std::set de 400 itens
 * já leva isso, e um std::deque de 30 mil. Daqui para cima, o vector é lido pelo endereço dos itens, e os outros
 * mostram só o tamanho.
 */
const MAX_LISTED = 2000;
const MAX_TREE = 300;
/** Tamanho que nenhum programa de estudo tem: a coleção ainda não foi criada, e o que está ali é lixo. */
const GARBAGE_SIZE = 2 ** 31;
/** Onde começam os itens de um std::vector: no libc++ (macOS) e no libstdc++. */
const FIRST_ITEM = ['__begin_', '_M_impl._M_start'];
/** Cada entrada de um std::map é um pedido a mais; o que ainda não foi criado diz ter bilhões delas. */
const MAX_ENTRIES = 200;
/** Os tipos de um byte, que ele escreve só como letra: 'a', '\n', ''' e '\xff'. */
const ONE_BYTE = /^(?:const )?(?:(?:un)?signed char|char|u?int8_t)(?:\s*&)?$/;
const ESCAPES: Record<string, number> = { '0': 0, a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, e: 27 };
/** A memória não pôde ser lida: não há valor para mostrar. */
const UNREADABLE = /^<(?:read memory|parent failed)/;

/** Uma variável, um campo ou uma posição: m, p->itens, turma[1]. */
const PLAIN_PATH = /^[\p{L}_$][\p{L}\p{N}_$]*(?:(?:\.|->)[\p{L}_$][\p{L}\p{N}_$]*|\[[^[\]]*\])*$/u;

const native = (expression: string) => (expression.startsWith('/') ? expression : `/nat ${expression}`);

/** As posições de "m,[2]" vêm com o nome "/nat m,[2][0]", que ele mesmo não entende: em C, é m[0]. */
const pathInC = (path: string) => path.replace(/^\/nat\s+/, '').replace(/^(.+?),\[\d+\](?=\[)/, (_, base: string) => (PLAIN_PATH.test(base) ? base : `(${base})`));

function asGdb(v: DapVariable): DapVariable {
  const type = (v.type ?? '').trim();
  if (UNREADABLE.test(v.value) || sizeOf(v) >= GARBAGE_SIZE) return { ...v, type: undefined, variablesReference: 0 };
  const through = POINTER_REFERENCE.exec(type);
  if (through) return { ...v, type: through[1], value: shortAddress(v.value.replace(/[{}]/g, '')) };
  if (!POINTER.test(type)) return { ...v, value: letterAsGdb(v.value, type) ?? v.value };
  if (v.value === '<null>') return { ...v, value: '0x0', variablesReference: 0 };
  if (!v.memoryReference) return v;
  const address = shortAddress(v.memoryReference);
  return { ...v, value: v.value.startsWith('"') ? `${address} ${v.value}` : address };
}

/** "'\xff'" vira "255 '\377'". undefined para o que não é um byte. */
function letterAsGdb(value: string, type: string): string | undefined {
  const text = ONE_BYTE.test(type) ? /^'(.+)'$/su.exec(value)?.[1] : undefined;
  if (text === undefined) return undefined;
  const code = ESCAPES[/^\\(\w)$/.exec(text)?.[1] ?? ''] ?? (/^\\x[0-9a-f]+$/i.test(text) ? parseInt(text.slice(2), 16) : text.codePointAt(0));
  if (code === undefined || code > 255) return undefined;
  const letter = /^\\\w$/.test(text) && code > 0 ? text : /^['\\]$/.test(text) ? `\\${text}` : text.length > 1 ? `\\${code.toString(8).padStart(3, '0')}` : text;
  return `${/^(?:const )?u/.test(type) || code < 128 ? code : code - 256} '${letter}'`;
}

const sizeOf = (v: DapVariable) => Number(/^\{?(?:c:)?size=(\d+)/.exec(v.value)?.[1] ?? 0);

/** 0x0000007fca1ffa30 e 0x7FCA1FFA30 são o mesmo lugar. */
const shortAddress = (address: string) => address.toLowerCase().replace(/^0x0+(?=[0-9a-f])/, '0x');

function fromCodeLldb(session: Session): Session {
  /** Referências cujos filhos moram um nível abaixo, no filho com este nome. */
  const inside = new Map<number, RegExp>();
  const maps = new Set<number>();
  /** Grandes demais para listar, com a expressão do std::vector; sem ela, ficam fechadas. */
  const large = new Map<number, string | undefined>();
  let frameId: number | undefined;
  const open = async (variablesReference: number, page: object = {}): Promise<DapVariable[]> => {
    const res = (await session.customRequest('variables', { ...page, variablesReference })) as { variables?: DapVariable[] };
    return res?.variables ?? [];
  };
  const note = (v: DapVariable): DapVariable => {
    const type = (v.type ?? '').trim();
    if (v.variablesReference > 0) {
      if (WRAPPER.test(type)) inside.set(v.variablesReference, /^c$/);
      else if (POINTER_REFERENCE.test(type)) inside.set(v.variablesReference, /^&/);
      else if (MAP.test(type)) maps.add(v.variablesReference);
      if (sizeOf(v) > (TREE.test(type) ? MAX_TREE : MAX_LISTED)) large.set(v.variablesReference, VECTOR.test(type) ? (v.evaluateName ?? v.name) : undefined);
    }
    return asGdb(v.evaluateName === undefined ? v : { ...v, evaluateName: pathInC(v.evaluateName) });
  };
  /** O par vira a entrada como no gdb: o nome é a chave, entre colchetes. */
  const entry = async (pair: DapVariable): Promise<DapVariable | undefined> => {
    if (pair.variablesReference <= 0) return undefined;
    const kids = (await open(pair.variablesReference).catch(() => [])).map(note);
    const [key, value] = ['first', 'second'].map((name) => kids.find((k) => k.name === name));
    return key && value ? { ...value, name: `[${cAdapter.formatElement(key)}]` } : undefined;
  };
  const firstItems = async (vector: string, count: number): Promise<DapVariable[]> => {
    for (const field of FIRST_ITEM) {
      try {
        const res = await session.customRequest('evaluate', { expression: native(`${vector}.${field},[${count}]`), frameId, context: 'watch' });
        if (res?.variablesReference > 0) return await open(res.variablesReference);
      } catch {
        // O nome do campo é da outra biblioteca padrão.
      }
    }
    return [];
  };
  return {
    async customRequest(command: string, args?: { variablesReference: number; expression: string; frameId?: number; count?: number }) {
      frameId = args?.frameId ?? frameId;
      if (command === 'evaluate') {
        const res = await session.customRequest(command, { ...args, expression: native(args?.expression ?? '') });
        if (res?.result === undefined) return res;
        const { value, ...rest } = note({ ...res, name: '', value: res.result });
        return { ...rest, result: value };
      }
      if (command !== 'variables' || !args) return session.customRequest(command, args);
      const { variablesReference, ...page } = args;
      if (large.has(variablesReference)) {
        const vector = large.get(variablesReference);
        return { variables: vector === undefined ? [] : (await firstItems(vector, args.count ?? MAX_ENTRIES)).map(note) };
      }
      const field = inside.get(variablesReference);
      const holder = field && (await open(variablesReference)).find((k) => field.test(k.name));
      const kids = (await open(holder ? holder.variablesReference : variablesReference, page)).filter((k) => k.name !== '[raw]');
      const read = maps.has(variablesReference) ? (await Promise.all(kids.slice(0, MAX_ENTRIES).map(entry))).filter((k) => k !== undefined) : kids.map(note);
      return { variables: cAdapter.normalize?.(read) ?? read };
    },
  };
}

export const codeLldbAdapter: LanguageAdapter = {
  ...cAdapter,
  debugTypes: ['lldb'],
  translate: fromCodeLldb,
  expression: native,
  // O ponteiro sozinho responde com o valor apontado: quem diz se é NULL é a pergunta.
  truthy: (expression) => `!!(${expression})`,
  // static dentro da função: o gdb põe junto das locais; aqui é outro escopo.
  outerScopes: (scopes) => scopes.filter((s) => /^static$/i.test(s.name)),
  pointerSequence(v, length) {
    const read = cAdapter.pointerSequence?.(v, length);
    return read && { ...read, items: (n) => `${v.evaluateName ?? v.name},[${n}]` };
  },
};
