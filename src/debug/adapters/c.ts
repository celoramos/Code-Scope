import type { DapScope, DapStackFrame, DapVariable } from '../dap';
import { asInteger, asLibrary, bigIntegerText, numericIndex, type LanguageAdapter, type VariableShape } from './adapter';
import { onDisk } from '../../core/programPhase';
import { cConstants } from '../../model/constants';
import { className } from '../../model/cTypes';
import { cGlobals } from '../../model/outer';

/*
 * C e C++ pela extensão C/C++ (ms-vscode.cpptools): cppdbg com gdb ou lldb,
 * cppvsdbg com o debugger do Visual Studio. Formatos observados no gdb real
 * (teste de descoberta, gcc 16 do w64devkit):
 *   escopos:   "Locals" e "Registers" (caro)
 *   array:     value "[5]", type "int [5]"; filhos "[0]".."[4]"
 *   ponteiro:  value "0x791340", type "struct No *"; os filhos já são os campos
 *              do struct apontado (o gdb segue o ponteiro); NULL é "0x0"
 *   inteiro:   value "5", type "int"
 * O endereço é a identidade: dois ponteiros com o mesmo endereço apontam para
 * o mesmo struct.
 *
 * Coleções do C++. Observado no cppdbg real com gdb sem os pretty-printers do
 * Python (w64devkit, teste de integração vetor.cpp): std::vector tem value "{...}" e só o _Vector_base como filho, mas
 * as expressões em VECTOR_SIZE e VECTOR_ITEMS leem os itens; std::map é uma
 * árvore por dentro e fica de fora. Com os pretty-printers (o gdb do Linux), pelo
 * formato documentado, sem exemplo que confirme ainda: "std::vector of length 3,
 * capacity 4" e "std::map with 2 elements", com filhos "[0]" e '["chave"]'.
 */

const INTEGER = /^(?:const )?(?:unsigned |signed )?(?:int|short|long|long long|long int|short int|size_t|ssize_t|u?int\d+_t)$/;
const SCALAR = /^(?:const )?(?:float|double|long double|bool|_Bool|char)$/;
/** Guardam um número pequeno: unsigned char x = 255. Quem guarda uma letra é o char. */
const BYTE = /^(?:(?:un)?signed char|u?int8_t)$/;
/** O número e a letra: "65 'A'". Sem letra, "-128 '\200'" ou "201 ''", conforme o caminho até aqui. */
const LETTER = /^(-?\d+) '(.*)'$/su;
const NO_LETTER = /^(?:|\\\d{3}|\p{C}|\uFFFD)$/u;
/** "int [2][3]": a primeira medida é a das linhas. "int (*)[3]" é um ponteiro para a linha, e não um array. */
const ARRAY = /^[^[(]*\[(\d+)\]/;
/** O int m[][3] que a função recebe. */
const ROW_POINTER = /\(\*\)(?:\[\d+\])+$/;
/** AZUL ou, no enum class, Cor::AZUL. */
const CONSTANT = /^[\p{L}_][\p{L}\p{N}_]*(?:::[\p{L}_][\p{L}\p{N}_]*)*$/u;
const VECTOR = /^(?:const )?std::(?:__\w+::)?vector</;
const VECTOR_BOOL = /^(?:const )?std::(?:__\w+::)?vector<bool\b/;
/**
 * Outros contêineres, só com os pretty-printers (gdb do w64devkit no estresse):
 * "std::set with 2 elements" e "std::stack wrapping: std::deque with 1 element",
 * com os itens em "[0]", "[1]"... Na pilha, [0] é o fundo; na fila, a frente.
 */
const CONTAINER = /^(?:const )?std::(?:__\w+::)?(stack|queue|priority_queue|deque|list|forward_list|set|multiset|unordered_set|unordered_multiset)</;
/** std::string: "std::string" no topo, "std::__cxx11::basic_string<char, ...>" dentro de um vector. */
const STRING = /^(?:const )?std::(?:__\w+::)?(?:string|basic_string<char\b)/;
const MAP = /^(?:const )?std::(?:__\w+::)?(?:unordered_)?map</;
/** No *, const Lista::No *, Pilha<int> * const (o this). */
const POINTER = /^(.*?)\s*\*(?:\s*const)?$/s;
/** A parte do objeto que vem da classe de cima. */
const BASE = / \(base\)$/;
/** Quantos itens o valor diz ter: "of length 3", "with 2 elements", "{ size=3 }". */
const COUNT = /(?:of length |with |size=)(\d+)/;
/** Até o primeiro \0: "\000" no gdb, "\0" no lldb. "\033" é outro caractere, e "\\0" é uma barra seguida de zero. */
const TEXT_UNTIL_NUL = /^(?:[^\\]|\\(?!0(?:00|(?![0-7])))[\s\S])*/;
/** int (*op)(int), void (Pilha::*metodo)(int): a variável guarda uma função. */
const FUNCTION_POINTER = /\((?:[\p{L}\p{N}_]+::)*\*(?:\s*const)?\)\s*\(/u;
/** O nome da função, no fim do endereço: "0x7ff6297b1654 <dobro>" no C e "<dobro(int)>" no C++. */
const FUNCTION_NAME = /<([\p{L}_][\p{L}\p{N}_:~]*)(?:\(.*\))?>$/su;
/** char nome[20]: num campo de struct, é um texto. */
const CHAR_ARRAY = /^(?:const\s+)?char\s*\[\d+\]$/;

/** O char vira a letra ou, quando não há uma, o número; o ponteiro de char ('0x4050a0 "texto"') vira o texto. */
export function formatValue(v: DapVariable): string {
  const [, number, letter] = LETTER.exec(v.value) ?? [];
  if (number !== undefined) {
    if (BYTE.test(plainType(v.type ?? ''))) return number;
    return Number(number) === 0 ? "'\\0'" : NO_LETTER.test(letter) ? number : `'${letter}'`;
  }
  const str = /^0x[0-9a-f]+ (".*")$/i.exec(v.value);
  return str ? str[1] : v.value;
}

/**
 * Endereço que pode ser de um struct de verdade: alinhado e dentro da memória
 * de um programa comum. Um ponteiro não inicializado costuma ter 0x1,
 * 0xcccccccc... ou um número ímpar qualquer.
 */
export function plausibleAddress(address: string, alignment = 4): boolean {
  if (!/^0x[0-9a-f]+$/.test(address)) return false;
  const n = BigInt(address);
  return n >= 0x10000n && n < 0x800000000000n && n % BigInt(alignment) === 0n;
}

/** "const struct No *const", "No *&" e "struct No *" são o mesmo tipo: "No *". */
const plainType = (type: string) =>
  type
    .replace(/\b(?:const|volatile|struct|class|union|enum)\b/g, ' ')
    .replace(/\s*&{1,2}\s*$/, '')
    .replace(/\s*\*/g, ' *')
    .replace(/\s+/g, ' ')
    .trim();

/** Os tipos com o mesmo tamanho em toda máquina de estudo. */
const BYTES: Record<string, number> = { char: 1, bool: 1, _Bool: 1, short: 2, 'short int': 2, int: 4, unsigned: 4, float: 4, double: 8, 'long long': 8, 'long long int': 8 };
const bytesOf = (type: string): number | undefined => BYTES[type.replace(/^(?:un)?signed (?=\w)/, '')] ?? (Number(/^u?int(\d+)_t$/.exec(type)?.[1] ?? 0) / 8 || undefined);

/** Aluno em std::vector<Aluno, std::allocator<Aluno> >. */
function firstArgument(type: string): string | undefined {
  const open = type.indexOf('<') + 1;
  let depth = 0;
  for (let i = open; open > 0 && i < type.length; i++) {
    if (depth === 0 && ',>'.includes(type[i])) return type.slice(open, i).trim();
    if ('<('.includes(type[i])) depth++;
    else if ('>)'.includes(type[i])) depth--;
  }
  return undefined;
}

/** std::vector aberto só por expressões: o gdb sem pretty-printers não mostra os itens. */
function isOpaqueVector(v: DapVariable): boolean {
  return VECTOR.test((v.type ?? '').trim()) && !COUNT.test(v.value);
}

/** O código do C++ no GCC, no Clang e no Visual Studio. Uma pasta do aluno chamada "C++" não é um deles. */
const STDLIB = /[\\/]include[\\/](?:[\w.-]+[\\/])?c\+\+[\\/]|[\\/]libstdc\+\+-v3[\\/]|[\\/]VC[\\/]Tools[\\/]MSVC[\\/]/i;

/** Embaixo do main está o que o sistema roda antes dele. */
function frames(all: DapStackFrame[]): DapStackFrame[] {
  const main = all.map((f) => /(?:^|!)main(?![\w:])/.test(f.name)).lastIndexOf(true);
  const calls = all.slice(0, main < 0 ? undefined : main + 1);
  // A função já compilada (qsort) vem sem arquivo ou, no Ubuntu, com "./stdlib/msort.c".
  const own = (f: DapStackFrame) => onDisk(f.source?.path) && !STDLIB.test(f.source?.path ?? '');
  // Sem nenhum caminho completo, não dá para saber qual é a do aluno.
  return calls.some(own) ? calls.map((f) => (own(f) ? f : asLibrary(f))) : calls;
}

export const cAdapter: LanguageAdapter = {
  id: 'c',
  label: 'C/C++',
  debugTypes: ['cppdbg', 'cppvsdbg'],
  frames,
  extensions: ['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh'],

  localScopes(scopes: DapScope[]) {
    const locals = scopes.filter((s) => /^locals?$/i.test(s.name));
    return locals.length > 0 ? locals : scopes.filter((s) => !s.expensive && !/register/i.test(s.name));
  },
  // O gdb não lista as globais: o int v[100] declarado fora das funções vem por evaluate.
  outerNames: cGlobals,
  // O que o compilador cria para o for (x : v), e os nomes de classe que o gdb e o lldb listam sem saber mostrar.
  normalize: (vars) => vars.filter((v) => !/^__for_(?:range|begin|end)\d*$/.test(v.name) && !v.value.startsWith('-var-create:') && (v.type || v.value !== 'unknown error')),

  shape(v): VariableShape {
    // int &a: o valor é o da variável de fora, e se mostra como qualquer outro.
    const type = (v.type ?? '').trim().replace(/\s*&$/, '');
    // Com os pretty-printers, o texto já vem entre aspas; sem eles, indirectText lê.
    if (STRING.test(type)) return v.value.startsWith('"') ? { kind: 'scalar', value: v.value } : { kind: 'skip' };
    if (VECTOR.test(type)) {
      const count = COUNT.exec(v.value);
      if (count?.[1] === '0') return { kind: 'empty-list' };
      return { kind: 'sequence', ...(count ? { length: Number(count[1]) } : {}), collection: 'list' };
    }
    const container = CONTAINER.exec(type);
    if (container) {
      const count = COUNT.exec(v.value);
      // Sem os pretty-printers, o gdb só mostra os campos internos: fica de fora.
      if (!count) return { kind: 'skip' };
      const kind = container[1];
      const role =
        kind === 'stack'
          ? { role: 'stack' as const, topFirst: false }
          : kind === 'queue'
            ? { role: 'queue' as const, topFirst: false }
            : kind === 'priority_queue'
              ? { role: 'heap' as const, topFirst: false }
              : undefined;
      const set = /set$/.test(kind);
      if (count[1] === '0') return { kind: 'empty-list', ...(role && role.role !== 'heap' ? { collection: role.role } : set ? { collection: 'set' as const } : {}) };
      return { kind: 'sequence', length: Number(count[1]), collection: set ? 'set' : 'list', ...(role ? { role } : {}) };
    }
    if (MAP.test(type)) {
      const count = COUNT.exec(v.value);
      return count ? { kind: 'map', length: Number(count[1]) } : { kind: 'skip' };
    }
    const arr = ARRAY.exec(type);
    if (arr && v.variablesReference > 0) return { kind: 'sequence', length: Number(arr[1]), collection: 'array' };
    if (INTEGER.test(type) || BYTE.test(plainType(type))) {
      const n = asInteger(formatValue(v));
      if (n !== undefined) return { kind: 'integer', value: n };
      const big = bigIntegerText(v.value);
      if (big !== undefined) return { kind: 'scalar', value: big };
    }
    if (SCALAR.test(type)) return { kind: 'scalar', value: formatValue(v) };
    if (/\*(?:\s*const)?$|\(.*\*/.test(type) && /^0x0+$/i.test(v.value)) return { kind: 'null' };
    if (FUNCTION_POINTER.test(type)) {
      const name = FUNCTION_NAME.exec(v.value)?.[1];
      return name ? { kind: 'scalar', value: name, callable: true } : { kind: 'skip' };
    }
    if (plainType(type) === 'char *') return { kind: 'scalar', value: formatValue(v) };
    // Ponteiro para struct: o endereço é a identidade, e 0x0 é NULL.
    const to = POINTER.exec(type)?.[1];
    if (to !== undefined && !to.endsWith('*')) {
      const address = v.value.split(' ')[0].toLowerCase();
      const pointed = className(to);
      // Ponteiro que ainda não recebeu valor guarda lixo (0x1, 0xcccc...): seguir leria memória aleatória.
      if (pointed !== undefined && v.variablesReference > 0 && plausibleAddress(address)) return { kind: 'object', type: pointed, id: address };
      if (/^0x[0-9a-f]+$/.test(address)) return { kind: 'scalar', value: address };
    }
    // Struct ou objeto guardado direto na variável ("Aluno a;", "Pilha p;", "Pilha<int> p;"): os campos,
    // como um objeto. Não tem endereço no valor; o que o distingue é o lugar onde mora, como no Go.
    const own = className(type);
    if (own !== undefined && v.variablesReference > 0) {
      const e = v.evaluateName ?? v.name;
      // Na referência (Caixa &r) mora o endereço de outra variável, e não um objeto.
      return { kind: 'object', type: own, id: `=${e}`, inline: true, ...(/&$/.test((v.type ?? '').trim()) ? {} : { address: `&${e}` }) };
    }
    // Constante de enum: o gdb mostra o nome.
    if (type && v.variablesReference === 0 && CONSTANT.test(v.value) && /^(?:enum\s+)?[\p{L}_][\p{L}\p{N}_]*$/u.test(type)) return { kind: 'scalar', value: v.value };
    return { kind: 'skip' };
  },

  indirectSequence(v) {
    if (!isOpaqueVector(v)) return undefined;
    const e = v.evaluateName ?? v.name;
    // vector<bool> (_Bvector_base): um bit por item; início e fim são iteradores de bit (_M_p, _M_offset).
    if (VECTOR_BOOL.test((v.type ?? '').trim())) {
      const word = `sizeof(*${e}._M_impl._M_start._M_p)`;
      return {
        length: `(${e}._M_impl._M_finish._M_p - ${e}._M_impl._M_start._M_p) * 8 * ${word} + ${e}._M_impl._M_finish._M_offset`,
        items: (n) => `*${e}._M_impl._M_start._M_p@${n}`,
        bits: { width: word },
      };
    }
    return { length: `${e}._M_impl._M_finish - ${e}._M_impl._M_start`, items: (n) => `*${e}._M_impl._M_start@${n}` };
  },
  pointsTo(v) {
    const type = plainType(v.type ?? '');
    // int (*)(int) é uma função, e int (*)[3], a linha de uma matriz.
    if (!type.endsWith(' *') || type.includes('(')) return undefined;
    const to = type.slice(0, -2);
    const m = /^(0x[0-9a-f]+)(?:\s+<([\p{L}_][\p{L}\p{N}_]*)(?:\+(\d+))?>)?/iu.exec(v.value);
    if (!m || !plausibleAddress(m[1].toLowerCase(), to === 'void' ? 1 : Math.min(bytesOf(to) ?? 4, 4))) return undefined;
    return { address: BigInt(m[1]), type: to, ...(m[2] ? { symbol: { name: m[2], offset: Number(m[3] ?? 0) } } : {}), ...(to === 'char' ? { text: true as const } : {}) };
  },
  storage(v) {
    const type = plainType(v.type ?? '');
    const m = /^([^[(]*?)\s*((?:\[\d+\])+)$/.exec(type);
    return m ? { type: m[1], sizes: [...m[2].matchAll(/\d+/g)].map(Number) } : { type, sizes: [] };
  },
  itemsAway(v) {
    const type = (v.type ?? '').trim();
    const item = VECTOR.test(type) && !VECTOR_BOOL.test(type) && !type.endsWith('*') ? firstArgument(type) : undefined;
    if (item === undefined) return undefined;
    const e = v.evaluateName ?? v.name;
    // O tipo do próprio campo é um nome comprido, e o CodeLLDB não vê nele um ponteiro.
    const at = (field: string) => `(${item} *)${e}.${field}`;
    return { type: plainType(item), ends: [[at('_M_impl._M_start'), at('_M_impl._M_finish')], [at('__begin_'), at('__end_')]] };
  },
  sizeOf: bytesOf,
  // O FILE, o struct tm: só o nome do tipo, que os campos de dentro são da biblioteca.
  async libraryText(v) {
    const shape = cAdapter.shape(v);
    return shape.kind === 'object' ? `${shape.type} {…}` : undefined;
  },
  // int v[] recebido pela função (vira int *) ou vetor de malloc: lido como um array de n itens. O *v@n é só do gdb;
  // o cast vale também no lldb do macOS e no debugger do Visual Studio.
  pointerSequence(v, length) {
    const type = (v.type ?? '').trim();
    if (!/\*$/.test(type) && !ROW_POINTER.test(type)) return undefined;
    if (plainType(type) === 'char *' || /\*\s*\*$/.test(type)) return undefined;
    const address = v.value.split(' ')[0].toLowerCase();
    if (!plausibleAddress(address)) return undefined;
    const e = v.evaluateName ?? v.name;
    return { length, items: (n) => `*(${type.includes('(*)') ? type.replace('(*)', `(*)[${n}]`) : `${type.replace(/\s*\*$/, '')} (*)[${n}]`})${e}` };
  },
  // char nome[20] num campo: o gdb manda '"ana", '\000' <repeats 16 times>'; vale o texto até o primeiro \0.
  fieldText(v) {
    if (!CHAR_ARRAY.test((v.type ?? '').trim())) return undefined;
    const m = /^"((?:[^"\\]|\\.)*)"/.exec(v.value);
    return m ? `"${TEXT_UNTIL_NUL.exec(m[1])?.[0] ?? ''}"` : undefined;
  },
  // O gdb real (CI, Windows e Linux) e o lldb do macOS mandam o campo só pelo tamanho ("[10]"): o texto sai dos
  // itens, "97 'a'", até o '\000' de um ou o '\0' do outro.
  fieldTextFromItems(v, items) {
    if (!CHAR_ARRAY.test((v.type ?? '').trim())) return undefined;
    let text = '';
    for (const item of items) {
      const m = /^-?\d+ '(.*)'$/.exec(item.value);
      if (!m) return undefined;
      if (m[1] === '\\000' || m[1] === '\\0') break;
      text += m[1];
    }
    return `"${text}"`;
  },
  // std::string sem pretty-printers: "{...}" no valor, e o texto no ponteiro _M_p ('0x5ffb10 "abc"').
  indirectText(v) {
    if (!STRING.test((v.type ?? '').trim()) || v.value.startsWith('"')) return undefined;
    return `${v.evaluateName ?? v.name}._M_dataplus._M_p`;
  },
  // Entrada de std::map: o nome é a chave, entre colchetes.
  mapEntry(child) {
    const m = /^\[(.*)\]$/s.exec(child.name);
    return m ? { key: m[1], value: formatValue(child) } : undefined;
  },
  elementIndex: numericIndex,
  // O ponteiro que o compilador põe em quem tem método virtual, e o que veio de uma classe da biblioteca.
  objectFields: (fields) => fields.filter((f) => !/^(?:_vptr|__vfptr)/.test(f.name) && !(BASE.test(f.name) && className(f.type ?? '') === undefined)),
  // Quem tem método virtual começa pelo endereço da tabela da classe dele, e o debugger escreve o nome dela.
  realClass: { ask: (e) => `*(void **)${e}`, read: (answer) => /\bvtable for (.+?)\s*\+\s*\d+/.exec(answer)?.[1] },
  baseClass: (f) => (BASE.test(f.name) ? className(f.type ?? '') : undefined),
  // Comparação em C dá 0 ou 1; número, caractere e ponteiro diferentes de zero valem como verdadeiro.
  truth(result) {
    const value = /^(?:\(.*\)\s*)?(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|0x[0-9a-f]+)(?=$|\s)/i.exec(result)?.[1];
    return value === undefined ? undefined : Number(value) !== 0;
  },
  constants: cConstants,
  formatElement: formatValue,
  isNull: (v) => /^0x0+$/i.test(v.value),
};
