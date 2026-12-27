/*
 * Lua e Ruby abrem os blocos com palavras e fecham com "end". O leitor de blocos, de condições e de
 * funções entende chaves. Aqui o texto do programa vira um equivalente com chaves, com o mesmo número
 * de linhas ("if x > 3 then" vira "if ( x > 3 ) {"), que serve só para achar a estrutura: o painel
 * mostra sempre a linha original. É leitura de texto, não um parser: na dúvida a palavra fica como está.
 */

import { NEGATED } from './block';

/** Marca no lugar de cada texto entre aspas: um "end" dentro dele não fecha nada. */
const HOLE = /\uE000(\d+)\uE000/g;

/** Troca textos e comentários, muda o resto e devolve os textos ao lugar. */
function withoutText(source: string, texts: RegExp, change: (code: string) => string): string {
  const kept: string[] = [];
  // Texto ou comentário de várias linhas: só as quebras interessam, para as linhas continuarem batendo.
  const bare = source.replace(texts, (s) => (s.includes('\n') ? s.replace(/[^\n]/g, '') : /^(?:--|#)/.test(s) ? `//${s.replace(/^(?:--|#)/, '')}` : `\uE000${kept.push(s) - 1}\uE000`));
  return change(bare).replace(HOLE, (_, k: string) => kept[Number(k)]);
}

const once = (convert: (source: string) => string) => {
  let last: { source: string; braced: string } | undefined;
  // A mesma parada pergunta várias vezes pelo mesmo arquivo.
  return (source: string) => {
    if (last?.source !== source) last = { source, braced: convert(source) };
    return last.braced;
  };
};

const LUA_TEXT = /--\[(=*)\[[\s\S]*?\]\1\]|\[(=*)\[[\s\S]*?\]\2\]|--[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;
const LUA_WORD = /\/\/[^\n]*|(?<![\p{L}\p{N}_.:])(?:function\s*[\p{L}\p{N}_.:]*\s*\([^)]*\)|if|then|elseif|else|while|for|do|repeat|end)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_.:])until(?![\p{L}\p{N}_])[^\n;]*?(?=\s*(?:[;\n]|$|\/\/|(?<![\p{L}\p{N}_.:])(?:end|else|elseif|until)(?![\p{L}\p{N}_])))/gu;

export const luaBraced = once((source) =>
  // A divisão inteira do Lua é "//", que para o leitor seria um comentário.
  withoutText(source.replace(/(?<=[\w)\]]\s*)\/\/(?=\s*[\w(])/g, '÷'), LUA_TEXT, (code) => {
    // Palavra que ainda espera o "then" ou o "do" dela.
    let waiting = false;
    return code.replace(LUA_WORD, (word) => {
      if (word.startsWith('//')) return word;
      if (word.startsWith('function')) return `${word} {`;
      if (word.startsWith('until')) {
        const test = word.slice('until'.length).trim();
        // A condição que continua na linha de baixo só fecha o bloco.
        return !test || /(?<![\p{L}\p{N}_])(?:and|or|not)$|[-+*/<>=~,(.]$/u.test(test) ? '}' : `} until${NEGATED} (${test})`;
      }
      switch (word) {
        case 'if':
        case 'while':
        case 'for':
          waiting = true;
          return `${word} (`;
        case 'elseif':
          waiting = true;
          return '} else if (';
        case 'then':
        case 'do':
          if (!waiting) return '{';
          waiting = false;
          return ') {';
        case 'else':
          return '} else {';
        case 'repeat':
          return 'do {';
        default:
          return '}';
      }
    });
  }),
);

const RUBY_TEXT = /^=begin[\s\S]*?^=end[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?<![\p{L}\p{N}_$?&])#[^\n]*/gmu;
/** O que vem antes de um bloco usado como valor: x = if ..., total += case ... */
const VALUE = /^(.*?[^=!<>]=\s*|return\s+)?((?:if|unless|while|until|case|begin|for)(?![\p{L}\p{N}_?!:]).*)$/su;

interface Opened {
  /** Onde a chave que abriu está, para o "try" que um rescue de def precisa. */
  at: number;
  kind: 'def' | 'begin' | 'do' | 'other';
  tried?: boolean;
  /** O begin tem um rescue: não é o corpo de um laço. */
  caught?: boolean;
}

export const rubyBraced = once((source) =>
  withoutText(source, RUBY_TEXT, (code) => {
    const out: string[] = [];
    const open: Opened[] = [];
    const push = (text: string, kind: Opened['kind'] = 'other') => {
      open.push({ at: out.length, kind });
      out.push(text);
    };
    /** Um rescue direto no def (ou no do) é como se o corpo estivesse dentro de um begin. */
    const clause = (text: string) => {
      const top = open.at(-1);
      if (top && top.kind !== 'begin' && !top.tried) {
        top.tried = true;
        out[top.at] += ' try {';
      }
      if (top) top.caught = true;
      out.push(`} ${text} {`);
    };
    const statement = (raw: string): void => {
      const [, lead, s, tail] = /^(\s*)(.*?)(\s*)$/s.exec(raw) as RegExpExecArray;
      const [, before = '', body = s] = VALUE.exec(s) ?? [];
      const head = lead + before;
      const m = /^(\S+?)(?:\s+(.*))?$/s.exec(body);
      const [word, rest = ''] = [m?.[1] ?? '', m?.[2] ?? ''];
      switch (word) {
        case 'def': {
          const def = /^(?:self\.)?([^\s(=]+[?!=]?)\s*(?:\(([^)]*)\)|([^=]*))\s*(=(?!=).*)?$/s.exec(rest);
          const name = `function ${def?.[1] ?? rest}(${(def?.[2] ?? def?.[3] ?? '').trim()}) {`;
          // def dobro = @saldo * 2: a função cabe na linha e não tem end.
          if (def?.[4]) out.push(`${head}${name} ${def[4].slice(1)} }${tail}`);
          else push(`${head}${name}`, 'def');
          return;
        }
        // Conta < Base vira Conta extends Base, como o leitor de classes espera; class << self não herda nada.
        case 'class':
        case 'module':
          return push(`${head}${body.replace(/^(class\s+[^\s<]+)\s*<\s*/, '$1 extends ')} {`);
        case 'if':
        case 'while':
        case 'for':
        case 'unless':
        case 'until':
          return push(`${head}${word}${word.startsWith('un') ? NEGATED : ''} (${rest.replace(/\s+do$/, '')}) {`);
        case 'case':
          return push(`${head}switch (${rest}) {`);
        case 'begin':
          return push(`${head}try {`, 'begin');
        case 'elsif':
          return void out.push(`${head}} else if (${rest}) {`);
        case 'else':
          out.push(`${head}} else {`);
          // else if x: outro if, dentro do else, com o end dele.
          return rest ? statement(` ${rest}`) : undefined;
        case 'rescue':
          return clause(`catch (${rest})`);
        case 'ensure':
          return clause('finally');
      }
      const end = /^end(?![\p{L}\p{N}_?!:])(.*)$/su.exec(body);
      // begin ... end while x: o corpo roda uma vez antes do teste.
      const loop = end && /^\s+(while|until)\s+(.+)$/s.exec(end[1]);
      const top = open.at(-1);
      if (loop && top?.kind === 'begin' && !top.caught) {
        open.pop();
        out[top.at] = out[top.at].replace(/try \{$/, 'do {');
        return void out.push(`${head}} ${loop[1]}${loop[1] === 'until' ? NEGATED : ''} (${loop[2]})${tail}`);
      }
      if (end && open.length > 0) return void out.push(`${head}${open.pop()?.tried ? '}}' : '}'}${end[1]}${tail}`);
      const block = /^(.*)\bdo\s*(\|[^|]*\|)?$/s.exec(body);
      if (block) return push(`${head}${block[1]}do {`, 'do');
      // return 1 if n <= 1: a condição vem antes, como nas outras linguagens.
      const modifier = /^(.+?)\s+(if|while|unless|until)\s+(.+)$/s.exec(body);
      out.push(modifier ? `${head}${modifier[2]}${modifier[2].startsWith('un') ? NEGATED : ''} (${modifier[3]}) ${modifier[1]}${tail}` : raw);
    };
    for (const [i, whole] of code.split('\n').entries()) {
      if (i > 0) out.push('\n');
      const comment = whole.indexOf('//');
      const line = comment < 0 ? whole : whole.slice(0, comment);
      // if x > 3 then a else b end, tudo na mesma linha.
      const single = /(?<![\p{L}\p{N}_.:@$])end\s*$/u.test(line) && /(?<![\p{L}\p{N}_.:@$])(?:if|unless|case|while)\s/u.test(line);
      const pieces = line.replace(/\s+then(?=\s|$)/g, ';').replace(single ? /\s+(else|end)(?=\s|$)/g : /$^/g, '; $1;').split(';');
      pieces.forEach((p, k) => (p.trim() || k === 0 ? statement(p) : undefined));
      if (comment >= 0) out.push(whole.slice(comment));
    }
    return out.join('');
  }),
);
