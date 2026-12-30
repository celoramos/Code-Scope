/*
 * Texto da função onde o programa parou. Serve para ler o uso de uma variável
 * só na função dela: dois "itens" em funções diferentes podem ser uma pilha e
 * uma fila. É leitura de texto, não um parser: strings com chaves podem enganar
 * a contagem, e quem chama volta ao arquivo inteiro quando não acha nada.
 */

import { braceFunctions } from './functionAt';
import { literal, NAME_END } from './names';

const indent = (s: string): number => /^\s*/.exec(s)?.[0].length ?? 0;

/** A linha i e as que estão mais para dentro que ela, logo abaixo. */
function indented(lines: string[], i: number): string {
  let end = i + 1;
  while (end < lines.length && (lines[end].trim() === '' || indent(lines[end]) > indent(lines[i]))) end++;
  return lines.slice(i, end).join('\n');
}

function pythonFunction(lines: string[], line: number): string | undefined {
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    if (!/^\s*(?:async\s+)?def\s/.test(lines[i])) continue;
    // Uma def mais funda que a linha parada é outra função, já fechada.
    if (i !== line - 1 && indent(lines[i]) >= indent(lines[line - 1] ?? '')) continue;
    return indented(lines, i);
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

/** O texto da classe com este nome: o "itens" de uma pode ser uma pilha, e o de outra, uma fila. */
export function classText(source: string, name: string, indentBlocks: boolean): string | undefined {
  const from = new RegExp(`\\b(?:class|struct|record)\\s+${literal(name)}${NAME_END}`, 'u').exec(source)?.index;
  if (from === undefined) return undefined;
  if (indentBlocks) {
    const above = source.slice(0, from).split('\n').length - 1;
    return indented(source.split(/\r?\n/), above);
  }
  let open = 0;
  for (let i = from; i < source.length; i++) {
    if (source[i] === '{') open++;
    else if (source[i] === '}' && --open <= 0) return source.slice(from, i + 1);
  }
  return source.slice(from);
}
