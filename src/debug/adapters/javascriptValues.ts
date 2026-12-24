import { balanced } from '../../model/condition';
import { IDENT } from '../../model/names';
import type { DapVariable } from '../dap';
import type { VariableShape } from './adapter';

/*
 * O que o js-debug mostra para os valores que não são número, texto, array ou objeto literal.
 * Formatos observados no debugger real (Node 24):
 *   typed array, Buffer, arguments: "Uint8Array(2) [3, 1, buffer: ArrayBuffer(2), ...]"
 *   subclasse de Array: "Pilha(2) [1, 2]"; de Map: "Mapa(1) {size: 1, a => 1}"; de Set: "Conj(1) {size: 1, 1}"
 *   Date e RegExp: type "object", sem filhos ("Wed Dec 31 1969 21:00:00 GMT-0300 (...)", "/a(b)/g")
 *   Promise: "Promise {[[PromiseState]]: 'fulfilled', [[PromiseResult]]: 5}"
 *   gerador: type é o nome da função, "fibo {[[GeneratorState]]: 'suspended'}"
 *   Proxy: type "Object", "Proxy(Array) {0: 1}"
 *   função: o código dela ("(a, b) => a + b", "ƒ soma(a, b) { ... }", "class No { ... }")
 */

/** Tamanho fixo: os arrays tipados, o Buffer do Node e o arguments de uma função. */
const FIXED_ARRAY = /^(?:(?:Big)?(?:Ui|I)nt\d+(?:Clamped)?Array|Float\d+Array|Buffer|Arguments)$/;
const NAMED_ARRAY = new RegExp(`^(${IDENT})\\((\\d+)\\) \\[`, 'u');
const SIZED = new RegExp(`^(${IDENT})\\((\\d+)\\) \\{size: \\d+(.*)$`, 'su');

/** Array tipado ou subclasse de Array, Map e Set; undefined para o resto. */
export function namedCollection(v: DapVariable): VariableShape | undefined {
  if (v.variablesReference <= 0) return undefined;
  const list = NAMED_ARRAY.exec(v.value);
  if (list) return { kind: 'sequence', length: Number(list[2]), collection: FIXED_ARRAY.test(list[1]) ? 'array' : 'list' };
  const sized = SIZED.exec(v.value);
  if (!sized) return undefined;
  const length = Number(sized[2]);
  // Com itens, a seta do primeiro diz que é Map. Vazia, só sobra o nome da classe.
  const map = length > 0 ? /^, .*? => /s.test(sized[3]) : !/set|conj/i.test(sized[1]);
  if (map) return { kind: 'map', length };
  return length === 0 ? { kind: 'empty-list', collection: 'set' } : { kind: 'sequence', length, collection: 'set' };
}

/** Objetos da linguagem que não têm campos para o aluno ver: aparecem pelo nome. */
const OPAQUE = new Set(['ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'WeakMap', 'WeakSet', 'WeakRef', 'Math', 'JSON', 'Intl', 'Reflect', 'Atomics', 'global', 'console']);
const ITERATOR = /^(?:(?:Array|Map|Set|String|RegExp ?String|Segment) ?Iterator|Iterator Helper)$/;
const WRAPPER = /^(?:Number|String|Boolean|BigInt|Symbol) \(/;

/** Texto curto de um valor embutido na linguagem (data, promessa, gerador...); undefined para o resto. */
export function builtinText(v: DapVariable): string | undefined {
  const type = v.type ?? '';
  if (type === 'symbol') return v.value;
  // Data e expressão regular não têm filhos. O nome do fuso por extenso não acrescenta nada.
  if (type === 'object' && v.variablesReference <= 0 && v.value !== 'null') return v.value.replace(/( GMT[+-]\d{4}) \(.*\)$/, '$1');
  if (v.variablesReference <= 0) return undefined;
  const promise = /^Promise \{\[\[PromiseState\]\]: '(\w+)'(?:, \[\[PromiseResult\]\]: ([^\n]*))?/.exec(v.value);
  if (promise) {
    const result = (promise[2] ?? '').replace(v.value.includes('\n') ? /$^/ : /\}$/, '');
    return `Promise <${promise[1]}${promise[1] !== 'pending' && result ? `: ${result}` : ''}>`;
  }
  const generator = /\{\[\[GeneratorState\]\]: '(\w+)'\}$/.exec(v.value);
  if (generator) return `${type} <${generator[1]}>`;
  const proxy = /^Proxy\([^)]*\)/.exec(v.value);
  if (proxy) return proxy[0];
  if (ITERATOR.test(type)) return type;
  if (WRAPPER.test(v.value)) return v.value;
  return OPAQUE.has(type) ? (/^[^\s{]+/.exec(v.value)?.[0] ?? type) : undefined;
}

/** "Function", "AsyncFunction", "GeneratorFunction"; "function" é o getter de uma propriedade. */
export const isFunction = (v: DapVariable): boolean => /^(?:Async)?(?:Generator)?Function$|^function$/.test(v.type ?? '') && v.variablesReference > 0;

/** Função de uma linha até este tamanho aparece inteira. */
const MAX_FUNCTION_TEXT = 60;
const ARROW = new RegExp(`^(?:async\\s*)?(?:\\(|${IDENT}\\s*=>)`, 'u');
const CLASS_NAME = new RegExp(`^class\\s+(?!extends\\b)(${IDENT})`, 'u');

/** O valor de uma função é o código dela inteiro: fica o começo, que diz o nome e o que ela recebe. */
export function functionText(code: string): string {
  const line = (text: string) => text.replace(/\s+/g, ' ');
  if (/^class\b/.test(code)) {
    const name = CLASS_NAME.exec(code)?.[1];
    return name ? `class ${name}` : 'class';
  }
  const arrow = ARROW.test(code);
  if (arrow && !code.includes('\n') && code.length <= MAX_FUNCTION_TEXT) return code;
  const open = code.indexOf('(');
  const single = arrow && open !== 0 && !/^async\s*\(/.test(code);
  const params = open < 0 || single ? undefined : balanced(code, open);
  const head = single ? code.slice(0, code.indexOf('=>')).trim() : params === undefined ? code.split('\n')[0] : code.slice(0, open + params.length + 2);
  if (!arrow) return line(head);
  const body = code.slice(code.indexOf('=>', head.length) + 2).trim();
  return `${line(head)} => ${body.startsWith('{') ? '{…}' : '…'}`;
}
