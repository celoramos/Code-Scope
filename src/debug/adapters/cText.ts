/*
 * O texto do C como o gdb e o lldb escrevem: "ab\n", 'x' <repeats 16 times>, "..." onde eles cortam, e em número o
 * byte que não souberam mostrar (\360, \xf0, \U00000001).
 *
 * A memória que o malloc dá ainda guarda o que havia nela. O debugger mostra tudo até o primeiro zero, e o texto que o
 * aluno está montando aparece emendado no lixo: "oi\xad\xba\xab\xab". Aqui ele termina onde o lixo começa: "oi…".
 */

const PIECE = String.raw`"(?:[^"\\]|\\.)*"|'(?:\\[0-7]{3}|\\.|[^'\\])' <repeats \d+ times>`;
const PIECES = new RegExp(PIECE, 'gsu');
const TEXT = new RegExp(String.raw`^(?:${PIECE})(?:, (?:${PIECE}))*(?:\.\.\.)?$`, 'su');
/** Uma letra, ou o byte escrito em número. */
const UNIT = /\\(?:[0-7]{3}|x[0-9a-f]{2}|U[0-9a-f]{8}|[\s\S])|[\s\S]/giu;

/** F0 AD BA AB: o enchimento do Windows (0xBAADF00D) com o do fim do bloco (0xAB) é, por acaso, uma letra chinesa. */
const FILLER = '\u{2DEAB}';

/** O número do byte que o debugger não soube mostrar. */
function byteOf(unit = ''): number | undefined {
  const m = /^\\(?:([0-7]{3})|[xU]([0-9a-f]+))$/i.exec(unit);
  return m ? parseInt(m[1] ?? m[2], m[1] ? 8 : 16) : undefined;
}

/** Um byte acima de 127 que não formou letra nenhuma com os vizinhos. */
const stray = (unit = ''): boolean => unit === '\uFFFD' || unit === FILLER || (byteOf(unit) ?? 0) >= 0x80;

/** Nem no alfabeto de um byte só do Windows antigo este número é uma letra. */
function noLetter(unit: string | undefined): boolean {
  const n = byteOf(unit);
  return n !== undefined && (n < 0x07 || (n > 0x0d && n < 0x20 && n !== 0x1b) || (n >= 0x7f && n < 0xc0));
}

/** O gdb sem idioma escreve "Ol\303\241": os bytes que juntos formam uma letra viram a letra. */
function joined(units: string[]): string[] {
  const letters: string[] = [];
  for (let i = 0; i < units.length; i++) {
    const first = byteOf(units[i]) ?? 0;
    const more = first >= 0xf0 ? 3 : first >= 0xe0 ? 2 : first >= 0xc2 ? 1 : 0;
    const bytes = units.slice(i, i + 1 + more).map((u) => byteOf(u) ?? 0);
    if (more > 0 && bytes.length === more + 1 && bytes.slice(1).every((b) => b >= 0x80 && b < 0xc0)) {
      letters.push(new TextDecoder().decode(Uint8Array.from(bytes)));
      i += more;
    } else letters.push(units[i]);
  }
  return letters;
}

/** Quantas letras vêm antes do lixo. Sem prova de que há lixo, o texto inteiro: "\003\004" são os naipes do baralho. */
function written(units: string[]): number {
  const high = (u = '') => stray(u) || /^[\u0080-\u00FF]$/.test(u);
  const proof = units.findIndex((u, i) => {
    const [next, third, fourth] = units.slice(i + 1, i + 4);
    if (u === FILLER || (u === '\\r' && (next === '\\r' || stray(next)))) return true;
    // Um enchimento se repete: AB AB AB AB, EE FE EE FE e, no Visual Studio, ÍÍÍÍ.
    return (stray(u) && stray(next) && (noLetter(u) || noLetter(next))) || (high(u) && high(next) && u === third && next === fourth);
  });
  if (proof < 0) return units.length;
  let end = units.findIndex((u, i) => i === proof || noLetter(u));
  while (end > 0 && stray(units[end - 1])) end--;
  return end;
}

/** O texto entre aspas, com "…" onde ele deixa de ser um. */
function shown(raw: string[], cut: boolean): string {
  const units = joined(raw);
  const end = written(units);
  return `"${units.slice(0, end).join('')}${cut || end < units.length ? '…' : ''}"`;
}

/** Num array de char, o texto acaba no primeiro zero: "\000" no gdb, "\0" no lldb. */
function untilNul(units: string[]): string[] {
  const nul = units.findIndex((u) => u === '\\0' || u === '\\000');
  return nul < 0 ? units : units.slice(0, nul);
}

/** O que está escrito no valor de um char * ou, com array, no de um char [20]. undefined: não é um texto. */
export function textIn(value: string, array = false): string | undefined {
  if (!TEXT.test(value)) return undefined;
  const units = (value.match(PIECES) ?? []).flatMap((piece) => {
    const times = /' <repeats (\d+) times>$/.exec(piece);
    if (!times) return piece.slice(1, -1).match(UNIT) ?? [];
    const letter = piece.slice(1, times.index);
    return new Array<string>(Number(times[1])).fill(letter === '"' ? '\\"' : letter === "\\'" ? "'" : letter);
  });
  return shown(array ? untilNul(units) : units, value.endsWith('...'));
}

/** O mesmo, com o array lido item por item: "74 'J'", "-61 '\303'". O número é o que vale. */
export function textFrom(items: readonly string[]): string | undefined {
  const units: string[] = [];
  for (const item of items) {
    const m = /^(-?\d+) '(.*)'$/su.exec(item);
    if (!m) return undefined;
    const n = (Number(m[1]) + 256) % 256;
    if (n === 0) break;
    units.push(n >= 0x80 ? `\\x${n.toString(16)}` : n === 0x22 ? '\\"' : n === 0x27 ? "'" : m[2]);
  }
  return shown(units, false);
}
