import { enclosingFunction } from '../../model/enclosing';
import type { Snapshot } from '../../model/snapshot';
import type { LanguageAdapter } from './adapter';
import { cAdapter } from './c';
import { codeLldbAdapter } from './codelldb';
import { csharpAdapter } from './csharp';
import { dartAdapter } from './dart';
import { genericAdapter } from './generic';
import { goAdapter } from './go';
import { javaAdapter } from './java';
import { javascriptAdapter } from './javascript';
import { luaAdapter } from './lua';
import { phpAdapter } from './php';
import { pythonAdapter } from './python';
import { rubyAdapter } from './ruby';
import { rustAdapter } from './rust';

/** Adaptadores com regras próprias. Para adicionar uma linguagem, crie o arquivo e registre aqui. */
export const ADAPTERS: readonly LanguageAdapter[] = [javaAdapter, javascriptAdapter, pythonAdapter, csharpAdapter, cAdapter, codeLldbAdapter, goAdapter, phpAdapter, luaAdapter, rubyAdapter, dartAdapter, rustAdapter];

/**
 * Escolhe pelo tipo da sessão de debug; se for desconhecido, pela extensão do
 * arquivo; se nada bater, o modo genérico, que funciona com qualquer debugger.
 * Quando o mesmo debugger serve a duas linguagens (o CodeLLDB roda C e Rust), a
 * extensão decide entre elas, e a primeira da lista fica com o resto.
 */
export function pickAdapter(debugType: string, file: string): LanguageAdapter {
  const lower = file.toLowerCase();
  const byFile = (a: LanguageAdapter) => a.extensions.some((ext) => lower.endsWith(ext));
  const byType = ADAPTERS.filter((a) => a.debugTypes.includes(debugType));
  return byType.find(byFile) ?? byType[0] ?? ADAPTERS.find(byFile) ?? genericAdapter;
}

/** O vazio que serve de lista e de dicionário ([] no PHP, {} no Lua) entra como o que o código faz dele. */
export function applyEmptyMaps(snapshot: Snapshot, source: string, adapter: LanguageAdapter): void {
  const empty = snapshot.arrays.filter((a) => a.kind === 'list' && a.length === 0 && adapter.emptyIsMap?.(source, a.name));
  if (empty.length === 0) return;
  snapshot.arrays = snapshot.arrays.filter((a) => !empty.includes(a));
  snapshot.maps = [...(snapshot.maps ?? []), ...empty.map((a) => ({ name: a.name, entries: [], length: 0 }))];
}

/** Marca listas usadas como pilha ou fila e deixa a pilha com o topo no fim. */
export function applyCollectionRoles(snapshot: Snapshot, source: string, adapter: LanguageAdapter): void {
  if (!adapter.collectionRole) return;
  // A função parada decide primeiro: duas variáveis com o mesmo nome em funções diferentes não se misturam.
  const local = enclosingFunction(adapter.braced?.(source) ?? source, snapshot.line, adapter.id === 'python');
  for (const arr of snapshot.arrays) {
    if (arr.kind !== 'list') continue;
    const role = (local && adapter.collectionRole(local, arr.name)) ?? adapter.collectionRole(source, arr.name);
    if (!role) continue;
    arr.kind = role.role;
    if (role.topFirst) arr.values.reverse();
  }
}

export { cAdapter, csharpAdapter, dartAdapter, genericAdapter, goAdapter, javaAdapter, javascriptAdapter, luaAdapter, phpAdapter, pythonAdapter, rubyAdapter, rustAdapter };
