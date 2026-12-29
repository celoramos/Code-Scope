import { countSteps, type Counts } from './focus';
import type { Snapshot } from './snapshot';
import { traceValues } from './trace';

/*
 * Sessão salva: os snapshots de uma execução, para rever sem debugger ou
 * comparar com outra. O arquivo é para ser compartilhado, então leva só o nome
 * do arquivo-fonte, sem as pastas do computador de quem salvou.
 */

const FORMAT = 'code-scope-session';
const VERSION = 1;

/** sources: o texto de cada arquivo do programa, para mostrar o código onde não há editor. Sem as pastas, dois arquivos de mesmo nome não se distinguem: nenhum dos dois vai. */
export function serializeSession(snapshots: readonly Snapshot[], sources: Readonly<Record<string, string>> = {}): string {
  const names = Object.keys(sources).map(baseName);
  const texts = Object.entries(sources)
    .map(([file, text]) => [baseName(file), text])
    .filter(([name]) => names.indexOf(name) === names.lastIndexOf(name));
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    snapshots: snapshots.map((s) => ({ ...s, file: baseName(s.file) })),
    ...(texts.length > 0 ? { sources: Object.fromEntries(texts) as Record<string, string> } : {}),
  });
}

export interface SavedRun {
  snapshots: Snapshot[];
  sources: Record<string, string>;
}

/** Os passos e o código de uma sessão salva; undefined quando não é uma do Code Scope. */
export function parseRun(text: string): SavedRun | undefined {
  const snapshots = parseSession(text);
  if (!snapshots) return undefined;
  const { sources } = JSON.parse(text) as { sources?: unknown };
  const texts = Object.entries(sources && typeof sources === 'object' ? sources : {}).filter((e): e is [string, string] => typeof e[1] === 'string');
  return { snapshots, sources: Object.fromEntries(texts) };
}

/** Snapshots do arquivo; undefined quando ele não é uma sessão do Code Scope. */
export function parseSession(text: string): Snapshot[] | undefined {
  try {
    const data = JSON.parse(text) as { format?: unknown; version?: unknown; snapshots?: unknown };
    if (data.format !== FORMAT || typeof data.version !== 'number' || data.version > VERSION) return undefined;
    const snapshots = data.snapshots;
    if (!Array.isArray(snapshots) || snapshots.length === 0) return undefined;
    if (!snapshots.every((s: Partial<Snapshot>) => typeof s.line === 'number' && Array.isArray(s.arrays) && Array.isArray(s.pointers))) return undefined;
    // Conta agora: um arquivo que nem isso aguenta também quebraria ao entrar no histórico.
    countSteps(snapshots as Snapshot[]);
    return snapshots as Snapshot[];
  } catch {
    return undefined;
  }
}

export interface SessionSummary {
  file: string;
  steps: number;
  comparisons: number;
  swaps: number;
}

export interface Comparison {
  current: SessionSummary;
  saved: SessionSummary;
}

export function summarizeSession(snapshots: readonly Snapshot[], { steps, comparisons, swaps }: Counts = countSteps(snapshots)): SessionSummary {
  return { file: baseName(snapshots.at(-1)?.file ?? ''), steps, comparisons, swaps };
}

/**
 * Próximo passo que combina com a busca, a partir de "from" (posição a partir
 * de 0), na direção dir. Se a busca é o nome de uma variável, combina o passo em
 * que ela mudou; senão, o passo parado numa linha com esse texto.
 */
export function findStep(snapshots: readonly Snapshot[], from: number, query: string, dir: 1 | -1): number | undefined {
  const q = query.trim();
  if (q === '') return undefined;
  const values = snapshots.map(traceValues);
  const isVariable = values.some((v) => v.has(q));
  const needle = q.toLowerCase();
  /** O valor que a variável tinha no passo de antes, na mesma thread. */
  const before = (i: number) => values.filter((_, k) => k < i && snapshots[k].thread === snapshots[i].thread).at(-1)?.get(q);
  const matches = (i: number) => (isVariable ? values[i].has(q) && values[i].get(q) !== before(i) : (snapshots[i].code ?? '').toLowerCase().includes(needle));
  for (let i = from + dir; i >= 0 && i < snapshots.length; i += dir) {
    if (matches(i)) return i;
  }
  return undefined;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
