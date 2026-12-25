/*
 * Uma condição já com os valores no lugar dos nomes ("4 == 4", "!(2 > 3)") calculada aqui, sem perguntar
 * ao debugger. Serve ao Rust: o CodeLLDB avalia v[i] como conta de ponteiro quando v é uma referência, e
 * responde falso para o que é verdadeiro. É de propósito uma calculadora pequena: um nome que sobrou, uma
 * chamada, tipos misturados ou uma conta que o programa poderia recusar dão undefined, e o painel não diz
 * o que a condição vai dar.
 */

type Value = { t: 'int' | 'float'; v: number } | { t: 'bool'; v: boolean } | { t: 'text' | 'char'; v: string };

/** Uma conta que passa disto pode não caber num i32, e aí o programa para com erro. */
const MAX_RESULT = 2 ** 31;

const TOKEN = /\s*(?:(\d[\d_]*(?:\.\d+)?)(?:_?([iu](?:8|16|32|64|128|size)|f32|f64))?(?![\p{L}\p{N}_.])|("[^"\\…]*")|('[^'\\…]')|(true|false|as)(?![\p{L}\p{N}_])|(i32|i64|isize|u32|u64|usize|f32|f64)(?![\p{L}\p{N}_])|([=!<>]=|[-+*/%()<>!&]))/uy;

interface Token {
  kind: 'value' | 'as' | 'type' | 'op';
  text: string;
  value?: Value;
}

function tokens(text: string): Token[] | undefined {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  const end = text.trimEnd().length;
  while (TOKEN.lastIndex < end) {
    const m = TOKEN.exec(text);
    if (!m) return undefined;
    const [, number, suffix, string, char, word, type, op] = m;
    if (number !== undefined) {
      const v = Number(number.replaceAll('_', ''));
      const float = number.includes('.') || suffix?.startsWith('f');
      if (!float && !Number.isSafeInteger(v)) return undefined;
      out.push({ kind: 'value', text: number, value: { t: float ? 'float' : 'int', v } });
    } else if (string !== undefined) out.push({ kind: 'value', text: string, value: { t: 'text', v: string } });
    else if (char !== undefined) out.push({ kind: 'value', text: char, value: { t: 'char', v: char } });
    else if (word !== undefined) out.push(word === 'as' ? { kind: 'as', text: word } : { kind: 'value', text: word, value: { t: 'bool', v: word === 'true' } });
    else if (type !== undefined) out.push({ kind: 'type', text: type });
    else out.push({ kind: 'op', text: op });
  }
  return out;
}

/** O que a condição dá, ou undefined quando não dá para ter certeza. */
export function compute(text: string): boolean | undefined {
  const list = tokens(text);
  if (!list || list.length === 0) return undefined;
  let at = 0;
  const op = (...ops: string[]) => (list[at]?.kind === 'op' && ops.includes(list[at].text) ? list[at++].text : undefined);

  const primary = (): Value | undefined => {
    if (op('(')) {
      const inside = comparison();
      return inside && op(')') ? inside : undefined;
    }
    return list[at]?.kind === 'value' ? list[at++].value : undefined;
  };
  const unary = (): Value | undefined => {
    const sign = op('!', '-', '*', '&');
    if (!sign) return primary();
    const v = unary();
    if (!v || sign === '*' || sign === '&') return v;
    if (sign === '!') return v.t === 'bool' ? { t: 'bool', v: !v.v } : undefined;
    return v.t === 'int' || v.t === 'float' ? { t: v.t, v: -v.v } : undefined;
  };
  const cast = (): Value | undefined => {
    let v = unary();
    while (v && list[at]?.kind === 'as') {
      at++;
      const type = list[at]?.kind === 'type' ? list[at++].text : undefined;
      v = type ? converted(v, type) : undefined;
    }
    return v;
  };
  const chain = (next: () => Value | undefined, ...ops: string[]) => () => {
    let a = next();
    for (let sign = op(...ops); a && sign; sign = op(...ops)) {
      const b = next();
      a = b && arithmetic(a, sign, b);
    }
    return a;
  };
  const sum = chain(chain(cast, '*', '/', '%'), '+', '-');
  const comparison = (): Value | undefined => {
    const a = sum();
    const sign = a && op('==', '!=', '<=', '>=', '<', '>');
    if (!a || !sign) return a;
    const b = sum();
    const v = b && compare(a, sign, b);
    return v === undefined ? undefined : { t: 'bool', v };
  };

  const result = comparison();
  return at === list.length && result?.t === 'bool' ? result.v : undefined;
}

function converted(v: Value, type: string): Value | undefined {
  if (v.t !== 'int' && v.t !== 'float') return undefined;
  if (type.startsWith('f')) return { t: 'float', v: v.v };
  const n = Math.trunc(v.v);
  // -1 as usize vira um número enorme, e um valor grande demais dá a volta.
  return Math.abs(n) < MAX_RESULT && !(type.startsWith('u') && n < 0) ? { t: 'int', v: n } : undefined;
}

function arithmetic(a: Value, op: string, b: Value): Value | undefined {
  if ((a.t !== 'int' && a.t !== 'float') || a.t !== b.t) return undefined;
  const [x, y] = [a.v, b.v];
  if ((op === '/' || op === '%') && y === 0) return undefined;
  const v = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '%' ? x % y : x / y;
  if (a.t === 'float') return { t: 'float', v };
  // 2 - 5 em usize para o programa; com um negativo na conta, o tipo só pode ter sinal.
  if (v < 0 && x >= 0 && y >= 0) return undefined;
  return Math.abs(v) < MAX_RESULT ? { t: 'int', v: Math.trunc(v) + 0 } : undefined;
}

function compare(a: Value, op: string, b: Value): boolean | undefined {
  if (a.t !== b.t) return undefined;
  if (a.t !== 'int' && a.t !== 'float') return op === '==' ? a.v === b.v : op === '!=' ? a.v !== b.v : undefined;
  const [x, y] = [a.v, b.v as number];
  // O debugger arredonda o que mostra: 0.1 e 0.10000000149 podem ser o mesmo valor, ou não.
  if (a.t === 'float' && Math.abs(x - y) <= 1e-5 * Math.max(Math.abs(x), Math.abs(y)) && !(x === y && Number.isInteger(x * 1024))) return undefined;
  return { '==': x === y, '!=': x !== y, '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y }[op];
}
