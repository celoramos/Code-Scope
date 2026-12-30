import { fieldText } from './held';
import { justFreed } from './freed';
import { isSyntheticId, objectNames, positions } from './heapIdentity';
import { MESSAGES, type Language } from './messages';
import type { HeapObject, Snapshot } from './snapshot';
import { isThrough, lineRun, toldThrough, viaOf, writtenThrough } from './through';

/*
 * Como desenhar os objetos de um passo. Uma classe que aponta para ela mesma
 * vira estrutura: com um campo assim (proximo) é lista ligada, com dois
 * (esquerda, direita) é árvore. As outras viram cartões com os campos. Em
 * todos, as variáveis aparecem como etiquetas no objeto para onde apontam:
 * duas etiquetas no mesmo cartão são duas variáveis no mesmo objeto.
 */

export interface HeapView {
  lists: ListView[];
  trees: TreeView[];
  objects: ObjectView[];
  /** Variáveis locais que apontam para null. */
  nulls: string[];
  /**
   * Objetos guardados em arrays, desenhados dentro da posição: por array, a
   * posição, os outros campos e as variáveis que apontam para aquele objeto.
   */
  cells: Record<string, CellObject[]>;
}

export interface CellObject {
  index: number;
  id: string;
  /** Campos além do valor principal, já como "nota: 8.5". */
  details: string[];
  /** Classe do objeto, quando o array mistura classes (Cachorro, Gato...). */
  type?: string;
  names: string[];
}

export interface NodeView {
  id: string;
  /** O valor que o nó guarda (o primeiro campo simples). */
  value: string;
  /** Variáveis locais que apontam para este nó. */
  names: string[];
}

export interface ListView {
  type: string;
  /** Campo que liga um nó ao seguinte: "proximo", "next". */
  link: string;
  nodes: NodeView[];
  /** A lista volta para um nó que já apareceu. */
  cycle: boolean;
}

export interface TreeNodeView extends NodeView {
  /** Filhos na ordem esquerda, direita; null onde não há filho. */
  children: (TreeNodeView | null)[];
}

export interface TreeView {
  type: string;
  links: string[];
  root: TreeNodeView;
}

export interface ObjectView {
  id: string;
  type: string;
  names: string[];
  fields: { name: string; value: string; ref?: string | null; target?: string }[];
  truncated?: boolean;
}

/** Campos que guardam o valor de um nó, em ordem de preferência; @valor no Ruby e _valor no Dart são o mesmo campo. */
const VALUE_FIELDS = /^[@_]?(valor|value|val|dado|data|info|chave|key|item|elemento|element|conteudo|content)$/i;
/** Campos de árvore que vão à esquerda e à direita. */
const LEFT = /^[@_]?(esq|esquerda|left|l|menor|filhoEsquerdo|filho_esquerdo)$/i;
const RIGHT = /^[@_]?(dir|direita|right|r|maior|filhoDireito|filho_direito)$/i;
/** Ligação para trás numa lista dupla: não conta como galho de árvore. */
const BACK = /^[@_]?(ant|anterior|prev|previous|pai|parent)$/i;

export function heapView(s: Snapshot): HeapView {
  const heap = s.heap ?? [];
  const byId = new Map(heap.map((o) => [o.id, o]));
  const names = new Map<string, string[]>();
  for (const r of s.refs ?? []) if (r.ref) names.set(r.ref, [...(names.get(r.ref) ?? []), r.name]);
  const namesOf = (id: string) => names.get(id) ?? [];

  // Campos que apontam para um objeto do mesmo tipo, por tipo.
  const selfLinks = new Map<string, Set<string>>();
  for (const o of heap) {
    for (const f of o.fields) {
      if (f.ref && byId.get(f.ref)?.type === o.type) selfLinks.set(o.type, (selfLinks.get(o.type) ?? new Set()).add(f.name));
    }
  }
  // Um campo null com o mesmo nome em outro nó do tipo também é ligação.
  const linksOf = (type: string) => [...(selfLinks.get(type) ?? [])].filter((f) => !BACK.test(f) || (selfLinks.get(type)?.size ?? 0) === 1);

  const view: HeapView = { lists: [], trees: [], objects: [], nulls: (s.refs ?? []).filter((r) => r.ref === null).map((r) => r.name), cells: {} };
  // Objeto num array aparece dentro da posição; sem cartão separado.
  for (const a of s.arrays) {
    // A classe só aparece quando o array mistura classes: é aí que ela importa (polimorfismo).
    const types = new Set((a.refs ?? []).map((id) => (id ? byId.get(id)?.type : undefined)).filter(Boolean));
    a.refs?.forEach((id, index) => {
      const o = id ? byId.get(id) : undefined;
      if (!o || !id) return;
      const main = nodeValue(o);
      const details = o.fields.filter((f) => f.ref === undefined && f.value !== main).slice(0, 2).map((f) => `${f.name}: ${f.value}`);
      (view.cells[a.name] ??= []).push({ index, id, details, names: namesOf(id), ...(types.size > 1 ? { type: o.type } : {}) });
    });
  }
  const inCells = new Set(Object.values(view.cells).flatMap((list) => list.map((c) => c.id)));
  const used = new Set<string>();
  const nodeOf = (o: HeapObject): NodeView => ({ id: o.id, value: nodeValue(o), names: namesOf(o.id) });

  for (const type of new Set(heap.map((o) => o.type))) {
    const links = linksOf(type);
    if (links.length === 0) continue;
    const nodes = heap.filter((o) => o.type === type);
    const pointed = new Set(nodes.flatMap((o) => o.fields.filter((f) => links.includes(f.name) && f.ref).map((f) => f.ref as string)));
    // Começo de cada estrutura: nó que nenhum outro nó do tipo aponta.
    const starts = [...nodes.filter((o) => !pointed.has(o.id)), ...nodes];

    if (links.length === 1) {
      const link = links[0];
      for (const start of starts) {
        if (used.has(start.id)) continue;
        const list: ListView = { type, link, nodes: [], cycle: false };
        for (let o: HeapObject | undefined = start; o; ) {
          if (used.has(o.id)) {
            list.cycle = list.nodes.some((n) => n.id === o?.id);
            break;
          }
          used.add(o.id);
          list.nodes.push(nodeOf(o));
          const next: string | null | undefined = o.fields.find((f) => f.name === link)?.ref;
          o = next ? byId.get(next) : undefined;
        }
        view.lists.push(list);
      }
    } else {
      const ordered = orderBranches(links);
      const build = (id: string | null | undefined, path: Set<string>): TreeNodeView | null => {
        const o = id ? byId.get(id) : undefined;
        if (!o || path.has(o.id)) return null;
        // Já aberto em outro galho: num grafo que não é árvore (os chunks do malloc, por exemplo), abrir de
        // novo percorreria cada caminho possível. Aparece como folha; numa árvore, isso nunca acontece.
        if (used.has(o.id)) return { ...nodeOf(o), children: ordered.map(() => null) };
        used.add(o.id);
        const inner = new Set(path).add(o.id);
        return { ...nodeOf(o), children: ordered.map((f) => build(o.fields.find((x) => x.name === f)?.ref, inner)) };
      };
      for (const start of starts) {
        if (used.has(start.id)) continue;
        const root = build(start.id, new Set());
        if (root) view.trees.push({ type, links: ordered, root });
      }
    }
  }

  for (const o of heap) {
    if (used.has(o.id) || inCells.has(o.id)) continue;
    view.objects.push({
      id: o.id,
      type: o.type,
      names: namesOf(o.id),
      fields: o.fields.map((f) => ({
        name: f.name,
        value: f.value,
        ...(f.ref !== undefined ? { ref: f.ref } : {}),
        ...(f.ref ? { target: targetLabel(byId.get(f.ref), namesOf(f.ref)) } : {}),
      })),
      ...(o.truncated ? { truncated: true } : {}),
    });
  }
  return view;
}

/** Esquerda antes da direita; o resto na ordem em que veio. */
function orderBranches(links: string[]): string[] {
  const rank = (f: string) => (LEFT.test(f) ? 0 : RIGHT.test(f) ? 2 : 1);
  return [...links].sort((a, b) => rank(a) - rank(b));
}

/** O que o nó guarda: o campo de nome conhecido, senão o primeiro campo simples. */
export function nodeValue(o: HeapObject): string {
  // A lista que o objeto guarda não diz qual objeto é.
  const simple = o.fields.filter((f) => f.ref === undefined && !/^[[{]/.test(f.value));
  return (simple.find((f) => VALUE_FIELDS.test(f.name)) ?? simple[0])?.value ?? o.type;
}

function targetLabel(o: HeapObject | undefined, names: string[]): string {
  if (!o) return '?';
  return names.length > 0 ? names.join(', ') : o.type;
}

/** Ids de arrays com mais de um nome: o mesmo array em duas variáveis. */
export function arrayAliases(s: Snapshot): Map<string, string[]> {
  const byId = new Map<string, string[]>();
  for (const a of s.arrays) if (a.id) byId.set(a.id, [...(byId.get(a.id) ?? []), a.name]);
  return new Map([...byId].filter(([, names]) => names.length > 1));
}

/**
 * Frases sobre objetos e referências entre dois passos: objeto novo,
 * variável que passou a apontar para outro lugar (ou para o mesmo objeto de
 * outra variável), campo que mudou. Também diz quando dois nomes são o mesmo
 * array.
 */
/** told: as posições de array cuja mudança já foi contada. O objeto que mora numa delas é o mesmo struct, visto por um ponteiro. */
export function explainHeap(prev: Snapshot | undefined, next: Snapshot, language: Language, told: ReadonlySet<string> = new Set()): string[] {
  const m = MESSAGES[language];
  const out: string[] = [];
  const before = new Map((prev?.heap ?? []).map((o) => [o.id, o]));
  const after = new Map((next.heap ?? []).map((o) => [o.id, o]));
  const prevRefs = new Map((prev?.refs ?? []).map((r) => [r.name, r.ref]));
  const announced = new Set<string>();
  const label = (id: string) => describeObject(after.get(id), before.has(id), m, next);

  for (const r of next.refs ?? []) {
    const old = prevRefs.get(r.name);
    // A que passa a valer null é contada com as outras variáveis (diff).
    if (r.ref === null || old === r.ref) continue;
    // *lista só é notícia quando o que mudou foi o lugar, e não o ponteiro para ele.
    if (isThrough(r.name) && !(prev && toldThrough(prev, next, r.name))) continue;
    const obj = after.get(r.ref);
    if (!obj) continue;
    const holder = holderOf(next, r.ref);
    if (holder && holder !== r.name) {
      out.push(r.alias ? m.refOtherName(r.name, holder) : m.refPointsTo(r.name, holder));
      continue;
    }
    if (holder && before.has(r.ref)) continue;
    if (!holder && obj.place && !(prev?.refs ?? []).some((o) => o.ref === r.ref)) {
      out.push(r.alias ? m.refOtherName(r.name, obj.place) : m.refPointsTo(r.name, label(r.ref)));
      continue;
    }
    if (!before.has(r.ref) && !announced.has(r.ref)) {
      announced.add(r.ref);
      out.push((holder ? m.objectHeld : m.objectCreated)(obj.type, r.name, isNode(obj, next) ? nodeValue(obj) : undefined));
      continue;
    }
    // Apontar para um objeto que outra variável já apontava: as duas são o mesmo objeto.
    const other = (next.refs ?? []).find((o) => o.name !== r.name && o.ref === r.ref && prevRefs.get(o.name) === r.ref);
    out.push(other ? m.refAlias(r.name, other.name) : m.refPointsTo(r.name, label(r.ref)));
  }

  const pathOf = objectNames(next);
  const freed = justFreed(prev, next);
  const written = prev ? writtenThrough(prev, lineRun(prev, next)) : [];
  for (const o of next.heap ?? []) {
    const p = before.get(o.id);
    const path = pathOf(o.id);
    if (!p || !path || positions(o.place).some((at) => told.has(at))) continue;
    const push = (where: string, text: string) => {
      const via = viaOf(written, where);
      out.push(via ? m.throughPointer(text, via.pointer, via.place) : text);
    };
    /** Só uma parte dele aparecia, pelo ponteiro para a classe de cima: os outros campos já existiam. */
    const partial = p.truncated || p.type !== o.type;
    const old = new Map(p.fields.map((f) => [f.name, f]));
    for (const f of o.fields) {
      const was = old.get(f.name);
      const where = fieldPath(path, f.name);
      if (!was) {
        // Em JavaScript e Python o campo nasce na linha que o usa pela primeira vez, quase sempre no construtor.
        if (!partial) out.push(m.fieldCreated(where, f.ref ? { label: label(f.ref) } : f.ref === null && f.value !== 'undefined' ? null : { value: f.value }));
        if (f.ref) announced.add(f.ref);
        continue;
      }
      // Quem conta o que mudou dentro de this.itens e de self.contatos é diff.
      if ((f.items && (was.items || f.at)) || (f.entries && was.entries)) continue;
      if (f.ref) {
        if (f.ref === was.ref) continue;
        if (!before.has(f.ref) && !announced.has(f.ref)) {
          announced.add(f.ref);
          push(where, m.fieldPointsTo(where, describeObject(after.get(f.ref), false, m, next)));
        } else push(where, m.fieldPointsTo(where, label(f.ref)));
      } else if (freed.has(f.value)) continue;
      else if (was.ref && f.ref === null) push(where, m.fieldNull(where));
      else {
        const [from, to] = [prev ? fieldText(was, prev) : was.value, fieldText(f, next)];
        if (from !== to) push(where, m.fieldChanged(where, from, to));
      }
    }
    const kept = new Set(o.fields.map((f) => f.name));
    if (!o.truncated && p.type === o.type) for (const f of p.fields) if (!kept.has(f.name)) out.push(m.fieldRemoved(fieldPath(path, f.name)));
  }

  return [...out, ...aliasNotes(prev, next, language)];
}

/** Array com dois nomes, no passo em que eles viram o mesmo: b = a não copia nada, e passar o array para uma função também não. */
export function aliasNotes(prev: Snapshot | undefined, next: Snapshot, language: Language): string[] {
  const before = prev ? arrayAliases(prev) : new Map<string, string[]>();
  return [...arrayAliases(next)].flatMap(([id, names]) => {
    // O id que o painel inventa muda a cada parada: quem diz que o array é o mesmo são os nomes.
    const had = isSyntheticId(id) ? [...before.values()].find((group) => group.includes(names[0])) : before.get(id);
    return names.slice(1).filter((name) => !had?.includes(name)).map((name) => MESSAGES[language].arrayAlias(names[0], name));
  });
}

/** O que o painel destaca: objetos que acabaram de aparecer e campos que mudaram. */
export interface HeapDelta {
  added: string[];
  /** Nomes dos campos alterados, por id do objeto. */
  fields: Record<string, string[]>;
}

export function heapDelta(prev: Snapshot | undefined, next: Snapshot): HeapDelta {
  const before = new Map((prev?.heap ?? []).map((o) => [o.id, o]));
  const delta: HeapDelta = { added: [], fields: {} };
  if (!prev) return delta;
  for (const o of next.heap ?? []) {
    const p = before.get(o.id);
    if (!p) {
      delta.added.push(o.id);
      continue;
    }
    const old = new Map(p.fields.map((f) => [f.name, f]));
    const changed = o.fields.filter((f) => {
      const was = old.get(f.name);
      return was ? was.value !== f.value || was.ref !== f.ref || JSON.stringify([was.items, was.entries]) !== JSON.stringify([f.items, f.entries]) : !p.truncated && p.type === o.type;
    });
    if (changed.length > 0) delta.fields[o.id] = changed.map((f) => f.name);
  }
  return delta;
}

/** A variável em que o objeto mora, se é de uma. */
const holderOf = (s: Snapshot, id: string): string | undefined => s.refs?.find((r) => r.holds && r.ref === id)?.name;

function isNode(o: HeapObject, s: Snapshot): boolean {
  const types = new Map((s.heap ?? []).map((x) => [x.id, x.type]));
  return o.fields.some((f) => f.ref && types.get(f.ref) === o.type) || (s.heap ?? []).some((x) => x.type === o.type && x.fields.some((f) => f.ref === o.id));
}

/** "self.valor"; a chave de um dict com classe própria fica entre colchetes: self['z']. */
const fieldPath = (path: string, name: string) => (/^["'\d]/.test(name) ? `${path}[${name}]` : `${path}.${name}`);

function describeObject(o: HeapObject | undefined, existed: boolean, m: (typeof MESSAGES)[Language], s: Snapshot): string {
  if (!o) return '?';
  const value = nodeValue(o);
  // Objeto guardado num array: o nome da posição diz mais que o tipo ("turma[2] (Caio)").
  const inArray = s.arrays.flatMap((a) => (a.refs ?? []).map((id, i) => (id === o.id ? `${a.name}[${i}]` : undefined))).find(Boolean);
  if (inArray) return `${inArray} (${value})`;
  if (o.place) return o.place.endsWith(']') ? `${o.place} (${value})` : o.place;
  if (isNode(o, s)) return existed ? m.nodeLabel(value) : m.newNodeLabel(value);
  return existed ? m.objectLabel(o.type, value) : m.newObjectLabel(o.type, value);
}
