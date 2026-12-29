import { definedConstants } from './constants';
import { replaceNames } from './forHeader';
import { IDENT } from './names';

/*
 * Os nomes que o programa de C dá aos tipos. O gdb escreve o tipo como o código: a variável é "Lista" ou "No *", e o
 * campo do mesmo nó é "struct no *". Sem saber o que cada nome é, Lista não parece um ponteiro, e a lista ligada vira
 * um monte de objetos de dois tipos diferentes.
 */

/** Nome => o tipo escrito no typedef: "Lista" => "struct no *", "struct no" => "No". O struct que só tem o nome do typedef leva a ele mesmo. */
export type TypeNames = ReadonlyMap<string, string>;

const TAGGED = new RegExp(`^(?:struct|union|enum|class)\\s+(${IDENT})$`, 'u');
/** *Lista, Nome[20]. No primeiro nome do typedef, o tipo vem antes. */
const DECLARED = new RegExp(`^(.*?)([*\\s]*)(?<![\\p{L}\\p{N}_$])(${IDENT})\\s*((?:\\[[^\\]]*\\]\\s*)*)$`, 'su');
/** (*Operacao)(int, int) */
const FUNCTION = new RegExp(`^(.*?)\\(\\s*\\*\\s*(${IDENT})\\s*\\)\\s*(\\(.*\\))$`, 'su');
/** using Lista = No *; o template<class T> using é outra coisa. */
const USING = new RegExp(`(?<!>\\s*)\\busing\\s+(${IDENT})\\s*=\\s*([^;]+);`, 'gu');
/** O tipo como o debugger escreve: const, a palavra struct, o nome e o resto (" *", " [5]"). "unsigned int" e "std::string" não são um nome só. */
const WRITTEN = new RegExp(`^((?:(?:const|volatile)\\s+)*)((?:struct|union|enum|class)\\s+)?(${IDENT})(?!\\s*(?:::|<|[\\p{L}\\p{N}_$]))(.*)$`, 'su');
/** Tipos que nascem com o lixo da memória. */
const RAW_TYPE = /^(?:(?:unsigned|signed|long|short)\b.*|int|char|float|double|bool|_Bool|wchar_t|size_t|\w+_t)$/;
const NUMBER = /^(?:(?:unsigned|signed|long|short)\b.*|int|char|float|double|bool|_Bool|void|wchar_t|s?size_t|u?int\d+_t)$/;
/** O que é da biblioteca: std::string, __gnu_cxx::__normal_iterator. */
const LIBRARY = /^(?:std|__\w+)$/;

/** Texto, comentário e diretiva viram espaço: as posições continuam valendo. */
export function masked(source: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|(?<![\p{L}\p{N}_])'(?:[^'\\\n]|\\.)*'/gu, (s) => (s[0] === '/' ? blank(s) : `0${blank(s.slice(1))}`))
    .replace(/^[ \t]*#(?:[^\n]*\\\r?\n)*[^\n]*/gm, blank);
}

/** Os nomes de tipo que o arquivo cria. */
export function typedefs(source: string): Map<string, string> {
  const names = new Map<string, string>();
  if (!/\b(?:typedef|using)\b/.test(source)) return names;
  const put = (name: string, type: string) => {
    if (!names.has(name)) names.set(name, type);
  };
  const text = replaceNames(masked(source), definedConstants(source));
  for (const { index } of text.matchAll(/\btypedef\b/g)) {
    const [first, ...others] = split(statement(text, index + 'typedef'.length));
    const declared = [first, ...others].flatMap((piece) => {
      const fn = FUNCTION.exec(piece);
      if (fn) return [{ base: fn[1], name: fn[2], after: `(*)${fn[3]}` }];
      const d = DECLARED.exec(piece);
      return d ? [{ base: d[1], name: d[3], after: (d[2] + d[4]).replace(/\s+/g, '') }] : [];
    });
    const base = number(declared[0]?.base.replace(/\s+/g, ' ').trim() ?? '');
    if (!base) continue;
    const tagged = /^(?:struct|union|enum|class)\b/.test(base);
    // typedef struct no {...} No, *Lista: para o programa, o struct se chama No.
    const own = tagged ? declared.find((d) => d.after === '')?.name : undefined;
    const real = own ?? (!tagged || TAGGED.test(base) ? base : undefined);
    if (real === undefined) continue;
    if (own !== undefined && TAGGED.test(base)) put(base, own);
    for (const d of declared) put(d.name, d.name === own ? own : join(real, d.after));
  }
  for (const [, name, type] of text.matchAll(USING)) put(name, type.trim());
  // Num arquivo C++, o debugger escreve "no", sem a palavra struct.
  for (const [name, type] of [...names]) {
    const tag = TAGGED.exec(name)?.[1];
    if (tag) put(tag, type);
  }
  return names;
}

/** class Cachorro : public Animal, struct Quadrado final : Forma. */
const INHERITS = new RegExp(`\\b(?:class|struct)\\s+${IDENT}(?:\\s+final)?\\s*:(?!:)([^{};]+)\\{`, 'gu');

/** As classes de que outra classe do arquivo herda. */
export function baseClasses(source: string): string[] {
  return [...masked(source).matchAll(INHERITS)].flatMap(([, bases]) => bases.split(',').map((b) => className(b.replace(/\b(?:public|protected|private|virtual)\b/g, '').trim())).filter((b) => b !== undefined));
}

const INCLUDE = /^[ \t]*#[ \t]*include[ \t]*"([^"\n]+)"/gm;
/** Um .h inclui outro, que inclui outro: daqui para baixo já não é um programa de estudo. */
const MAX_DEPTH = 3;
const MAX_FILES = 20;

/** O texto do arquivo e o de cada .h que ele inclui, pelo caminho de cada um. */
export async function withIncluded(file: string, read: (file: string) => Promise<string | undefined>): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  const seen = new Set<string>();
  let level = [file];
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    const included: string[] = [];
    for (const f of level) {
      if (seen.has(f) || seen.size >= MAX_FILES) continue;
      seen.add(f);
      const text = await read(f);
      if (text === undefined) continue;
      texts.set(f, text);
      for (const [, path] of text.matchAll(INCLUDE)) included.push(beside(f, path));
    }
    level = included;
  }
  return texts;
}

/** Onde podem estar as funções que o .h só anuncia: no arquivo de mesmo nome. */
export function implementations(header: string): string[] {
  const [, name] = /^(.*)\.(?:h|hh|hpp|hxx)$/i.exec(header) ?? [];
  return name === undefined ? [] : ['c', 'cpp', 'cc', 'cxx'].map((end) => `${name}.${end}`);
}

/** O caminho escrito num #include, a partir da pasta do arquivo que inclui. */
function beside(file: string, path: string): string {
  const parts: string[] = [];
  for (const part of `${file.replace(/[^\\/]*$/, '')}${path}`.split(/[\\/]/)) {
    if (part === '..' && parts.length > 0) parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** O comando que começa em from, sem os corpos entre chaves. */
function statement(text: string, from: number): string {
  let out = '';
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === ';' && depth === 0) break;
    if (ch === '}') depth--;
    else if (ch === '{') depth++;
    else if (depth === 0) out += ch;
  }
  return out;
}

/** As partes separadas por vírgula, fora de parênteses e de < >. */
function split(text: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const ch of text) {
    if ('(<['.includes(ch)) depth++;
    else if (')>]'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += ch;
  }
  return parts.map((p) => p.trim());
}

/** "unsigned" é unsigned int, e "long int", long: os nomes que o debugger usa. */
const number = (type: string) => type.replace(/^((?:un)?signed)$/, '$1 int').replace(/\b(long|short) int$/, '$1');

/** "No" e "*" viram "No *"; "No *" e "*", "No **"; "char [20]" e "[3]", "char [3][20]". */
function join(base: string, after: string): string {
  if (!after) return base;
  if (after.startsWith('[') && base.includes('[')) return base.replace('[', `${after}[`);
  return base + (base.endsWith('*') ? '' : ' ') + after;
}

/** O tipo de verdade: "Lista *" é "No **", e "Nome [3]", "char [3][20]". O que não é um nome do programa fica como está. */
export function resolveType(type: string, names: TypeNames, seen: ReadonlySet<string> = new Set()): string {
  const [, qualifiers, tag = '', name, rest] = WRITTEN.exec(type) ?? [];
  if (name === undefined) return type;
  const key = tag ? `${tag.trim()} ${name}` : name;
  const to = seen.has(key) ? undefined : names.get(key);
  if (to === undefined) return type;
  const real = resolveType(to, names, new Set([...seen, key]));
  const after = rest.trim();
  // O ponteiro para o array inteiro, ou para o ponteiro de função, fica com o nome que o programa deu.
  if (/[[(]/.test(real) && after && !(after.startsWith('[') && !real.includes('('))) return type;
  return (real.startsWith('const ') ? '' : qualifiers) + join(real, after);
}

/** "const Elemento *v" é o nome v com o tipo de verdade, "const int *". undefined no que não se escreve assim, como um ponteiro de função. */
export function declaration(text: string, names: TypeNames): { name: string; type: string } | undefined {
  const [, base, stars, name, sizes] = DECLARED.exec(text.trim()) ?? [];
  return base?.trim() ? { name, type: resolveType(join(number(base.trim()), (stars + sizes).replace(/\s+/g, '')), names) } : undefined;
}

/** A variável deste tipo, declarada sem valor, guarda o lixo da memória. Uma classe do C++ pode ter um construtor. */
export function startsRaw(type: string, names: TypeNames): boolean {
  const to = withoutArguments(resolveType(type.replace(/^std::(?=\w+_t$)/, ''), names));
  return RAW_TYPE.test(to) || /[*[(]/.test(to) || names.get(to) === to;
}

/** "Pilha<std::vector<int> >::No" vira "Pilha::No". */
function withoutArguments(type: string): string {
  let out = '';
  let depth = 0;
  for (const ch of type) {
    if (ch === '<') depth++;
    if (depth === 0) out += ch;
    if (ch === '>') depth--;
  }
  return out;
}

/** O nome curto da classe: No em "const Lista::No" e em "Pilha<int>::No". undefined para número, ponteiro, array e o que é da biblioteca. */
export function className(type: string): string | undefined {
  if (type.includes('(*')) return undefined;
  // (anonymous namespace)::No, main()::No
  const plain = withoutArguments(type.replace(/\b(?:const|volatile|struct|class|union|enum)\b/g, ' ')).replace(/\([^()]*\)/g, '');
  const parts = plain.trim().split(/\s*::\s*/);
  const name = parts[parts.length - 1];
  if (parts.some((p) => LIBRARY.test(p)) || NUMBER.test(name)) return undefined;
  return new RegExp(`^${IDENT}$`, 'u').test(name) ? name : undefined;
}
