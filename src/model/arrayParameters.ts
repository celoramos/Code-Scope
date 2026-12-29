import { cConstants } from './constants';
import { className, declaration, type TypeNames } from './cTypes';
import { enclosingFunction } from './enclosing';
import { replaceNames } from './forHeader';
import { IDENT, NAME_END, NAME_START } from './names';

/*
 * O array que uma função do C recebe chega como ponteiro: o int v[] da função de ordenar vira int *. O debugger só mostra o
 * endereço e o primeiro item, porque o tamanho não mora no ponteiro. Ele mora no código, no parâmetro inteiro ao lado
 * ("int v[], int n"). Em "int v[], int i, int j" nenhum dos inteiros é o tamanho, e em "int v[]" não há inteiro nenhum: aí
 * quem sabe é o array de quem chamou. O que a função pede com malloc está em blocks.ts.
 *
 * Leitura de texto, como enclosing.ts: um palpite errado só faz a pergunta ao debugger falhar.
 */

export interface ArrayParameter {
  /** O inteiro que diz quantos itens há, ou a medida escrita: float v[10]. undefined: o código não diz. */
  size?: string;
  /** size é só um palpite: em troca(int v[], int i, int j), nenhum dos inteiros é o tamanho. */
  guessed?: true;
  /** A função muda o inteiro do tamanho (n--): o de agora pode não ser o que ela recebeu. */
  changes?: true;
  /** A função põe outro array no parâmetro: v = realloc(v, ...). */
  replaced?: true;
}

const INTEGER = '(?:const )?(?:(?:un)?signed )?(?:int|(?:long |short )?long(?: int)?|short(?: int)?|s?size_t|u?int\\d+_t)';
const INTEGER_TYPE = new RegExp(`^${INTEGER}$`);
/** Ponteiro ou array de número: "int *", "double []", "float [10]", "int [][3]". O char * é texto, e o unsigned char *, uma fila de números. */
const ARRAY_TYPE = new RegExp(`^(?:${INTEGER}|(?:const )?(?:(?:un)?signed char|float|(?:long )?double|bool|_Bool)) (?:(\\*)|\\[([\\p{L}\\p{N}_]*)\\](?:\\[[^\\]]*\\])*)$`, 'u');

/** O mesmo para um tipo do programa: "Aluno *", "const Aluno []". */
const CLASS_TYPE = new RegExp(`^(?:const )?([^*[\\]]+?) (?:(\\*)|\\[([\\p{L}\\p{N}_]*)\\])$`, 'u');

/** Separa por vírgulas que não estão dentro de parênteses, colchetes ou chaves. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let level = 0;
  let current = '';
  for (const ch of text) {
    if ('([{'.includes(ch)) level++;
    else if (')]}'.includes(ch)) level--;
    if (ch === ',' && level === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** Texto dentro dos parênteses que abrem em start. */
function balanced(text: string, start: number): string | undefined {
  let level = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '(') level++;
    else if (text[i] === ')' && --level === 0) return text.slice(start + 1, i);
  }
  return undefined;
}

/** O nome que se dá ao tamanho de um array. */
const SIZE_NAME = /^(?:n|(?:tam|len|size|qtd|quant|num|m[aá]x)[\p{L}\p{N}_]*|count|comprimento)$/iu;
const ONLY_NAME = new RegExp(`^${IDENT}$`, 'u');
const TEXT_OR_COMMENT = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;

const has = (body: string, re: string): boolean => new RegExp(re, 'u').test(body);

/** O ponteiro anda pelo array: p++, --p, p += 2, p = p + 1, p = &p[1]. Em (*p)++, p[i]++ e *p += 2, quem muda é o que está lá. */
const walks = (name: string, body: string): boolean =>
  has(body, `${NAME_START}${name}\\s*(?:\\+\\+|--)|(?:\\+\\+|--)\\s*${name}${NAME_END}(?!\\s*(?:\\[|->|\\.))|(?<!\\*\\s*)${NAME_START}${name}\\s*(?:[-+]=|=\\s*(?:${name}\\s*[-+]|&\\s*${name}\\s*\\[))`);

/** Os ponteiros que andam na função desta linha. */
export function walkersAt(source: string, line: number): (name: string) => boolean {
  const text = enclosingFunction(source, line, false) ?? '';
  const body = text.slice(text.indexOf('{') + 1).replace(TEXT_OR_COMMENT, ' ');
  return (name) => ONLY_NAME.test(name) && walks(name, body);
}

/** A variável recebe outro valor, por ela mesma ou pelo endereço dela. */
const written = (name: string, body: string): boolean =>
  has(body, `(?:\\+\\+|--|>>|&)\\s*${name}${NAME_END}(?!\\s*(?:\\[|->|\\.))|(?<!\\*\\s*)${NAME_START}${name}\\s*(?:\\+\\+|--|(?:[-+*/%&|^]|<<|>>)?=(?!=))`);

/** Como a função usa um ponteiro que recebeu: como um array, só no lugar para onde ele aponta, ou o passa adiante. */
function useOf(name: string, body: string): 'array' | 'place' | 'passed' {
  // Sem o que é feito no lugar: em "*soma + 1", quem soma é o valor.
  const rest = body.replace(new RegExp(`\\*+\\s*${name}${NAME_END}(?!\\s*\\[)`, 'gu'), ' ');
  if (rest === body || has(rest, `${NAME_START}${name}\\s*(?:\\[|[-+])|[-+]\\s*${name}${NAME_END}`)) return 'array';
  return has(rest, `(?<!\\b(?:if|while)\\s*)[(,]\\s*${name}\\s*[,)]`) ? 'passed' : 'place';
}

/** O ponteiro para um tipo do programa quase sempre leva a um só. É um array quando a função usa as posições: v[i].nota, (v + i)->nota. */
const usesPlaces = (name: string, body: string): boolean => has(body, `${NAME_START}${name}\\s*(?:\\[|\\+(?![+=])|-(?![->=]))`);

/** O mesmo, sem contar a posição 0: a[0] é outro jeito de escrever *a. */
const usesOthers = (name: string, body: string): boolean => has(body, `${NAME_START}${name}\\s*(?:\\[(?!\\s*0\\s*\\])|\\+(?![+=]))`);

/** O inteiro que a função recebe é o limite de um laço ou de uma conta, e não uma posição? */
const isLimit = (name: string, body: string): boolean =>
  !has(body, `\\[\\s*${name}\\s*\\]`) && has(body, `[<>]=?\\s*${name}${NAME_END}|${NAME_START}${name}\\s*(?:[<>]|--|[-/]\\s*\\d)|--\\s*${name}${NAME_END}`);

/** Os ponteiros que a função desta linha recebe: os que são um array, e null nos que apontam para um lugar só ou que andam. */
export function arrayParameters(source: string, line: number, types: TypeNames = new Map(), constants: ReadonlyMap<string, string> = cConstants(source)): Map<string, ArrayParameter | null> {
  const out = new Map<string, ArrayParameter | null>();
  const text = enclosingFunction(source, line, false) ?? '';
  const open = text.indexOf('(');
  const params = open >= 0 ? balanced(text, open) : undefined;
  if (params === undefined) return out;
  const body = text.slice(open + params.length + 2).replace(TEXT_OR_COMMENT, ' ');
  const list = splitTop(params).map((p) => declaration(p.replace(/\s+/g, ' '), types));
  const integers = list.flatMap((p, i) => (p && INTEGER_TYPE.test(p.type) ? [{ i, name: p.name }] : []));
  list.forEach((p, i) => {
    if (!p) return;
    const { name } = p;
    const [, type, one, places] = CLASS_TYPE.exec(p.type) ?? [];
    const own = type !== undefined && className(type) !== undefined;
    const [is, star, fixed] = own ? [p.type, one, places] : (ARRAY_TYPE.exec(p.type) ?? []);
    if (is === undefined) return;
    const use = !star ? 'array' : own ? (usesPlaces(name, body) ? 'array' : 'place') : useOf(name, body);
    if (use === 'place' || walks(name, body)) return void out.set(name, null);
    const replaced = has(body, `(?<!\\*\\s*)${NAME_START}${name}\\s*=(?!=)`) ? { replaced: true as const } : {};
    // "float v[10]": o próprio tipo diz. O gdb não conhece o N do #define: a pergunta leva o número.
    if (fixed && (/^\d+$/.test(fixed) || constants.has(fixed))) return void out.set(name, { size: replaceNames(fixed, constants), ...replaced });
    // Senão, o inteiro logo depois do array, ou o de antes.
    const near = [...integers.filter((n) => n.i > i), ...integers.filter((n) => n.i < i).reverse()].map((n) => n.name);
    const size = near.find((n) => SIZE_NAME.test(n)) ?? near[0];
    if (!size) return void out.set(name, !star || usesOthers(name, body) ? replaced : null);
    const sure = use === 'array' && (SIZE_NAME.test(size) || (near.length === 1 && isLimit(size, body)));
    out.set(name, { size, ...(sure ? {} : { guessed: true }), ...(sure && written(size, body) ? { changes: true } : {}), ...replaced });
  });
  return out;
}
