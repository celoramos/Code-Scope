import type { DapStackFrame, DapVariable } from '../dap';
import { rubyBraced } from '../../model/braced';
import { NAME_END, NAME_START } from '../../model/names';
import { asInteger, IDENT, type CollectionRole, type VariableShape } from './adapter';
import { cut, translatedAdapter, type Ask, type Page, type Reader, type Translated } from './translated';

/*
 * Ruby pelo rdbg (extensão KoichiSasada.vscode-rdbg, sessão "rdbg"). Formatos observados no
 * debug 1.11 com o Ruby 4.0:
 *   escopos:   "Local variables" e "Global variables" (as do Ruby, sem as constantes)
 *   quadros:   "Object#usa", "Conta#depositar", "Conta.criar", "block in Object#usa", "rescue in ...", "<main>"
 *   valores:   quase todos têm filhos, até o 7 ("#class"); o value é o inspect, e o type é a classe
 *   Array:     indexedVariables é o tamanho; os itens só vêm com filter "indexed"
 *   Hash:      um filho por entrada, com a chave escrita como no código (":nome", "\"a\"")
 *   objeto:    '#<Conta:0x0000... @dono="Ana">', um filho por campo ("@dono"); o endereço é a identidade
 *   Struct:    "#<struct Ponto x=1, y=2>", um filho por membro; Data só mostra "#class"
 *   Set:       "Set[1, 2]", só com "#class"
 *   interno:   "%self", "%return", "%raised"
 *   erro:      uma expressão que falha responde com o próprio erro, como se fosse o valor
 * Nenhum filho traz evaluateName.
 */

const ADDRESS = /^#<[\w:]+:(0x[0-9a-f]+)/;
const ERROR = /^#<[\w:]+:\s*(.*)>$/s;
/** Classes cujo inspect também tem "#<Nome: ...>" e que não são erro. */
const NOT_ERRORS = /^(?:Date|DateTime|Enumerator|Ractor|IO|File|Method|UnboundMethod|Proc|Set)$/;

/** Métodos que só leem. */
const PURE =
  /^(?:size|length|count|empty\?|nil\?|zero\?|even\?|odd\?|positive\?|negative\?|include\?|member\?|key\?|has_key\?|value\?|any\?|all\?|none\?|first|last|min|max|sum|abs|floor|ceil|round|to_[acfhirs]|to_sym|to_str|upcase|downcase|capitalize|strip|reverse|sort|uniq|start_with\?|end_with\?|between\?|is_a\?|kind_of\?|instance_of\?|eql\?|equal\?|respond_to\?|fetch|dig|at|index|keys|values|class|ord|chr|succ|pred|modulo)$/;
const WORDS = new Set(['and', 'or', 'not', 'nil', 'true', 'false', 'self']);

/** Só lê o programa? Em Ruby, "continua" pode ser uma variável ou uma chamada: vale o que o painel já mostra. */
export function rubyReads(part: string, names: ReadonlySet<string>): boolean {
  if (/#\{|`/.test(part)) return false;
  const code = part.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""');
  if (/[{}|]|<<|=~|!~|(?<![\p{L}\p{N}_])(?:do|defined\?|new)(?![\p{L}\p{N}_])/u.test(code)) return false;
  if (code.replace(/[=!]==?|<=>|[<>]=/g, ' ').includes('=')) return false;
  for (const m of code.matchAll(/(&?\.|::|@{1,2}|\$|:)?\s*([\p{L}_][\p{L}\p{N}_]*[?!]?)(\s*\()?/gu)) {
    const [, before, name, called] = m;
    if (before?.endsWith('.')) {
      if (!PURE.test(name)) return false;
    } else if (before && before !== '::') continue;
    else if (called || !(WORDS.has(name) || names.has(name) || /^\p{Lu}/u.test(name))) return false;
  }
  return true;
}

/** Pilha ou fila, pelo código. Em Ruby os parênteses são opcionais: p.pop, f << 1. */
export function rubyRole(source: string, name: string): CollectionRole | undefined {
  const n = name.replace(/\$/g, '\\$');
  const has = (method: string) => new RegExp(`${NAME_START}${n}\\s*(?:\\.\\s*(?:${method})${NAME_END}|${method.includes('push') ? '<<' : '$^'})`, 'u').test(source);
  const [pushes, unshifts, pops, shifts] = [has('push|append'), has('unshift|prepend'), has('pop'), has('shift')];
  if ((pops && shifts) || (pushes && unshifts)) return { role: 'deque', topFirst: false };
  if (pushes && shifts) return { role: 'queue', topFirst: false };
  if (pushes && pops) return { role: 'stack', topFirst: false };
  return undefined;
}

const shortName = (type: string) => type.split('::').pop() ?? type;
const plain = (v: DapVariable, shape: VariableShape): Translated => ({ ...v, variablesReference: 0, shape });
const text = (v: DapVariable, value = v.value) => plain({ ...v, value }, { kind: 'scalar', value });
const callable = (v: DapVariable) => plain(v, { kind: 'scalar', value: 'function', callable: true });

/** Itens de um Array: o rdbg devolve nil para posições além do fim, então o pedido para no tamanho. */
const items = async (v: DapVariable, page: Page | undefined, ask: Ask) => {
  const length = v.indexedVariables ?? 0;
  const start = page?.start ?? 0;
  const count = Math.min(page?.count ?? length, length - start);
  return count > 0 ? ask.raw(v, { filter: 'indexed', start, count }) : [];
};

/** Só o que é do programa: "#class", "#length" e os outros são do rdbg. */
const own = async (v: DapVariable, ask: Ask) => (await ask.raw(v)).filter((c) => !c.name.startsWith('#'));

const list = (v: DapVariable, collection: 'list' | 'set' = 'list'): Translated => {
  const length = v.indexedVariables ?? 0;
  return length === 0 ? { ...plain(v, { kind: 'empty-list', ...(collection === 'set' ? { collection } : {}) }), value: '[]' } : { ...v, shape: { kind: 'sequence', length, collection } };
};

async function readObject(v: DapVariable, ask: Ask): Promise<Translated> {
  const type = shortName(v.type ?? '');
  const date = /^#<Date(?:Time)?:\s*(\S+)/.exec(v.value)?.[1];
  if (date) return text(v, date);
  const address = ADDRESS.exec(v.value)?.[1];
  const message = address ? undefined : ERROR.exec(v.value)?.[1];
  if (message !== undefined && !NOT_ERRORS.test(type) && (/(?:Error|Exception|Interrupt)$/.test(type) || (await ask.evaluate(`${v.evaluateName ?? v.name}.is_a?(Exception)`))?.value === 'true')) {
    return { ...v, value: type, shape: { kind: 'object', type }, error: { type, message } };
  }
  // Data só entrega os campos por to_h.
  const data = v.value.startsWith('#<data ') ? await ask.evaluate(`${v.evaluateName ?? v.name}.to_h`) : undefined;
  if (data) return { ...v, variablesReference: data.variablesReference, value: type, shape: { kind: 'object', type } };
  const fields = v.variablesReference > 0 ? await own(v, ask) : [];
  // Sem campos e sem "#<", o texto é o valor: 1..3, (3/2), 2026-12-24 09:22:02.
  if (fields.length === 0 && !v.value.startsWith('#<')) return text(v);
  return { ...v, value: type, shape: { kind: 'object', type, ...(address ? { id: address } : {}) } };
}

const reader: Reader = {
  failed: (v) => /^#<(?:NameError|NoMethodError|SyntaxError)[:>]/.test(v.value),

  read(v, ask) {
    if (v.name === '%self') {
      // No topo do arquivo, self é o "main" do Ruby; no corpo de uma classe, a própria classe.
      if (v.value === 'main' || v.type === 'Class' || v.type === 'Module') return undefined;
      return readObject({ ...v, name: 'self', evaluateName: 'self' }, ask);
    }
    if (/^[%#]/.test(v.name) || v.name === '_raised') return undefined;
    v = { ...v, evaluateName: v.evaluateName ?? v.name };
    switch (v.type) {
      case 'Array':
        return list(v);
      case 'Hash':
        return { ...v, shape: { kind: 'map', length: v.namedVariables && v.variablesReference > 0 ? v.namedVariables : 0 } };
      case 'Set':
        return ask.evaluate(`${v.evaluateName}.to_a`).then((a) => (a ? list({ ...a, name: v.name, evaluateName: v.evaluateName }, 'set') : { ...v, shape: { kind: 'skip' } }));
      case 'Integer': {
        const n = asInteger(v.value);
        return n === undefined ? text(v) : plain(v, { kind: 'integer', value: n });
      }
      // Texto com quebra de linha vem em pedaços: "a\n" + "b".
      case 'String':
        return text(v, v.value.replace(/(?<!\\)"\s*\+\s*"/g, ''));
      case 'Float':
      case 'Symbol':
      case 'NilClass':
      case 'TrueClass':
      case 'FalseClass':
      case 'Range':
      case 'Regexp':
        return text(v);
      case 'Proc':
      case 'Method':
        return callable(v);
      case 'Class':
      case 'Module':
        return plain(v, { kind: 'scalar', value: v.value, callable: true });
    }
    return readObject(v, ask);
  },

  async children(v, page, ask) {
    const path = v.evaluateName ?? v.name;
    if (v.shape.kind === 'sequence') return (await items(v, page, ask)).map((c) => ({ ...c, evaluateName: `${v.type === 'Array' && v.shape.kind === 'sequence' && v.shape.collection === 'set' ? `${path}.to_a` : path}[${c.name}]` }));
    const kids = await own(v, ask);
    // As chaves de texto vêm entre aspas e os símbolos com ":"; "@x" é campo de uma classe que herda de Hash.
    if (v.shape.kind === 'map') return cut(kids.filter((c) => !c.name.startsWith('@')).map((c) => ({ ...c, evaluateName: `${path}[${c.name}]` })), page);
    return kids.map((c) => {
      const name = c.name.replace(/^:/, '');
      return { ...c, name, evaluateName: name.startsWith('@') ? `${path}.instance_variable_get(:${name})` : `${path}.${name}` };
    });
  },
};

/** Os nomes entre barras do bloco em que a linha está: do |k, v| ou { |x| x * 2 }. */
export function blockParams(lines: readonly string[], line: number): string[] {
  const listed = (text = '') => /(?:\{|(?<![\p{L}\p{N}_.])do)\s*\|([^|]*)\|/u.exec(text)?.[1];
  const names = (list: string | undefined) => (list ?? '').replace(/=[^,)]*/g, '').match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [];
  const inline = listed(lines[line - 1]);
  if (inline !== undefined) return names(inline);
  const braced = rubyBraced(lines.join('\n')).split('\n');
  let depth = 0;
  for (let row = line - 2; row >= 0; row--) {
    const code = braced[row].replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$/g, '');
    depth += code.split('{').length - code.split('}').length;
    if (depth <= 0) continue;
    // Um if ou um while no meio do caminho também abre: o bloco é o mais de fora.
    depth = 0;
    if (/(?<![\p{L}\p{N}_.])do(?:\s*\|[^|]*\|)?\s*(?:#.*)?$|\{\s*(?:\|[^|]*\|)?\s*(?:#.*)?$/u.test(lines[row])) return names(listed(lines[row]));
  }
  return [];
}

/** "Conta#depositar" é método, "Object#usa" é uma função solta, "block in ..." não tem nome. */
function frameName(name: string): string {
  if (/^block\b/.test(name)) return '<lambda>';
  const bare = name.replace(/^(?:(?:rescue|ensure) in\s+)+/, '');
  if (/^<(?:main|top |class:|module:)/.test(bare)) return '<module>';
  return bare.replace(/^(?:Object|Kernel)#/, '').replace(/^.*::/, '').replace('#', '.');
}

/** O rescue e o corpo da classe têm um quadro só deles, em cima do quadro em que estão: para o aluno é a mesma chamada. */
function frames(all: DapStackFrame[]): DapStackFrame[] {
  return all.flatMap((f, i) => (i > 0 && /^(?:rescue|ensure) in\b|^<(?:class|module):/.test(all[i - 1].name) ? [] : [{ ...f, name: frameName(f.name) }]));
}

/** Globais com $ e constantes, que o rdbg não lista: as que o código cria. */
function outerNames(source: string): string[] {
  const assigned = source.matchAll(new RegExp(`^[ \\t]*(\\$${IDENT}|\\p{Lu}[\\p{L}\\p{N}_]*)\\s*(?:[-+*/|&]|\\|\\|)?=(?![=~>])\\s*(?!(?:Struct|Class|Module)\\.new|Data\\.define)`, 'gmu'));
  return [...new Set([...assigned].map((m) => m[1]))];
}

export const rubyAdapter = translatedAdapter(
  {
    id: 'ruby',
    label: 'Ruby',
    debugTypes: ['rdbg', 'ruby_lsp', 'Ruby'],
    extensions: ['.rb'],
    localScopes: (scopes) => scopes.filter((s) => /^local/i.test(s.name)),
    outerNames,
    looseGlobals: true,
    unborn: 'nil',
    frames,
    braced: rubyBraced,
    readsOnly: rubyReads,
    truthy: (e) => `!!(${e})`,
    returnValue: (v) => (v.name === '_return' ? { value: v.value, pending: true } : undefined),
    blockParams,
    // O return de dentro de um bloco para na linha e de novo quando o bloco acaba.
    repeatsStops: /^\s*(?:return|next|break)\b/,
    identityExpr: (a, b) => `${a}.equal?(${b})`,
    collectionRole: rubyRole,
  },
  reader,
);
