import { NAME_CHAR, NAME_START } from './names';
import type { ArrayVar, Pointer, Scalar } from './snapshot';
import { isThrough } from './through';

/**
 * Nomes que costumam guardar um valor, não uma posição. Sem esta lista,
 * "alvo = 3" na busca linear desenharia uma seta na posição 3 do array.
 * A configuração codeScope.valueNames substitui esta lista.
 */
export const VALUE_NAMES: ReadonlySet<string> = new Set([
  'temp', 'tmp', 'aux', 'alvo', 'target', 'valor', 'value', 'chave', 'key',
  'soma', 'sum', 'total', 'n', 'len', 'tamanho', 'size', 'count', 'contador',
  'vezes', 'quantidade', 'qtd', 'resultado', 'result', 'produto',
]);

export interface Arrow {
  name: string;
  /** A caixa do desenho, a partir de 0: no Lua, i = 1 aponta para a 0. */
  index: number;
}

export interface MatrixAxes {
  row?: Arrow;
  col?: Arrow;
}

/**
 * Em matriz não dá para adivinhar pelo valor quem é linha e quem é coluna:
 * i e j costumam caber nos dois. O código diz: em "grade[i][j]" o primeiro
 * índice é a linha. Procura nas linhas próximas da parada e só aceita nomes
 * de variáveis inteiras que caibam na matriz desenhada.
 */
export function matrixAxesFor(matrix: ArrayVar, pointers: Pointer[], codes: (string | undefined)[]): MatrixAxes {
  const name = matrix.name.replace(/[$]/g, '\\$&');
  const both = new RegExp(`${NAME_START}${name}\\s*\\[\\s*(${NAME_CHAR}+)\\s*\\]\\s*\\[\\s*(${NAME_CHAR}+)\\s*\\]`, 'u');
  const rowOnly = new RegExp(`${NAME_START}${name}\\s*\\[\\s*(${NAME_CHAR}+)\\s*\\]`, 'u');
  const value = new Map(pointers.map((p) => [p.name, p.value]));
  const rows = matrix.rows ?? [];
  const cols = Math.max(0, ...rows.map((r) => r.values.length));

  const arrow = (n: string | undefined, limit: number, first = 0): Arrow | undefined => {
    const v = n === undefined ? undefined : value.get(n);
    const at = v === undefined ? undefined : v - first;
    return n !== undefined && at !== undefined && at >= 0 && at < limit ? { name: n, index: at } : undefined;
  };

  let rowName: string | undefined;
  let colName: string | undefined;
  for (const code of codes) {
    if (!code) continue;
    const m = both.exec(code);
    if (m) {
      rowName ??= m[1];
      colName ??= m[2];
    }
    rowName ??= rowOnly.exec(code)?.[1];
    if (rowName && colName) break;
  }
  return { row: arrow(rowName, rows.length, matrix.first), col: arrow(colName, cols, rows.find((r) => r.first)?.first) };
}

/**
 * Ponteiros que apontam para uma caixa desenhada deste array. Com indexNames
 * (o que o código usa como posição), só esses; sem, todo inteiro que caiba.
 */
export function arrowsFor(array: ArrayVar, pointers: Pointer[], valueNames: ReadonlySet<string> = VALUE_NAMES, indexNames?: readonly string[]): Arrow[] {
  const first = array.first ?? 0;
  return pointers
    .filter((p) => !valueNames.has(p.name.toLowerCase()))
    .filter((p) => !indexNames || indexNames.includes(p.name))
    .filter((p) => Number.isInteger(p.value) && p.value >= first && p.value - first < array.values.length)
    .map((p) => ({ name: p.name, index: p.value - first }));
}

/** Ponteiros do C que apontam para uma posição desenhada deste array: int *p = &v[1]. */
export function addressArrows(array: ArrayVar, scalars: readonly Scalar[] = []): Arrow[] {
  if (array.rows || (array.kind && array.kind !== 'array')) return [];
  return scalars.flatMap((v) => {
    const [, name, index] = /^&(.+)\[(\d+)\]$/.exec(v.value) ?? [];
    return name === array.name && !isThrough(v.name) && Number(index) < array.values.length ? [{ name: v.name, index: Number(index) }] : [];
  });
}
