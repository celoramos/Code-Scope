import { callChanges, stackSize } from './calls';
import { splitTop } from './condition';
import { mayGoBack } from './detour';
import { MESSAGES, type Language, type Messages } from './messages';
import { IDENT } from './names';
import { shortOutput } from './output';
import { isCut, partialNote } from './partial';
import type { CallFrame, Snapshot } from './snapshot';
import { PATH as PLACE, valueAt } from './valueAt';

/*
 * O que a linha que rodou fez, para o passo em que nenhuma variável do painel mudou. "Nada mudou" é
 * verdade em def, import, pass e print, mas não ensina. É leitura de texto: na dúvida devolve undefined,
 * e o painel diz só que nada mudou.
 */

const PATH = `${IDENT}(?:(?:\\.|->|::)#?${IDENT})*`;
const WHOLE_PATH = new RegExp(`^${PLACE}$`, 'u');
/** O lugar no fim de "Aluno turma[30]", "int *p" e "turma[i].nota": inteiro, e não só o último nome dele. */
const TARGET = new RegExp(`(?:(?<![\\p{L}\\p{N}_$.:>])(?:${IDENT}::)*${PLACE}|\\*+\\s*${IDENT}(?:\\[[^\\]]+\\])*)$`, 'u');
const SCRIPT = /\.[cm]?[jt]sx?$/i;
const PRINT = /^(?:e?print(?:ln)?!|print_r|var_dump|io\.write|\$?stdout\.(?:write(?:ln)?|puts|print)|print|console\.(?:log|info|warn|error|debug|table|dir)|System\.out\.print(?:ln|f)?|(?:std::)?(?:print|println|printf|puts|putchar)|fmt\.Print(?:ln|f)?|(?:System\.)?Console\.Write(?:Line)?|sys\.stdout\.write|process\.stdout\.write)\s*[([]|^(?:std::)?cout\s*<<|^echo\b/;
/** No Ruby os parênteses são opcionais: puts total. */
const RUBY_PRINT = /^(?:puts|pp?|print)(?![\p{L}\p{N}_?!.])(?!\s*(?:[-+*/%|&]{0,2}=(?!=)))/u;
const FUNCTION = {
  python: /^lambda\b/,
  other: new RegExp(`^(?:async\\s+)?(?:function\\b|(?:func|fn)\\s*\\(|->|(?:lambda|proc)\\b|(?:move\\s+)?\\|[^|]*\\||(?:\\([^()]*\\)|${IDENT})\\s*(?:=>|->)|\\[[^\\]]*\\]\\s*[({])`, 'u'),
};
/** Do mais longo para o mais curto: "==" não é um "=". */
const OPERATORS = ['>>>=', '===', '!==', '**=', '//=', '<<=', '>>=', '&&=', '||=', '??=', '==', '!=', '<=', '>=', '=>', '->', ':=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '='];
/** Comparações, setas e os que só guardam em certos casos: x ||= 6 com x já valendo não faz nada. */
const NOT_STORING = new Set(['===', '!==', '==', '!=', '<=', '>=', '=>', '->', '||=', '&&=', '??=']);
const KEYWORD = /^(?:if|for|while|elseif|elsif|unless|until|loop|repeat|switch|return|yield|await|throw|raise|new|else|elif|with|assert|del|do|catch|except|case|match|not|lambda|foreach|using|lock|synchronized|defer|go|select)$/;

/** Uma expressão maior que isto não cabe na frase. */
const MAX_ITEMS_TEXT = 40;

interface Assignment {
  target: string;
  value: string;
}

/** older é a parada antes de prev: a linha pode ter terminado uma chamada que o aluno acompanhou por dentro. */
export function ranNote(prev: Snapshot, next: Snapshot, older: Snapshot | undefined, language: Language): string | undefined {
  const m = MESSAGES[language];
  if (prev.makes) return m.ranFunction(prev.makes);
  const python = /\.pyw?$/i.test(next.file);
  const code = commandOf(prev, next.file);
  if (mayGoBack(prev, next)) return undefined;
  const ruby = /\.rb$/i.test(next.file);
  const here = prev.here;
  if (here && next.line === prev.line && next.here?.from === here.from && !/^while\b/.test(here.code)) {
    const [, word, items] = /^(?:for|foreach)\b.*?\b(of|in)\s+(.+)\)$/.exec(here.code) ?? [];
    // No JavaScript, for (k in obj) passa pelas chaves; no C#, foreach (x in v) passa pelos itens.
    return items ? m.ranForEach(items.length > MAX_ITEMS_TEXT ? undefined : items, word === 'in' && SCRIPT.test(next.file)) : m.ranPart(prev.line);
  }
  const back = older && returnedHere(older, prev) ? m.ranRest(prev.line) : undefined;
  const part = partialNote(code ?? prev.code, next, language);
  if (!code) return part ?? back;
  // O Python volta para a mesma linha a cada item da lista e a cada volta do laço de uma linha.
  if (python && next.line === prev.line) {
    if (/^(?:async\s+)?(?:for|while)\b/.test(code)) return m.flowLoopEnd(prev.line);
    if (/[[({].*\bfor\b.*\bin\b/.test(code)) return m.ranBuilding;
  }
  const assigned = assignmentOf(code, next.file, python);
  return (
    definition(code, assigned, next.file, m, prev.calls?.at(-1)?.name) ??
    keyword(code, prev, m) ??
    (python || !SCRIPT.test(next.file) ? undefined : scriptOnly(code, m)) ??
    (assigned && (swapped(assigned, next, m) ?? sameValue(assigned, next, m))) ??
    (PRINT.test(code) || (ruby && RUBY_PRINT.test(code)) ? printed(next, m) : undefined) ??
    part ??
    back ??
    (/\.dart$/i.test(next.file) && isOwnHeader(code, prev.calls?.at(-1)) ? undefined : called(code, m))
  );
}

/** No Dart, o construtor sem corpo é escrito como uma chamada dele: Conta(this.dono); */
const isOwnHeader = (code: string, running: CallFrame | undefined): boolean => running !== undefined && code.startsWith(`${running.name.startsWith('new ') ? running.name.slice(4) : `${running.owner}.${running.name}`}(`);

/** Em prev, a função acabou de voltar para o meio da linha que a chamou? Parado na linha de baixo, quem roda agora é ela. */
function returnedHere(older: Snapshot, prev: Snapshot): boolean {
  if (prev.jumped || prev.skipped) return false;
  const changes = callChanges(older, prev);
  const caller = older.calls?.[stackSize(prev) - 1 - (older.callsBelow?.total ?? 0)];
  return changes.length > 0 && changes.every((c) => c.kind === 'return') && caller?.line === prev.line;
}

/** O texto escrito cabe na frase quando é uma linha curta; o resto fica na tela do programa, no painel. */
function printed(next: Snapshot, m: Messages): string {
  const text = shortOutput(next.printed);
  return text ? m.printed(text) : m.ranPrint;
}

/** O comando que rodou. undefined quando a linha tem mais de um e não se sabe qual. */
function commandOf(prev: Snapshot, file: string): string | undefined {
  const python = /\.pyw?$/i.test(file);
  if (prev.here) return prev.here.code;
  let text = prev.code ?? '';
  if (python) text = splitTop(text, ['#']).parts[0].replace(/^(?:try|else|finally|except\b[^:]*)\s*:\s*(?=\S)/, '');
  else text = splitTop(text, /\.lua$/i.test(file) ? ['--'] : /\.rb$/i.test(file) ? ['#'] : ['//', '/*']).parts[0];
  // return 1 if n <= 1: sem saber o que o teste deu, não dá para dizer que o return rodou.
  if (/\.rb$/i.test(file) && splitTop(text, [' if ', ' unless ', ' while ', ' until ']).ops.length > 0) return undefined;
  const commands = splitTop(text, [';']).parts.map((p) => p.trim()).filter(Boolean);
  return commands.length > 1 ? undefined : commands[0];
}

function assignmentOf(code: string, file: string, python: boolean): Assignment | undefined {
  // Em C e em PHP, a seta chega a um campo: p->x = 5. Nas outras, ela faz uma função.
  const { parts, ops } = splitTop(code, /\.(?:c|h|cc|cpp|cxx|hh|hpp|php)$/i.test(file) ? OPERATORS.filter((op) => op !== '->') : OPERATORS);
  if (ops.length === 0 || NOT_STORING.has(ops[0])) return undefined;
  const value = code.slice(parts[0].length + ops[0].length).trim();
  const left = parts[0].trim();
  // "v: int = 0" e "const f: Tipo = ...": o tipo vem depois do nome.
  if (python) return { target: splitTop(left, [':']).parts[0].trim(), value };
  if (SCRIPT.test(file)) return { target: splitTop(left.replace(/^(?:export\s+)?(?:const|let|var)\s+/, ''), [':']).parts[0].trim(), value };
  if (/[?()]|&&|\|\|/.test(left)) return undefined;
  const target = TARGET.exec(left)?.[0];
  // Em "int *p = &x", o asterisco é do tipo: quem recebe é o p.
  const typed = target?.startsWith('*') && left.length > target.length;
  return target ? { target: target.replace(typed ? /^[*\s]+/ : /(?<=\*)\s+/, ''), value } : undefined;
}

/** Função, classe, decorador ou módulo que passou a existir. */
function definition(code: string, assigned: Assignment | undefined, file: string, m: Messages, inBody?: string): string | undefined {
  const python = /\.pyw?$/i.test(file);
  const ruby = /\.rb$/i.test(file);
  if (python) {
    const def = new RegExp(`^(?:async\\s+)?def\\s+(${IDENT})`, 'u').exec(code)?.[1];
    if (def) return m.ranFunction(def);
    const decorator = new RegExp(`^@(${PATH})`, 'u').exec(code)?.[1];
    if (decorator) return m.ranDecorator(decorator);
    const imported = importedBy(code, m);
    if (imported) return imported;
  }
  if (ruby) {
    const def = new RegExp(`^def\\s+((?:self\\.)?${IDENT}[?!]?)`, 'u').exec(code)?.[1];
    if (def) return m.ranFunction(def);
    const library = /^require(?:_relative)?\s*\(?\s*(['"])(.+?)\1/.exec(code)?.[2];
    if (library) return m.ranImport([library]);
  }
  if (/\.lua$/i.test(file)) {
    const def = new RegExp(`^(?:local\\s+)?function\\s+(${IDENT}(?:[.:]${IDENT})*)`, 'u').exec(code)?.[1];
    if (def) return m.ranFunction(def);
  }
  const className = new RegExp(`^(?:export\\s+)?(?:default\\s+)?class\\s+(${IDENT})`, 'u').exec(code)?.[1];
  if (className && python && inBody === className) return m.ranClassBody(className);
  if (className && python && /\(.*\b(?:\w*Enum|\w*Flag|ABC|ABCMeta|Protocol)\b/.test(code)) return m.ranClass(className);
  if (className) return m.ranClass(className, python ? `${className}(...)` : ruby ? `${className}.new(...)` : `new ${className}(...)`);
  if (!assigned) return undefined;
  const required = /^(?:await\s+)?(?:require|import)\s*\(\s*(['"`])(.+?)\1\s*\)/.exec(assigned.value)?.[2];
  if (required && !python) return m.ranImport([required]);
  return new RegExp(`^${PATH}$`, 'u').test(assigned.target) && FUNCTION[python ? 'python' : 'other'].test(assigned.value) ? m.ranFunction(assigned.target) : undefined;
}

function importedBy(code: string, m: Messages): string | undefined {
  const named = (list: string) =>
    list
      .replace(/[()\\]/g, ' ')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
  const from = /^from\s+(\S+)\s+import\s+(.*)$/.exec(code);
  if (from) {
    const names = named(from[2]).map((p) => p.split(/\s+as\s+/).pop() ?? p);
    return names.length === 0 || names[0] === '*' ? m.ranImport([from[1]]) : m.ranImportNames(names, from[1]);
  }
  const modules = /^import\s+(.+)$/.exec(code)?.[1];
  return modules && m.ranImport(named(modules).map((p) => p.split(/\s+as\s+/)[0]));
}

function keyword(code: string, prev: Snapshot, m: Messages): string | undefined {
  const { file } = prev;
  const python = /\.pyw?$/i.test(file);
  if (/^return\b/.test(code)) {
    const top = stackSize(prev) === 1 ? prev.calls?.[0] : undefined;
    return top?.resumed && !top.program ? m.asyncEnding(top.kind ? undefined : top.name) : m.ranReturn(!top);
  }
  // No Ruby, yield chama o bloco de quem chamou: não é um gerador.
  if (/^yield\b/.test(code)) return /\.rb$/i.test(file) ? undefined : m.ranYield;
  if (!python) return undefined;
  if (code === 'pass' || code === '...') return m.ranPass(code);
  if (/^try\s*:$/.test(code)) return m.ranTry;
  const note = new RegExp(`^(${PATH})\\s*:\\s*([^=]+)$`, 'u').exec(code);
  return note && !KEYWORD.test(note[1]) && !/^(?:try|finally)$/.test(note[1]) ? m.ranAnnotation(note[1], note[2].trim()) : undefined;
}

function scriptOnly(code: string, m: Messages): string | undefined {
  return /^(['"])use strict\1$/.test(code) ? m.ranStrict : undefined;
}

/** O lugar em que a linha guardou, com os índices já trocados pelos valores, e o que há nele. */
function placeOf(target: string, s: Snapshot): { label: string; value: string } | undefined {
  const text = target.trim();
  // *p é o nome com que o painel mostra o que está no lugar para onde o ponteiro aponta.
  const pointed = text.startsWith('*') ? (s.pointers.find((p) => p.name === text) ?? s.scalars?.find((v) => v.name === text)) : undefined;
  if (pointed) return { label: text, value: String(pointed.value) };
  const at = WHOLE_PATH.test(text) ? valueAt(text, s) : undefined;
  return at?.rest === '' && !isCut(at.value) ? at : undefined;
}

/** Valor escrito por inteiro: texto, número, true, null ou a constante de um enum. De Scanner {…} só se vê a classe. */
const WHOLE_VALUE = new RegExp(`^(?:['"\`].*|-?[\\d.].*|true|false|True|False|None|null|undefined|nil|NULL|nullptr|${IDENT}(?:\\.|::)${IDENT})$`, 'su');

/** Nestas linguagens, a.nota = x pode rodar uma função do aluno (o set da propriedade), que decide o que guardar. */
const SETTERS = /\.(?:cs|pyw?|rb|dart|php|[cm]?[jt]sx?)$/i;

function sameValue({ target, value }: Assignment, s: Snapshot, m: Messages): string | undefined {
  const place = placeOf(target, s);
  if (place) {
    const whole = WHOLE_VALUE.test(place.value);
    if (/\.|->/.test(place.label) && (!whole || (SETTERS.test(s.file) && (placeOf(value, s)?.value ?? value) !== place.value))) return undefined;
    return whole ? m.ranSame(place.label, place.value) : m.ranReceived(place.label, place.value);
  }
  return s.arrays.some((a) => a.name === target) || s.maps?.some((d) => d.name === target) ? m.ranSameItems(target) : undefined;
}

/** v[i], v[j] = v[j], v[i], com ou sem os colchetes do JavaScript. */
function swapped({ target, value }: Assignment, s: Snapshot, m: Messages): string | undefined {
  const sides = [target, value].map((side) => splitTop(side.replace(/^\[(.*)\]$/, '$1'), [',']).parts.map((p) => p.trim()));
  if (sides[0].length !== 2 || sides[1].length !== 2 || sides[0][0] !== sides[1][1] || sides[0][1] !== sides[1][0]) return undefined;
  const [a, b] = sides[0].map((p) => placeOf(p, s));
  if (!a || !b || a.value !== b.value) return undefined;
  return a.label === b.label ? m.ranSwapSelf(a.label) : m.ranSwapEqual(a.label, b.label, a.value);
}

/** Uma chamada sozinha na linha: random.seed(1). */
function called(code: string, m: Messages): string | undefined {
  const name = new RegExp(`^(?:await\\s+)?(${PATH})\\s*\\(`, 'u').exec(code);
  if (!name || KEYWORD.test(name[1])) return undefined;
  const closes = splitTop(code.slice(name[0].length - 1), ['.', '=', '+', '-', '*', '/', ',', '?', '{', '&', '|', '<', '>', ' ']);
  if (closes.ops.length > 0 || !code.endsWith(')')) return undefined;
  return code.startsWith('await') ? m.ranAwait(name[1]) : m.ranCall(name[1]);
}
