/*
 * Texto da função onde o programa parou. Serve para ler o uso de uma variável
 * só na função dela: dois "itens" em funções diferentes podem ser uma pilha e
 * uma fila. É leitura de texto, não um parser: strings com chaves podem enganar
 * a contagem, e quem chama volta ao arquivo inteiro quando não acha nada.
 */

import { closing } from './cStatements';
import { braceFunctions } from './functionAt';
import { literal, NAME_END, NAME_START, usesName } from './names';

const NAME = '[\\p{L}_][\\p{L}\\p{N}_]*';
const WORDS = new RegExp(NAME, 'gu');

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

/** Como o debugger chama um construtor: "Main$Conta.<init>(int)", "Exemplos.Conta.Conta(int s)", "Conta::Conta(int)" e, no Dart, "new Conta". */
const CONSTRUCTOR = new RegExp(`(${NAME})\\.<init>\\((.*)\\)|(?:^|[.!:])(${NAME})(?:<[^()]*>)?(?:\\.|::)\\3\\((.*)\\)|^new (${NAME}(?:\\.${NAME})?)$`, 'u');

/** A classe do construtor que roda nesta chamada e, quando o debugger diz, os parâmetros. undefined quando ela é outra coisa. */
export function constructorCall(call: string): { name: string; params?: string } | undefined {
  const m = CONSTRUCTOR.exec(call);
  return m ? { name: m[1] ?? m[3] ?? m[5], params: m[2] ?? m[4] } : undefined;
}

/** Os parâmetros, sem o que vai entre < e >: a vírgula de Map<String, Integer> não separa nada. */
function parameters(text: string): string[] {
  const plain = text.replace(/<[^<>]*>/g, '');
  return plain === text ? text.split(',').filter((p) => p.trim()) : parameters(plain);
}

/**
 * O construtor que roda numa chamada. Ele também prepara os campos, e as linhas deles ficam fora do texto dele: ali
 * só o nome da chamada leva até ele. Na dúvida entre dois, nenhum.
 */
export function constructorText(source: string, call: string): string | undefined {
  const { name, params } = constructorCall(call) ?? {};
  if (!name) return undefined;
  const lines = source.split(/\r?\n/);
  const header = new RegExp(`^((?:(?!\\b(?:static|new)\\b)[^(~])*)${NAME_START}${literal(name)}\\s*\\(((?:[^()]|\\([^()]*\\))*)\\)`, 'u');
  // ": base(nome)" e ": topo(0)" podem vir na linha de baixo do nome.
  const own = braceFunctions(source).flatMap((f) => {
    const m = header.exec(/^\s*:/.test(f.header) ? `${lines[f.start - 2]} ${f.header}` : f.header);
    return m ? [{ text: lines.slice(f.start - 1, f.end).join('\n'), params: parameters(m[2]) }] : [];
  });
  const given = params === undefined ? undefined : parameters(params);
  const same = own.length < 2 || !given ? own : own.filter((c) => c.params.length === given.length);
  // O Java dá os tipos, e o C#, o tipo e o nome.
  const fits = same.length < 2 || !given ? same : same.filter((c) => c.params.every((p, k) => usesName(p, given[k].match(WORDS)?.at(-1) ?? '')));
  return fits.length === 1 ? fits[0].text : undefined;
}

/** O nome e os parâmetros de um construtor do Dart, que pode não ter corpo: "Ponto(this.x, this.y);" e "Caixa.vazia() : total = 0 {". */
export function constructorHeader(source: string, call: string): string | undefined {
  const { name } = constructorCall(call) ?? {};
  const text = name && classText(source, name.split('.')[0], false);
  const m = text ? new RegExp(`^[ \\t]*(?:(?:const|factory)\\s+)*${literal(name)}\\s*\\(`, 'mu').exec(text) : null;
  return text && m ? text.slice(m.index, closing(text, m.index + m[0].length - 1) + 1) : undefined;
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
