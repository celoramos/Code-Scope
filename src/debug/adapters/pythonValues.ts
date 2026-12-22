import { IDENT } from '../../model/names';
import type { DapVariable } from '../dap';

/*
 * O que o debugpy mostra para os valores que não são número, texto, coleção nem objeto do aluno.
 * Formatos observados no debugpy real (Python 3.12):
 *   iterador:  "<list_iterator object at 0x...>", "<zip object at 0x...>", sem filhos
 *   função:    fica fora da lista de locais, dentro do grupo "function variables" (as classes, em "class
 *              variables"); numa lista, a posição que guarda função também vai para o grupo
 *   Queue:     "<queue.Queue object at 0x...>", com um filho "queue" (deque na Queue, list na LifoQueue e
 *              na PriorityQueue)
 *   array:     "array('i', [3, 1])", só com itemsize e typecode: os itens não vêm
 */

/** Texto padrão de um objeto, sem endereço, módulo, caminho de arquivo nem número da thread. */
export function opaqueText(text: string): string {
  return text
    .replace(/(?:, defined|(?<=\brunning)) at [^<>]*(?=>)/g, '')
    .replace(/ at 0x[0-9a-fA-F]+/g, '')
    .replace(/^<(generator|coroutine|async_generator) object /, '<$1 ')
    .replace(/ object(?=[\s;>])/, '')
    .replace(/^(<(?:(?:un)?locked )?)(?:\w+\.)+(?=\w)/, '$1')
    .replace(/ name='[^']*[\\/]([^'\\/]+)'/, " name='$1'")
    .replace(/\b(started|stopped)( daemon)? \d+/, '$1');
}

const CALLABLE = new Set(['function', 'builtin_function_or_method', 'builtin_method', 'method', 'method-wrapper', 'type', 'ABCMeta', 'EnumType', 'EnumMeta']);

/** Função ou classe guardada numa variável. */
export const isCallable = (v: DapVariable): boolean => CALLABLE.has(v.type ?? '') && v.value.startsWith('<');

const OWN_NAME = new RegExp(`^<(?:function|built-in function|class) '?(?:[^'<>]*\\.)?(${IDENT})'?>$`, 'u');

/** A variável tem o nome da própria função ou classe: é o def dela, e não uma cópia com outro nome. */
export const isOwnName = (v: DapVariable): boolean => OWN_NAME.exec(v.value)?.[1] === v.name;

/** Grupo em que o debugpy põe as funções e as classes, longe das outras variáveis. */
export const isGroup = (v: DapVariable): boolean => v.name === 'function variables' || v.name === 'class variables';

/** O módulo queue guarda os itens num campo; na do asyncio, o campo é _queue. */
const QUEUES: Record<string, 'queue' | 'stack' | 'heap'> = { Queue: 'queue', LifoQueue: 'stack', PriorityQueue: 'heap' };

export function heldList(v: DapVariable): { fields: string[]; role: 'queue' | 'stack' | 'heap' } | undefined {
  const role = v.variablesReference > 0 && v.value.startsWith('<') ? QUEUES[v.type ?? ''] : undefined;
  return role && { fields: ['queue', '_queue'], role };
}
