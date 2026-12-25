import type { Snapshot } from './snapshot';

/** O que o passo mostra do programa. A condição e as notas saem daqui: iguais aqui, elas não trazem nada novo. */
const shown = (s: Snapshot) => [s.file, s.line, s.arrays, s.pointers, s.scalars, s.maps, s.refs, s.heap, s.calls, s.callsBelow, s.returned, s.exception, s.caught, s.unread, s.shadowed, s.here];

/**
 * O programa andou e parou de novo no mesmo ponto, com tudo igual? O debugger do Dart para em cada chamada
 * da linha, e o do Rust em cada pedaço do for: para o aluno, é a mesma linha esperando para rodar.
 */
export function sameStop(prev: Snapshot | undefined, next: Snapshot): boolean {
  return prev !== undefined && prev.line === next.line && JSON.stringify(shown(prev)) === JSON.stringify(shown(next));
}

/** A mesma parada de novo, numa linha em que o debugger desta linguagem faz isso. */
export function stopsAgain(rule: true | RegExp | undefined, prev: Snapshot | undefined, next: Snapshot): boolean {
  return rule !== undefined && (rule === true || rule.test(next.code ?? '')) && sameStop(prev, next);
}
