/*
 * Texto da função onde o programa parou. Serve para ler o uso de uma variável
 * só na função dela: dois "itens" em funções diferentes podem ser uma pilha e
 * uma fila. É leitura de texto, não um parser: strings com chaves podem enganar
 * a contagem, e quem chama volta ao arquivo inteiro quando não acha nada.
 */

import { braceFunctions } from './functionAt';

function pythonFunction(lines: string[], line: number): string | undefined {
  const indent = (s: string) => /^\s*/.exec(s)?.[0].length ?? 0;
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    if (!/^\s*(?:async\s+)?def\s/.test(lines[i])) continue;
    // Uma def mais funda que a linha parada é outra função, já fechada.
    if (i !== line - 1 && indent(lines[i]) >= indent(lines[line - 1] ?? '')) continue;
    let end = i + 1;
    while (end < lines.length && (lines[end].trim() === '' || indent(lines[end]) > indent(lines[i]))) end++;
    return lines.slice(i, end).join('\n');
  }
  return undefined;
}

/** A função mais de fora que contém a linha: um callback dela usa as mesmas variáveis. */
function braceFunction(source: string, lines: string[], line: number): string | undefined {
  // A lista vem na ordem em que as funções fecham: a última é a de fora.
  const f = braceFunctions(source).filter((f) => f.start <= line && f.end >= line).pop();
  return f && lines.slice(f.start - 1, f.end).join('\n');
}

export function enclosingFunction(source: string, line: number, indentBlocks: boolean): string | undefined {
  const lines = source.split(/\r?\n/);
  return indentBlocks ? pythonFunction(lines, line) : braceFunction(source, lines, line);
}
