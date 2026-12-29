import type { DapVariable } from '../dap';
import { luaBraced } from '../../model/braced';
import { isSafe } from '../../model/condition';
import { NAME_END, NAME_START } from '../../model/names';
import { asInteger, asLibrary, IDENT, type CollectionRole, type VariableShape } from './adapter';
import { cut, translatedAdapter, type Ask, type Reader, type Translated } from './translated';

/*
 * Lua pelo lua-debug (extensão actboy168.lua-debug, sessão "lua"). Formatos observados no
 * lua-debug 2.3 com o Lua 5.4:
 *   escopos:  "Parameter", "Local", "Upvalue" (com o _ENV), "Global" (marcado como caro) e "Standard"
 *   quadros:  "(main)" é o arquivo; método vem só com o nome: "depositar"
 *   tabela:   lista, dicionário e objeto são a mesma coisa. indexedVariables é o tamanho da parte de
 *             lista mais um, e esses itens ("[001]", "[002]"...) só vêm com filter "indexed", a partir
 *             da posição 1; sem filtro vêm as chaves com nome e "[metatable]"
 *   função:   value "./mais.lua:8", a linha em que ela foi escrita
 *   interno:  "(for state #1)", "(temporary)", "_ENV"
 */

const PURE = /^(?:type|tostring|tonumber|rawequal|math\.(?:abs|max|min|floor|ceil|sqrt|fmod)|string\.(?:len|sub|upper|lower|byte))$/;
const LINE = /:(\d+)$/;
const METHOD = new RegExp(`\\bfunction\\s+(${IDENT})[.:]${IDENT}`, 'u');

/** Pilha ou fila, pelo código: table.remove(t) tira do fim; table.remove(t, 1), do começo. */
export function luaRole(source: string, name: string): CollectionRole | undefined {
  const n = name.replace(/\$/g, '\\$');
  const called = (rest: string) => new RegExp(`\\btable\\.remove\\s*\\(\\s*${n}\\s*${rest}\\)`, 'u').test(source);
  if (called(',\\s*1\\s*')) return { role: 'queue', topFirst: false };
  if (called('') || called(`,\\s*#\\s*${n}\\s*`) || new RegExp(`${NAME_START}${n}\\s*\\[\\s*#\\s*${n}\\s*\\]\\s*=\\s*nil${NAME_END}`, 'u').test(source)) return { role: 'stack', topFirst: false };
  return undefined;
}

const plain = (v: DapVariable, shape: VariableShape): Translated => ({ ...v, variablesReference: 0, shape });

/** Tamanho da parte de lista de uma tabela. */
const listLength = (v: DapVariable) => Math.max(0, (v.indexedVariables ?? 1) - 1);

const named = async (v: DapVariable, ask: Ask) => (await ask.raw(v)).filter((c) => c.name !== '[metatable]');

/** "[005]" vira "5"; "saldo" fica como está. */
const keyOf = (name: string) => name.replace(/^\[0*(\d+)\]$/, '$1');

/**
 * Classe de um objeto feito com setmetatable. Lua não guarda o nome dela, mas a metatabela tem os
 * métodos, e cada um diz a linha em que foi escrito: "function Conta:depositar(v)".
 */
async function classOf(v: DapVariable, ask: Ask): Promise<string | undefined> {
  const meta = (await ask.raw(v)).find((c) => c.name === '[metatable]');
  if (!meta) return undefined;
  for (const c of await ask.raw(meta)) {
    if (c.type !== 'function') continue;
    const name = METHOD.exec(ask.lines[Number(LINE.exec(c.value)?.[1]) - 1] ?? '')?.[1];
    if (name) return name;
  }
  return undefined;
}

/** A tabela que serve de classe: só tem funções e o __index. A que acabou de nascer, {}, o código já diz. */
const isClass = (v: DapVariable, fields: DapVariable[], ask: Ask) =>
  fields.length > 0 ? fields.every((c) => c.type === 'function' || c.name === '__index') : ask.lines.some((l) => METHOD.exec(l)?.[1] === v.name);

async function readTable(v: DapVariable, ask: Ask): Promise<Translated | undefined> {
  const length = listLength(v);
  const type = await classOf(v, ask);
  if (type) return { ...v, value: type, shape: { kind: 'object', type } };
  const fields = await named(v, ask);
  if (length === 0 && isClass(v, fields, ask)) return undefined;
  if (length === 0 && fields.length === 0) return { ...plain(v, { kind: 'empty-list' }), value: '[]' };
  if (fields.length === 0) return { ...v, shape: { kind: 'sequence', length, collection: 'list', first: 1 } };
  return { ...v, shape: { kind: 'map', length: length + fields.length } };
}

const reader: Reader = {
  // Sem local, a variável é global: num programa de iniciante, quase todas são.
  scopes: (scopes) => scopes.map((s) => (/^global$/i.test(s.name) ? { ...s, expensive: false } : s)),

  read(v, ask) {
    if (v.name.startsWith('(') || v.name === '_ENV' || v.name === '_G') return undefined;
    switch (v.type) {
      case 'table':
        return readTable(v, ask);
      case 'function':
      case 'c function':
        return plain(v, { kind: 'scalar', value: 'function', callable: true });
      case 'userdata':
        return { ...v, shape: { kind: 'skip' } };
    }
    const n = asInteger(v.value);
    return plain(v, n !== undefined && v.type !== 'string' ? { kind: 'integer', value: n } : { kind: 'scalar', value: v.value });
  },

  async children(v, page, ask) {
    const items = async (start: number, count: number) => {
      const found = count > 0 ? await ask.raw(v, { filter: 'indexed', start: start + 1, count }) : [];
      return found.map((c, i) => ({ ...c, name: String(start + i) }));
    };
    const length = listLength(v);
    if (v.shape.kind === 'sequence') return items(page?.start ?? 0, Math.min(page?.count ?? length, length - (page?.start ?? 0)));
    const fields = (await named(v, ask)).map((c) => ({ ...c, name: keyOf(c.name) }));
    if (v.shape.kind === 'object') return fields;
    const listed = (await items(0, Math.min(length, 100))).map((c) => ({ ...c, name: String(Number(c.name) + 1) }));
    return cut([...listed, ...fields], page);
  },
};

export const luaAdapter = translatedAdapter(
  {
    id: 'lua',
    label: 'Lua',
    debugTypes: ['lua'],
    extensions: ['.lua'],
    localScopes: (scopes) => scopes.filter((s) => /^(?:parameter|local)$/i.test(s.name)),
    outerScopes: (scopes) => scopes.filter((s) => /^(?:upvalue|global)$/i.test(s.name)),
    looseGlobals: true,
    braced: luaBraced,
    truthy: (e) => `not not (${e})`,
    // conta:sacar(5) roda código do aluno, mesmo quando o nome parece o de uma função que só lê.
    readsOnly: (part) => !new RegExp(`:\\s*${IDENT}\\s*\\(`, 'u').test(part) && isSafe(part, PURE),
    // Função escrita em C (table.sort) vem como "label", sem arquivo.
    frames: (frames) =>
      frames.map((f) => (f.presentationHint === 'label' ? asLibrary(f) : { ...f, name: f.name === '(main)' ? '<module>' : /^\(|^\?$/.test(f.name) ? '<lambda>' : f.name })),
    identityExpr: (a, b) => `rawequal(${a}, ${b})`,
    collectionRole: luaRole,
    // idade['Ana'] = 20, idade[nome] = 20 e cor.nome = 'azul': a tabela vazia vai ser um dicionário.
    emptyIsMap: (source, name) => new RegExp(`${NAME_START}${name}(?:\\[\\s*["'][^\\]]*\\]|\\.${IDENT})\\s*=(?!=)`, 'u').test(source),
  },
  reader,
);
