import { IDENT } from './names';
import { openBrace, type Block } from './block';
import { callChanges } from './calls';
import { variableNames } from './declared';
import type { HeapObject, Snapshot } from './snapshot';

/*
 * A variável que o laço cria (for i in ..., for i = 1, 3 do) some do debugger quando o programa volta para
 * a linha do laço, e reaparece no corpo. Para o aluno é a mesma variável: ela continua lá até o laço acabar.
 */

const HEADERS: Record<string, RegExp> = {
  go: new RegExp(`^for\\s+(${IDENT})\\s*:=`, 'u'),
  lua: /^for\s+([^=]+?)\s*(?:=|\bin\b)/,
  dart: new RegExp(`^(?:await\\s+)?for\\s*\\(\\s*(?:(?:final|var|[\\p{L}_][\\p{L}\\p{N}_<>?, ]*)\\s+)?(${IDENT})\\s*(?:=|\\bin\\b)`, 'u'),
  rust: /^(?:'\w+\s*:\s*)?(?:for\s+(.+?)\s+in\b|while\s+let\s+(.+?)\s*=(?!=))/,
};
/** Nomes que um padrão do Rust cria: Some((x, y)) cria x e y, e Ponto { x: a } cria a. */
const BOUND = /(?<![\p{L}\p{N}_:])(?!(?:ref|mut|box|true|false|_)(?![\p{L}\p{N}_]))[\p{Ll}_][\p{L}\p{N}_]*(?![\p{L}\p{N}_]|\s*[({]|::|\s*:(?!:))/gu;
const boundBy = (pattern: string): string[] => pattern.match(BOUND) ?? [];

/** As variáveis que o laço da linha cria. */
export function loopNames(code: string | undefined, language: string): string[] {
  const m = HEADERS[language]?.exec(code?.trim() ?? '');
  return m ? boundBy(m[1] ?? m[2]) : [];
}

const LET = /^(?:\}\s*)?(?:else\s+)?(?:'\w+\s*:\s*)?(?:if|while)\s+let\s+(.+?)\s*=(?!=)\s*(.*)$/;

/**
 * Rust: em "if let Some(p) = x", p só existe depois que o teste dá certo. Parado na linha, o debugger mostra
 * o lixo que está no lugar dele. O nome que também aparece do outro lado do = é o de fora, que já existe.
 */
export function notYetBound(code: string | undefined): Set<string> {
  const [, pattern, value] = LET.exec(code?.trim() ?? '') ?? [];
  if (!pattern) return new Set();
  const body = openBrace(value);
  const outside = new Set((body < 0 ? value : value.slice(0, body)).match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []);
  return new Set(boundBy(pattern).filter((n) => !outside.has(n)));
}

/** Traz do passo anterior as variáveis do laço que o debugger deixou de mostrar na volta para o cabeçalho. */
export function keepLoopNames(snap: Snapshot, previous: Snapshot | undefined, names: readonly string[], block: Block | undefined): void {
  if (names.length === 0 || !previous || previous.file !== snap.file || !block) return;
  const inLoop = previous.line === snap.line || (previous.line >= block.from && previous.line <= block.to);
  if (inLoop && callChanges(previous, snap).length === 0) keepNames(snap, previous, (name) => names.includes(name));
}

/** Traz de uma parada da mesma chamada as variáveis que o debugger deixou de mostrar e que continuam lá. */
export function keepNames(snap: Snapshot, previous: Snapshot, alive: (name: string) => boolean): void {
  const shown = new Set([...variableNames(snap), ...(snap.unread ?? []).map((v) => v.name)]);
  const kept = <T extends { name: string }>(list: readonly T[] | undefined) => (list ?? []).filter((v) => alive(v.name) && !shown.has(v.name));
  const [arrays, pointers, scalars, maps, refs, unread] = [kept(previous.arrays), kept(previous.pointers), kept(previous.scalars), kept(previous.maps), kept(previous.refs), kept(previous.unread)];
  snap.arrays.push(...arrays);
  snap.pointers.push(...pointers);
  if (scalars.length > 0) snap.scalars = [...(snap.scalars ?? []), ...scalars];
  if (maps.length > 0) snap.maps = [...(snap.maps ?? []), ...maps];
  if (refs.length > 0) snap.refs = [...(snap.refs ?? []), ...refs];
  if (unread.length > 0) snap.unread = [...(snap.unread ?? []), ...unread];
  keepObjects(snap, previous, [...refs.map((r) => r.ref), ...arrays.flatMap((a) => a.refs ?? [])]);
}

/** Os objetos que só elas alcançam também vêm. */
function keepObjects(snap: Snapshot, previous: Snapshot, roots: (string | null)[]): void {
  const before = new Map((previous.heap ?? []).map((o) => [o.id, o]));
  const have = new Set((snap.heap ?? []).map((o) => o.id));
  const found: HeapObject[] = [];
  const pending = [...roots];
  while (pending.length > 0) {
    const id = pending.pop();
    const object = id && !have.has(id) ? before.get(id) : undefined;
    if (!object) continue;
    have.add(object.id);
    found.push(object);
    for (const f of object.fields) if (f.ref) pending.push(f.ref);
  }
  if (found.length > 0) snap.heap = [...(snap.heap ?? []), ...found];
}
