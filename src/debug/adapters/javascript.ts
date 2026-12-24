import type { DapVariable } from '../dap';
import { asInteger, methodsCalledOn, numericIndex, splitEntry, type CollectionRole, type LanguageAdapter, type VariableShape } from './adapter';
import { IDENT } from '../../model/names';
import { builtinText, functionText, isFunction, namedCollection } from './javascriptValues';

/*
 * JavaScript e TypeScript pelo debugger que já vem no VS Code (js-debug).
 * Formatos observados no debugger real (teste de integração, VS Code 1.143):
 *   escopos:   um "Block" para cada let/const de laço ou if, do mais interno
 *              para fora, depois "Local" e "Global" (caro)
 *   array:     value "(5) [5, 1, 4, 2, 8]", type "Array", sem indexedVariables;
 *              filhos "0".."4", "length" e "[[Prototype]]"
 *   número:    value "5", type "number"; texto: value "'abc'", type "string"
 *   Node:      o módulo CommonJS traz this, __dirname, __filename, exports,
 *              module e require como locais
 * Todo array de JavaScript cresce e encolhe, então é desenhado como lista.
 */

// "(5) [1, 2, ...]" nas variáveis; "Array(5)", sem os itens, no valor devolvido.
const ARRAY_VALUE = /^(?:Array)?\s*\((\d+)\)\s*(?:\[|$)/;
/** Variáveis que o Node põe em todo módulo e que o aluno não escreveu. */
const NODE_MODULE_NAMES = new Set(['this', '__dirname', '__filename', 'exports', 'module', 'require']);

export function javascriptRole(source: string, name: string): CollectionRole | undefined {
  const ops = new Set(methodsCalledOn(source, name).map((c) => c.method));
  // push + shift: entra no fim, sai do começo. push + pop: entra e sai pelo fim.
  if (ops.has('push') && ops.has('shift')) return { role: 'queue', topFirst: false };
  if (ops.has('push') && ops.has('pop')) return { role: 'stack', topFirst: false };
  return undefined;
}

export const javascriptAdapter: LanguageAdapter = {
  id: 'javascript',
  truthy: (expression) => `!!(${expression})`,
  label: 'JavaScript',
  debugTypes: ['pwa-node', 'node', 'node-terminal', 'pwa-chrome', 'chrome', 'pwa-msedge', 'msedge', 'pwa-extensionHost'],
  extensions: ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx'],

  localScopes(scopes) {
    // O "e" de um catch fica num escopo próprio ("Catch Block").
    const own = scopes.filter((s) => /^(block|local|catch)\b/i.test(s.name));
    // Fora das funções, num módulo ES (Node com "type": "module", .mjs) ou num script do navegador, as
    // variáveis do topo ficam em "Module" ou "Script", não em "Local": sem isto, o painel ficava vazio.
    // Dentro de uma função esse escopo guarda as globais, como um Closure, e fica de fora.
    if (!scopes.some((s) => /^local\b/i.test(s.name))) own.push(...scopes.filter((s) => /^(module|script)\b/i.test(s.name)));
    return own;
  },
  // Dentro de uma função, as variáveis do módulo e do closure que ela usa (a lista do topo, o n do contador).
  outerScopes: (scopes) => (scopes.some((s) => /^local\b/i.test(s.name)) ? scopes.filter((s) => /^(closure|module|script)\b/i.test(s.name)) : []),

  shape(v): VariableShape {
    // Dentro de um método, this é o objeto: esse sim interessa.
    if (v.name === 'this' ? !isClassInstance(v) : NODE_MODULE_NAMES.has(v.name)) return { kind: 'skip' };
    const m = ARRAY_VALUE.exec(v.value);
    if (m && v.variablesReference > 0) return { kind: 'sequence', length: Number(m[1]), collection: 'list' };
    const named = v.type === 'Set' || v.type === 'Map' ? undefined : namedCollection(v);
    if (named) return named;
    const builtin = builtinText(v);
    if (builtin !== undefined) return { kind: 'scalar', value: builtin };
    if (isClassInstance(v)) return { kind: 'object', type: v.type ?? '' };
    // Objeto literal ({sol: 1}) e Map são os dicionários do JavaScript.
    if (v.variablesReference > 0 && v.type === 'Object' && v.value.startsWith('{')) return { kind: 'map' };
    // Set: "Set(2) {size: 2, 3, 1}"; os itens vêm como "0", "1"..., ao lado de "size" e "[[Prototype]]".
    if (v.type === 'Set') {
      const n = Number(/^Set\((\d+)\)/.exec(v.value)?.[1] ?? 0);
      return n === 0 || v.variablesReference <= 0 ? { kind: 'empty-list', collection: 'set' } : { kind: 'sequence', length: n, collection: 'set' };
    }
    if (v.variablesReference > 0 && v.type === 'Map') return { kind: 'map', length: Number(/^Map\((\d+)\)/.exec(v.value)?.[1] ?? 0) };
    // Callback, op = soma: a que o arquivo define com este nome sai depois, em dropDefinitions.
    if (isFunction(v) && v.type !== 'function') return { kind: 'scalar', value: functionText(v.value), callable: true };
    if (v.variablesReference > 0) return { kind: 'skip' };
    if (v.type === 'number') {
      const n = asInteger(v.value);
      return n !== undefined ? { kind: 'integer', value: n } : { kind: 'scalar', value: v.value };
    }
    if (v.type === 'string' || v.type === 'boolean' || v.type === 'bigint') return { kind: 'scalar', value: v.value };
    if (v.value === 'null' || v.value === 'undefined') return { kind: 'scalar', value: v.value };
    return { kind: 'skip' };
  },

  setItem: (c) => numericIndex(c.name) !== undefined,
  elementIndex: numericIndex,
  // sieve[j] = true num array vazio deixa buracos, que o js-debug não lista: lidos, valem undefined.
  hole: 'undefined',
  wrappedItem: (c) => c.type === 'Object' && c.variablesReference > 0,
  isOwnName: (v) => new RegExp(`^(?:async )?(?:ƒ\\*?|class) (${IDENT})`, 'u').exec(v.value)?.[1] === v.name,
  formatElement(v) {
    if (isFunction(v)) return functionText(v.value);
    // "TypeError: falhou\n    at ...": a pilha de chamadas do erro não cabe numa posição.
    if (/Error$/.test(v.type ?? '')) return v.value.split('\n')[0];
    // "(2) [1, 2]": o tamanho antes dos itens é do debugger.
    return v.value.replace(/^\(\d+\) (?=\[)/, '');
  },
  // Objeto do Node ou do navegador (URL, Timeout): o nome, sem as entranhas dele.
  libraryText: async (v) => (v.name === 'this' ? undefined : (/^[^\s({]+/.exec(v.value)?.[0] ?? v.type)),
  collectionRole: javascriptRole,
  // O js-debug mostra, ainda dentro da função, o valor que ela está para devolver.
  returnValue: (v) => (v.name === 'Return value' ? { value: isFunction(v) ? functionText(v.value) : v.value, pending: true } : undefined),
  // "[[Prototype]]", "[[Scopes]]" e "__proto__" são do motor, não campos do aluno. O getter (type "function",
  // com minúscula) mora na classe: o js-debug lista junto, mas o objeto não guarda valor nenhum ali.
  objectFields: (fields) => fields.filter((f) => !f.name.startsWith('[[') && f.name !== '__proto__' && f.type !== 'function'),
  isNull: (v) => v.value === 'null' || v.value === 'undefined',
  // O js-debug não mostra identidade no valor; quem decide é o próprio JavaScript.
  identityExpr: (a, b) => `(${a}) === (${b})`,

  // "SyntaxError: mensagem\n    at ..." (a pilha vem junto no valor).
  caughtError(v) {
    if (!v.type || !/Error$/.test(v.type) || v.variablesReference <= 0) return undefined;
    const first = v.value.split('\n')[0];
    const m = /^([\p{L}\p{N}_$]+):\s*(.*)$/u.exec(first);
    return { type: m?.[1] ?? v.type, ...(m ? { message: m[2] } : {}) };
  },

  mapEntry(child) {
    if (child.name.startsWith('[[') || child.name === '__proto__' || child.name === 'size') return undefined;
    // Entrada de Map, dentro de [[Entries]]: "{'sol' => 1}".
    const entry = /^\{(.*)\}$/.exec(child.value);
    if (/^\d+$/.test(child.name) && entry && entry[1].includes('=>')) return splitEntry(entry[1]);
    return { key: child.name, value: javascriptAdapter.formatElement(child) };
  },
};

/** Tipos que o js-debug usa para o que não é objeto de uma classe do aluno. */
const BUILTIN_TYPES = new Set(['Object', 'Function', 'function', 'global', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'RegExp', 'Date', 'Error', 'Array', 'Symbol', 'Module']);

/** Objeto criado com new de uma classe: o js-debug põe o nome da classe em type. */
export function isClassInstance(v: DapVariable): boolean {
  return v.variablesReference > 0 && !!v.type && !BUILTIN_TYPES.has(v.type) && !/Error$/.test(v.type) && !isFunction(v) && !v.value.startsWith('ƒ');
}
