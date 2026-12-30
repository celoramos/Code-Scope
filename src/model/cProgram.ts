import { field, parsePath, rebuilt, type Path } from './cPath';
import { closing, splitArguments, type Statement } from './cStatements';
import { masked, typedefs } from './cTypes';
import { IDENT, NAME_START } from './names';

/*
 * As funções que um programa de C ou C++ escreve, e o que se reconhece nos comandos delas: quem é chamado, quem recebe valor
 * e o que faz a função sair. O texto já vem sem comentário e sem o que está entre aspas (masked, em cTypes.ts).
 */

export interface Fn {
  /** Vazio para o pedaço de código que rodou. */
  name: string;
  params: readonly string[];
  /** Os parâmetros como estão escritos. */
  header: string;
  body: string;
  method: boolean;
}

/** Um lugar escrito no código: n, *n, (*l)->itens, v[i].nota. */
export const PLACE = `(?:\\(\\s*\\*\\s*${IDENT}\\s*\\)|\\**\\s*${IDENT})(?:\\s*(?:->|\\.)\\s*${IDENT}|\\s*\\[[^\\]]*\\])*`;
/** No *a = x, *b = y: o * é do tipo. */
export const DECLARES = new RegExp(`^\\s*(?!(?:return|delete|throw)\\b)(?:(?:const|static|struct|unsigned)\\s+)*${IDENT}(?:\\s*::\\s*${IDENT})*(?:\\s*<[^;=]*>)?[\\s*&]+${IDENT}\\s*(?:[=,;[{(]|$)`, 'u');
/** f(, p->f( e p.f(: o objeto, a seta ou o ponto, e o nome. */
export const CALLED = new RegExp(`(?:(${IDENT}(?:\\s*(?:->|\\.)\\s*${IDENT})*)\\s*(->|\\.)\\s*)?${NAME_START}(${IDENT})\\s*\\(`, 'gu');
/** Palavras e tipos que vêm antes de um parêntese: return (x), new int(5). */
export const WORD = /^(?:return|sizeof|delete|new|and|or|not|int|char|float|double|bool|long|short|unsigned|malloc|calloc|realloc|strdup)$/;
export const LEAVES = /^\s*(return|break|continue|goto|throw|exit)\b/;
export const NULL = /^(?:NULL|nullptr|0)$/;
/** O cabeçalho de uma função, quando a linha parada é ele. */
export const HEADER = new RegExp(`^\\s*(?!(?:else|return|if|while|for|switch|do)\\b)(?:[\\p{L}_][\\p{L}\\p{N}_:<>,]*[\\s*&]+)*~?${IDENT}\\s*\\([^;{}]*\\)[^;{}()]*\\{`, 'u');
/** Funções dentro de funções. */
export const MAX_DEPTH = 5;

export class Functions {
  protected readonly source: string;
  private readonly found = new Map<string, Fn[]>();
  /** Os nomes de tipo que já são ponteiros: Lista l. */
  private readonly pointers: string;

  constructor(source: string) {
    this.source = masked(source);
    this.pointers = [...typedefs(source)].flatMap(([name, type]) => (type.endsWith('*') ? [`|${NAME_START}${name}\\s+`] : [])).join('');
  }

  /** As funções do programa com este nome. method: chamada com um objeto na frente. */
  functions(name: string, method: boolean): Fn[] {
    const known = this.found.get(name);
    if (known) return known;
    const header = new RegExp(`(::\\s*)?(?<![\\p{L}\\p{N}_$.>])${name.replace(/\$/g, '\\$')}\\s*\\(([^(){};]*)\\)\\s*(?:(?:const|noexcept|override|final)\\s*)*(?::(?!:)[^{};]*)?\\{`, 'gu');
    const list = [...this.source.matchAll(header)].map((m): Fn => {
      const open = m.index + m[0].length - 1;
      const params = splitArguments(m[2]).map((p) => new RegExp(`(${IDENT})\\s*(?:\\[[^\\]]*\\]\\s*)*$`, 'u').exec(p)?.[1] ?? '');
      return { name, params, header: m[2], body: this.source.slice(open + 1, closing(this.source, open)), method: method || m[1] !== undefined };
    });
    this.found.set(name, list);
    return list;
  }

  /**
   * O ponteiro por que a condição pergunta, quando ela é só isso: p != NULL, !p, vazia(p). alive: ela dá verdadeiro quando há
   * alguma coisa lá.
   */
  nullTest(condition: string, fn: Fn, depth = 0): { path: Path; alive: boolean } | undefined {
    let text = bare(condition);
    let alive = true;
    for (; /^!(?!=)/.test(text); alive = !alive) text = bare(text.slice(1));
    const [left, op, right, more] = text.split(/\s*([!=]=)\s*/);
    if (more !== undefined || /&&|\|\|/.test(text) || (op && !NULL.test(left) && !NULL.test(right))) return undefined;
    const path = parsePath(op && NULL.test(left) ? right : left);
    // "if (achou)" e "tamanho == 0" perguntam por um número: só um ponteiro pode ser NULL.
    if (path) return (op && left !== '0' && right !== '0') || this.isPointer(path, fn) ? { path, alive: alive === (op !== '==') } : undefined;
    const [, object, arrow, name = '', given = ''] = new RegExp(`^(?:(${IDENT})\\s*(->|\\.)\\s*)?(${IDENT})\\s*\\((.*)\\)$`, 'su').exec(text) ?? [];
    const [asked, ...others] = name && depth < 2 && !WORD.test(name) ? this.functions(name, object !== undefined || fn.method) : [];
    const answer = asked && others.length === 0 ? answers(asked.body) : undefined;
    const inside = answer && this.nullTest(answer.test, asked, depth + 1);
    const reached = inside && passed(inside.path, asked, splitArguments(given), object, arrow);
    return reached && { path: reached, alive: alive === (inside.alive === answer.yes) };
  }

  private isPointer(path: Path, fn: Fn): boolean {
    if (path.kind !== 'name' && path.kind !== 'field') return true;
    const declared = new RegExp(`(?:\\*\\s*(?:const\\s+)?${this.pointers})${path.name}\\s*(?:[;,=)[]|$)`, 'u');
    return declared.test(path.kind === 'name' && fn.name !== '' && !fn.method ? `${fn.header};${fn.body}` : `${fn.header};${this.source}`);
  }
}

/** A pergunta que a função responde: return p == NULL; ou if (p == NULL) return 1; return 0;. yes: responde que sim quando ela dá verdadeiro. */
function answers(body: string): { test: string; yes: boolean } | undefined {
  const [, value] = /^\s*return\b([^;]*);\s*$/.exec(body) ?? [];
  const [, test, yes, no] =
    /^\s*if\s*\((.*)\)\s*\{?\s*return\s+(\w+)\s*;\s*\}?\s*(?:else\b\s*)?\{?\s*return\s+(\w+)\s*;\s*\}?\s*$/s.exec(body) ?? /^(.*?)\?\s*(\w+)\s*:\s*(\w+)\s*$/s.exec(bare(value ?? '')) ?? [];
  if (test === undefined) return value === undefined ? undefined : { test: value, yes: true };
  const [a, b] = [yes, no].map((word) => (/^(?:1|true)$/i.test(word) ? true : /^(?:0|false)$/i.test(word) ? false : undefined));
  return a === undefined || b === undefined || a === b ? undefined : { test, yes: a };
}

/** O contador do for que passa por todas as posições, e até onde ele vai: int i = 0; i < n; i++. */
export function counterOf(s: Extract<Statement, { kind: 'loop' }>): { name: string; limit: string } | undefined {
  const [, name, limit] = new RegExp(`^\\s*(${IDENT})\\s*(?:<|!=)([^&|]+)$`, 'u').exec(s.test) ?? [];
  if (!name) return undefined;
  const fromZero = new RegExp(`${NAME_START}${name}\\s*=\\s*0\\s*(?:,|$)`, 'u').test(s.init);
  return fromZero && new RegExp(`^\\s*(?:${name}\\s*(?:\\+\\+|\\+=\\s*1)|\\+\\+\\s*${name})\\s*$`, 'u').test(s.step) ? { name, limit } : undefined;
}

/** O caminho de dentro da função, escrito com o que a chamada passou. */
export function passed(path: Path, callee: Fn, given: readonly string[], object?: string, arrow?: string): Path | undefined {
  const argument = (name: string) => given[callee.params.indexOf(name)];
  const self = parsePath(arrow === '.' ? `&${object}` : (object ?? 'this'));
  return rebuilt(
    path,
    (name) => (callee.params.includes(name) ? parsePath(argument(name) ?? '') : name === 'this' ? self : callee.method && self ? field(self, name) : undefined),
    (at) => (callee.params.includes(at) ? argument(at) : at),
  );
}

/** A função declara uma variável com este nome? */
export function declaresName(body: string, name: string): boolean {
  return new RegExp(`${NAME_START}(?!(?:return|delete|throw|new|case|goto)\\b)${IDENT}(?:\\s*<[^;=]*>)?[\\s*&]+${name.replace(/\$/g, '\\$')}\\s*[;,=:([{]`, 'u').test(body);
}

/** Sem espaços e sem os parênteses de fora. */
export function bare(text: string): string {
  const t = text.trim();
  return t.startsWith('(') && closing(t, 0) === t.length - 1 ? bare(t.slice(1, -1)) : t;
}
