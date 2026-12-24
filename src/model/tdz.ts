import { IDENT } from './names';

/*
 * O let e o const do JavaScript só nascem quando a declaração roda. No laço, o V8 deixa neles o valor da volta
 * anterior até lá, e o js-debug mostra esse valor: "const dobro = v[i] * 2" ainda nem rodou, e dobro já está no
 * painel, com a conta da volta passada. É leitura de texto, não um parser: na dúvida, a variável fica.
 */

interface Scope {
  open: number;
  close: number;
  /** Corpo de função ou de classe: o que está fora dele pode ter rodado antes. */
  own: boolean;
}

interface Declarator {
  names: string[];
  /** Fim do valor inicial: dali em diante, a variável existe. */
  end: number;
  scope: number;
  /** for (const x of v): só não existe enquanto a coleção é lida, a partir daqui. */
  items?: number;
}

interface Parsed {
  scopes: Scope[];
  declarators: Declarator[];
}

const WORD_BEFORE = '(?<![\\p{L}\\p{N}_$.])';
const HEADER_BEFORE = new RegExp(`${WORD_BEFORE}(?:if|for|while|switch|catch|with)\\s*(?:await\\s*)?$`, 'u');
const CLASS_BEFORE = new RegExp(`${WORD_BEFORE}class(?:\\s[^{};()]*)?$`, 'u');
/** Uma barra depois destes começa uma expressão regular, e não uma divisão. */
const BEFORE_REGEX = new RegExp(`(?:^|[=(,:[!&|?{};+\\-*%<>~^]|${WORD_BEFORE}(?:return|typeof|case|in|of))\\s*$`, 'u');
/** Texto lido para trás à procura do que vem antes de uma chave ou barra. */
const LOOK_BACK = 200;

/** Texto, comentário, template e expressão regular viram espaço: as posições continuam valendo. */
function masked(source: string): string {
  const out = source.split('');
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  const endOfTemplate = (from: number): number => {
    for (let i = from + 1; i < source.length; i++) {
      if (source[i] === '\\') i++;
      else if (source[i] === '`') return i + 1;
      else if (source[i] === '$' && source[i + 1] === '{') {
        let depth = 1;
        for (i += 2; i < source.length && depth > 0; i++) {
          if (source[i] === '`') i = endOfTemplate(i) - 1;
          else if (source[i] === '{') depth++;
          else if (source[i] === '}') depth--;
        }
        i--;
      }
    }
    return source.length;
  };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    let end = i;
    if (ch === '"' || ch === "'") {
      for (end = i + 1; end < source.length && source[end] !== ch && source[end] !== '\n'; end++) if (source[end] === '\\') end++;
      end++;
    } else if (ch === '`') end = endOfTemplate(i);
    else if (ch === '/' && source[i + 1] === '/') end = lineEnd(source, i);
    else if (ch === '/' && source[i + 1] === '*') end = source.indexOf('*/', i) < 0 ? source.length : source.indexOf('*/', i) + 2;
    else if (ch === '/' && BEFORE_REGEX.test(out.slice(Math.max(0, i - LOOK_BACK), i).join(''))) {
      const regex = /^\/(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/\w*/.exec(source.slice(i, lineEnd(source, i)));
      if (regex) end = i + regex[0].length;
    }
    if (end === i) continue;
    blank(i, end);
    // Um valor continua sendo um valor: sem ele, "a = `x`" pareceria linha pela metade.
    if (ch !== '/' || source[i + 1] !== '/' && source[i + 1] !== '*') out[i] = 'x';
    i = end - 1;
  }
  return out.join('');
}

const lineEnd = (text: string, from: number) => (text.indexOf('\n', from) < 0 ? text.length : text.indexOf('\n', from));

/** Sem ponto e vírgula, o comando acaba na quebra de linha, a não ser que uma das duas linhas peça continuação. */
function breaksAt(text: string, i: number): boolean {
  if (text[i] !== '\n') return false;
  const before = text.slice(Math.max(0, i - LOOK_BACK), i).trimEnd().at(-1) ?? '';
  const after = text.slice(i).trimStart()[0] ?? '';
  return !',=+-*/%&|?:<>([{.!~^'.includes(before || ',') && !'.,?:+-*/%&|=<>)]([^'.includes(after || ';');
}

/** Fim de uma expressão que começa em from: a vírgula, o ponto e vírgula, o fecho de fora ou a quebra de linha. */
function expressionEnd(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) && --depth < 0) return i;
    else if (depth === 0 && (ch === ',' || ch === ';' || breaksAt(text, i))) return i;
  }
  return text.length;
}

/** ": Map<string, number>" do TypeScript, até o = ou o fim. */
function typeEnd(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if ('([{<'.includes(ch)) depth++;
    else if (')]}'.includes(ch) || (ch === '>' && text[i - 1] !== '=')) {
      if (--depth < 0) return i;
    } else if (depth === 0 && (ch === ';' || ch === ',' || (ch === '=' && text[i + 1] !== '>') || breaksAt(text, i))) return i;
  }
  return text.length;
}

function closeOf(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i]) && --depth === 0) return i;
  }
  return text.length;
}

/** Partes separadas por sep fora de qualquer parêntese, colchete ou chave. */
function parts(text: string, sep: string, max = Infinity): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length && out.length < max - 1; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i])) depth--;
    else if (depth === 0 && text[i] === sep) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return [...out, text.slice(from)];
}

/** Os nomes que { a, b: c, ...d } e [x, , y = 1] criam. */
function patternNames(pattern: string): string[] {
  const text = pattern.trim();
  if (!/^[{[]/.test(text)) return new RegExp(`^${IDENT}$`, 'u').test(text) ? [text] : [];
  return parts(text.slice(1, -1), ',').flatMap((part) => {
    const [target] = parts(part.trim().replace(/^\.\.\./, ''), '=', 2);
    const [key, renamed] = text[0] === '{' ? parts(target, ':', 2) : [target];
    return patternNames(renamed ?? key);
  });
}

function parse(source: string): Parsed {
  const text = masked(source);
  const scopes: Scope[] = [{ open: -1, close: text.length + 1, own: true }];
  const declarators: Declarator[] = [];
  const stack = [0];
  /** Onde fechou o último parêntese, e se ele era o cabeçalho de um if ou laço. */
  let paren = { at: -1, header: false };
  const headerCloses = new Set<number>();
  const keyword = new RegExp(`${WORD_BEFORE}(?:let|const)(?=\\s*[{[]|\\s+${IDENT})`, 'uy');
  for (let i = 0; i < text.length; i++) {
    while (stack.length > 1 && scopes[stack[stack.length - 1]].close <= i) stack.pop();
    const ch = text[i];
    const before = () => text.slice(Math.max(0, i - LOOK_BACK), i);
    if ('([{'.includes(ch)) {
      const header = ch === '(' && HEADER_BEFORE.test(before());
      const afterParen = paren.at >= 0 && /^\s*(?::[^;{}()]*)?$/.test(text.slice(paren.at + 1, i));
      const own = ch === '{' && (/=>\s*$/.test(before()) || CLASS_BEFORE.test(before()) || (afterParen && !paren.header));
      const close = closeOf(text, i);
      if (header) headerCloses.add(close);
      scopes.push({ open: i, close, own });
      stack.push(scopes.length - 1);
    } else if (ch === ')') {
      paren = { at: i, header: headerCloses.has(i) };
    } else if (ch === '=' && text[i + 1] === '>') {
      const body = i + 2 + (/^\s*/.exec(text.slice(i + 2, i + 2 + LOOK_BACK))?.[0].length ?? 0);
      // O corpo de (x) => x * 2 também é de uma função.
      if (text[body] !== '{') {
        scopes.push({ open: i + 1, close: expressionEnd(text, body), own: true });
        stack.push(scopes.length - 1);
      }
    } else if (ch === 'l' || ch === 'c') {
      keyword.lastIndex = i;
      const word = keyword.exec(text);
      if (word) declarators.push(...declared(text, i + word[0].length, stack[stack.length - 1]));
    }
  }
  return { scopes, declarators };
}

function declared(text: string, from: number, scope: number): Declarator[] {
  const out: Declarator[] = [];
  for (let at = from; ; ) {
    at += /^\s*/.exec(text.slice(at, at + LOOK_BACK))?.[0].length ?? 0;
    const end = '{['.includes(text[at]) ? closeOf(text, at) + 1 : at + (new RegExp(`^${IDENT}`, 'u').exec(text.slice(at, at + LOOK_BACK))?.[0].length ?? 0);
    if (end === at) return out;
    const names = patternNames(text.slice(at, end));
    const items = /^\s+(?:of|in)\s+/.exec(text.slice(end, end + LOOK_BACK));
    if (items) return [...out, { names, scope, end: expressionEnd(text, end), items: end + items[0].length }];
    const typed = /^\s*[!?]?:/.exec(text.slice(end, end + LOOK_BACK));
    const value = typed ? typeEnd(text, end + typed[0].length) : end;
    const stop = expressionEnd(text, value);
    out.push({ names, scope, end: stop });
    if (text[stop] !== ',') return out;
    at = stop + 1;
  }
}

/** O texto é o mesmo a cada passo do F10. */
let last: { source: string; parsed: Parsed } | undefined;

/** Nomes de let e const que, na parada, ainda não foram criados nesta passagem pelo bloco. */
export function notYetCreated(source: string, line: number, column: number): Set<string> {
  if (last?.source !== source) last = { source, parsed: parse(source) };
  const { scopes, declarators } = last.parsed;
  let start = 0;
  for (let k = 1; k < line; k++) start = lineEnd(source, start) + 1;
  const pos = start + column - 1;
  const around = new Set<number>();
  for (let k = scopes.length - 1; k >= 0; k--) {
    if (scopes[k].open >= pos || scopes[k].close < pos) continue;
    around.add(k);
    if (scopes[k].own) break;
  }
  return new Set(declarators.filter((d) => around.has(d.scope) && d.end > pos && (d.items === undefined || pos >= d.items)).flatMap((d) => d.names));
}
