import type { Change } from './diff';
import { callDepth } from './calls';
import { MESSAGES, type Language } from './messages';
import type { Snapshot } from './snapshot';

/*
 * Nível detalhado da explicação: as mesmas mudanças, escritas como quem lê o
 * estado da memória, para quem já passou das frases do modo iniciante.
 */

function detail(c: Change): string | undefined {
  const first = 'first' in c ? (c.first ?? 0) : 0;
  switch (c.kind) {
    case 'set':
      if (c.fields) return c.fields.map((f) => `${c.array}[${c.index}].${f.name}: ${f.from} → ${f.to}`).join('; ');
      return `${c.array}[${c.index + first}]: ${c.from} → ${c.to}`;
    case 'swap':
      return `${c.array}[${c.a + first}] ↔ ${c.array}[${c.b + first}]`;
    case 'insert':
      return `${c.array}[${c.index + first}] + ${c.value}`;
    case 'remove':
      return `${c.array}[${c.index + first}] − ${c.value}`;
    case 'insert-many':
      return `${c.array}[${c.index + first}] + ${c.values.join(', ')}`;
    case 'remove-many':
      return `${c.array}[${c.index + first}] − ${c.values.join(', ')}`;
    case 'set-add':
      return `${c.array} + ${c.value}`;
    case 'set-remove':
      return `${c.array} − ${c.value}`;
    case 'array-resized':
      return `${c.array}: ${c.from} → ${c.to}`;
    case 'array-replaced':
      return `${c.array} = ${c.text}`;
    case 'map-replaced':
      return `${c.map} = ${c.text}`;
    case 'pointer':
    case 'scalar':
      return `${c.name}: ${c.from ?? '∅'} → ${c.to ?? '∅'}`;
    case 'map-put':
      return `${c.map}[${c.key}]: ${c.from ?? '∅'} → ${c.value}`;
    case 'map-remove':
      return `${c.map}[${c.key}] − ${c.value}`;
    default:
      return undefined;
  }
}

export function stepDetails(changes: Change[], snapshot: Snapshot, executed: number | undefined, language: Language): string[] {
  const m = MESSAGES[language];
  const depth = callDepth(snapshot);
  return [m.detailLines(executed, snapshot.line), ...(depth > 1 ? [m.detailDepth(depth)] : []), ...changes.flatMap((c) => detail(c) ?? [])];
}
