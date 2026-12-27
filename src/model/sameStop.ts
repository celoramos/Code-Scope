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

/** O mesmo erro de novo: o Xdebug para no erro fatal antes e depois de o PHP escrever a mensagem dele. */
export const sameError = (prev: Snapshot | undefined, next: Snapshot): boolean => next.exception !== undefined && sameStop(prev, next);

/** Um passo dado depois do panic do Rust parou ainda dentro dele, na mesma linha da pessoa. */
export const stillPanicking = (prev: Snapshot | undefined, next: Snapshot): boolean =>
  /\.rs$/i.test(next.file) && prev?.exception !== undefined && next.exception === undefined && prev.file === next.file && prev.line === next.line;

/** A mesma parada de novo, numa linha em que o debugger desta linguagem faz isso. */
export function stopsAgain(rule: true | RegExp | undefined, prev: Snapshot | undefined, next: Snapshot): boolean {
  return rule !== undefined && (rule === true || rule.test(next.code ?? '')) && sameStop(prev, next);
}
