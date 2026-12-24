import type { Language } from './messages';
import { fileName, isNear, JAVA_KNOWN, JAVA_UTIL, samePath, spaced, WORDS, type BrokenView, type SyntaxProblem, type Words } from './syntaxErrors';

/*
 * O que o javac diz de um programa que não compila, em palavras simples. O VS Code usa as mensagens do
 * servidor de Java (syntaxErrors.ts); o plugin JetBrains compila com o javac, que fala de outro jeito.
 */

const KEYWORDS = new Set(
  ('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if ' +
    'implements import instanceof int interface long native new package private protected public return short static strictfp super switch ' +
    'synchronized this throw throws transient try void volatile while true false null').split(' '),
);
/** A classe que guarda cada tipo simples, para usar entre < >. */
const WRAPPERS: Record<string, string> = { int: 'Integer', char: 'Character', double: 'Double', boolean: 'Boolean', long: 'Long', float: 'Float', byte: 'Byte', short: 'Short' };

/** O que o javac escreve abaixo do erro, alinhado: "symbol:   variable idad", "required: int,int". */
const DETAIL = /^\s+(symbol|location|required|found|reason|first type|second type):\s+(.+)$/;

/** O erro que vale mostrar: o primeiro do arquivo da pessoa ou, sem nenhum nele, o primeiro da lista. */
export function javacProblem(output: string, program: string): SyntaxProblem | undefined {
  const problems: SyntaxProblem[] = [];
  let details: SyntaxProblem | undefined;
  for (const line of output.split(/\r?\n/)) {
    const place = /^(.+?\.java):(\d+): (error|warning): (.+)$/.exec(line);
    if (place) {
      details = place[3] === 'error' ? { file: place[1], line: Number(place[2]), type: 'javac', message: place[4].trim(), language: 'java' } : undefined;
      if (details) problems.push(details);
      continue;
    }
    const detail = DETAIL.exec(line);
    if (detail && details) details.message += `; ${detail[1]}: ${detail[2].trim()}`;
  }
  return problems.find((p) => samePath(p.file, program)) ?? problems[0];
}

interface JavacWords {
  outside: string;
  singleQuotes: string;
  lengthCall(type: string): string;
  arrayLength: string;
  givenTypes(name: string, required: string, found: string): string;
  nothing: string;
  missingReturn: string;
  voidReturn: string;
  voidValue: string;
  yesOrNo: string;
  operands(op: string, a: string, b: string): string;
  elseAlone: string;
  finalValue(name: string): string;
  unreachable: string;
  needsStatic(name: string): string;
  outsideLoop(word: string): string;
  classFile(name: string): string;
  notStatement: string;
  unreported(name: string): string;
  tooLarge: string;
  forParts: string;
  returnType: string;
  wrapper(type: string, meant: string): string;
  noPackage(name: string): string;
  noMembers(type: string): string;
}

/** O programa que nem chegou ao javac, ou que a IDE não conseguiu abrir. */
interface NoStart {
  title: string;
  why: string;
  fix: string;
}
type NoStartReason = 'no-main' | 'no-jdk' | 'failed';

const NO_START: Record<Language, Record<NoStartReason, NoStart>> = {
  pt: {
    'no-main': {
      title: 'Este arquivo não tem um main.',
      why: 'Um programa em Java começa pelo main: public static void main(String[] args).',
      fix: 'Escreva o main dentro da classe e rode de novo.',
    },
    'no-jdk': {
      title: 'Falta um JDK para rodar Java.',
      why: 'O JDK é o que compila e roda o programa, e a IDE não achou nenhum.',
      fix: 'Abra File > Project Structure > SDK, escolha Download JDK e rode de novo.',
    },
    failed: { title: 'O programa não abriu.', why: 'A IDE não conseguiu começar o programa. A mensagem dela está abaixo.', fix: 'Rode de novo. Se continuar, tente o botão Debug da IDE.' },
  },
  en: {
    'no-main': {
      title: 'This file has no main.',
      why: 'A Java program starts at main: public static void main(String[] args).',
      fix: 'Write main inside the class and run it again.',
    },
    'no-jdk': {
      title: 'A JDK is missing to run Java.',
      why: 'The JDK is what compiles and runs the program, and the IDE did not find one.',
      fix: 'Open File > Project Structure > SDK, choose Download JDK and run it again.',
    },
    failed: { title: 'The program did not open.', why: 'The IDE could not start the program. Its message is below.', fix: 'Run it again. If it keeps happening, try the Debug button of the IDE.' },
  },
};

export function explainNoStart(reason: NoStartReason, program: string, language: Language, raw = ''): BrokenView {
  const { title, why, fix } = NO_START[language][reason];
  return { file: program, line: 1, title, sentences: [why], fix, raw };
}

const JAVAC: Record<Language, JavacWords> = {
  pt: {
    outside: 'Esta linha está fora de uma função. Veja se há um } sobrando antes dela, ou coloque a linha dentro do main.',
    singleQuotes: 'Em Java, texto usa aspas duplas: "oi". As aspas simples guardam uma letra só: \'a\'.',
    lengthCall: (type) => `Em ${type}, length é uma função e leva parênteses: length().`,
    arrayLength: 'Num array, o tamanho é length, sem parênteses: v.length.',
    givenTypes: (name, required, found) => `${name} precisa receber ${required}, e aqui recebeu ${found}. Confira os valores entre parênteses.`,
    nothing: 'nada',
    missingReturn: 'Esta função promete devolver um valor, mas falta o return em algum caminho dela.',
    voidReturn: 'Esta função é void: ela não devolve nada. Troque void pelo tipo do valor, ou tire o valor do return.',
    voidValue: 'Esta função é void: ela não devolve nada para guardar. Chame-a sozinha na linha, ou troque void pelo tipo do valor.',
    yesOrNo: 'Entre os parênteses vai uma pergunta de sim ou não, como x > 0.',
    operands: (op, a, b) => `O sinal ${op} não funciona entre ${a} e ${b}. Confira o tipo de cada valor.`,
    elseAlone: 'Este else não tem um if logo antes dele. Confira as chaves { } do if.',
    finalValue: (name) => `${name} é final: depois de receber um valor, ele não muda mais. Tire o final, ou guarde o valor novo em outra variável.`,
    unreachable: 'O programa nunca chega nesta linha: a de cima sempre termina a função ou nunca acaba.',
    needsStatic: (name) => `O main é static, e só chama direto o que também é static. Coloque static na linha que cria ${name}.`,
    outsideLoop: (word) => `O ${word} só funciona dentro de um laço (for ou while). Confira as chaves { } do laço.`,
    classFile: (name) => `A classe se chama ${name}, então o arquivo precisa se chamar ${name}.java. Troque um dos dois nomes.`,
    notStatement: 'Esta linha sozinha não faz nada. Guarde o resultado numa variável, como em x = x + 1;',
    unreported: (name) => `Esta linha pode dar o erro ${name}, e o Java pede para avisar. Escreva throws ${name} depois dos parênteses da função: main(String[] args) throws ${name}.`,
    tooLarge: 'O número é grande demais para um int, que vai até 2147483647. Use long e termine o número com L: 3000000000L.',
    forParts: 'As três partes do for são separadas por ponto e vírgula: for (int i = 0; i < 3; i++).',
    returnType: 'Falta dizer o que a função devolve. Escreva o tipo antes do nome, ou void se ela não devolve nada.',
    wrapper: (type, meant) => `Entre < > vai o nome de uma classe: use ${meant} no lugar de ${type}.`,
    noPackage: (name) => `O pacote ${name} não existe. Confira o nome escrito no import.`,
    noMembers: (type) => `${type} é um valor simples: não tem funções para chamar com o ponto.`,
  },
  en: {
    outside: 'This line is outside any function. Check for an extra } before it, or move the line inside main.',
    singleQuotes: 'In Java, text uses double quotes: "hi". Single quotes hold just one letter: \'a\'.',
    lengthCall: (type) => `In ${type}, length is a function and needs parentheses: length().`,
    arrayLength: 'In an array, the size is length, without parentheses: v.length.',
    givenTypes: (name, required, found) => `${name} needs ${required}, and here it got ${found}. Check the values in parentheses.`,
    nothing: 'nothing',
    missingReturn: 'This function promises to return a value, but a return is missing on some path.',
    voidReturn: 'This function is void: it returns nothing. Change void to the type of the value, or remove the value from the return.',
    voidValue: 'This function is void: it returns nothing to store. Call it on a line of its own, or change void to the type of the value.',
    yesOrNo: 'Between the parentheses goes a yes or no question, like x > 0.',
    operands: (op, a, b) => `The ${op} sign does not work between ${a} and ${b}. Check the type of each value.`,
    elseAlone: 'This else has no if right before it. Check the { } braces of the if.',
    finalValue: (name) => `${name} is final: once it has a value, it does not change. Remove final, or store the new value in another variable.`,
    unreachable: 'The program never reaches this line: the one above always ends the function or never finishes.',
    needsStatic: (name) => `main is static, and it can only call directly what is static too. Add static to the line that creates ${name}.`,
    outsideLoop: (word) => `${word} only works inside a loop (for or while). Check the { } braces of the loop.`,
    classFile: (name) => `The class is called ${name}, so the file has to be called ${name}.java. Change one of the two names.`,
    notStatement: 'This line does nothing on its own. Store the result in a variable, as in x = x + 1;',
    unreported: (name) => `This line can fail with ${name}, and Java asks you to say so. Write throws ${name} after the parentheses of the function: main(String[] args) throws ${name}.`,
    tooLarge: 'The number is too big for an int, which goes up to 2147483647. Use long and end the number with L: 3000000000L.',
    forParts: 'The three parts of the for are separated by semicolons: for (int i = 0; i < 3; i++).',
    returnType: 'What the function returns is missing. Write the type before the name, or void if it returns nothing.',
    wrapper: (type, meant) => `Between < > goes the name of a class: use ${meant} instead of ${type}.`,
    noPackage: (name) => `The ${name} package does not exist. Check the name written in the import.`,
    noMembers: (type) => `${type} is a plain value: it has no functions to call with a dot.`,
  },
};

/** "symbol: method size(); location: variable v of type int[]" */
function symbolHint(message: string, w: Words, j: JavacWords): string | undefined {
  const m = /; symbol: (variable|method|class) ([^\s(;]+)(?:.*?; location: variable \S+ of type (.+?)(?:;|$))?/.exec(message);
  if (!m) return undefined;
  const [, kind, name, owner] = m;
  if (kind === 'class') return JAVA_UTIL.includes(name) ? w.missingImport(name, 'java.util') : w.unknownType(name, JAVA_KNOWN.find((k) => isNear(name, k)));
  if (!owner) return kind === 'method' ? w.unknownMethod(name, /; location: \w+ (\S+?)(?:;|$)/.exec(message)?.[1] ?? '') : w.unknownName(name);
  if (/\[\]$/.test(owner) && /^(?:length|size)$/.test(name)) return j.arrayLength;
  return kind === 'variable' && name === 'length' ? j.lengthCall(owner) : w.unknownMethod(name, owner);
}

function typeHint(message: string, code: string, w: Words, j: JavacWords): string | undefined {
  if (/^incompatible types: unexpected return value/.test(message)) return j.voidReturn;
  const m = /^incompatible types: (?:possible lossy conversion from (.+?) to (.+?)|(.+?) cannot be converted to (.+?))(?:;|$)/.exec(message);
  if (!m) return undefined;
  const [from, to] = [m[1] ?? m[3], m[2] ?? m[4]];
  if (from === 'void') return j.voidValue;
  if (to === 'boolean' && /^(?:\}?\s*else\s+)?(?:if|while)\b/.test(code)) return /[^=!<>]=(?!=)/.test(code) ? w.compare : j.yesOrNo;
  return w.wrongType(from, to);
}

/** "';' expected", "not a statement": o javac só sabe onde parou de entender, e o motivo está na linha. */
function lineHint(message: string, code: string, w: Words, j: JavacWords): string | undefined {
  if (!/^(?:';' expected|not a statement|<identifier> expected)/.test(message)) return undefined;
  if (/^(?:final\s+)?\w+(?:<.*>)?(?:\[\])*\s+\d+\p{L}/u.test(code)) return w.numberName;
  const reserved = /^(?:final\s+)?[\w<>[\]]+\s+(\w+)\s*(?:=|;)/.exec(code)?.[1];
  if (reserved && KEYWORDS.has(reserved)) return w.reserved(reserved);
  if (/\belse\s*\(/.test(code)) return w.elseIf;
  const name = spaced(code, '(?:final\\s+)?[\\p{L}_][\\w<>\\[\\]]*\\s+', (a, b) => a + b[0].toUpperCase() + b.slice(1), [...KEYWORDS], w);
  if (name) return name;
  if (/^';' expected/.test(message)) return /^for\s*\(/.test(code) ? j.forParts : w.semicolon;
  return /^not a statement/.test(message) ? j.notStatement : j.outside;
}

function javacHint(message: string, code: string, w: Words, j: JavacWords): string | undefined {
  if (/^cannot find symbol/.test(message)) return symbolHint(message, w, j);
  if (/^incompatible types/.test(message)) return typeHint(message, code, w, j);
  if (/^'\)'(?: or ',')? expected/.test(message)) return w.unclosed('(', ')');
  if (/^'\]' expected/.test(message)) return w.unclosed('[', ']');
  if (/^reached end of file/.test(message)) return w.endMissing('}');
  if (/^class, interface/.test(message)) return code.startsWith('}') ? w.extra('}') : j.outside;
  if (/^unclosed (?:string literal|text block)/.test(message)) return w.text;
  if (/^(?:unclosed|empty) character literal/.test(message)) return j.singleQuotes;
  if (/^missing return statement/.test(message)) return j.missingReturn;
  if (/^unreachable statement/.test(message)) return j.unreachable;
  if (/^integer number too large/.test(message)) return j.tooLarge;
  if (/^invalid method declaration/.test(message)) return j.returnType;
  if (/'else' without 'if'/.test(message)) return j.elseAlone;
  const empty = /^variable (\S+) might not have been initialized/.exec(message)?.[1];
  if (empty) return w.noValue(empty);
  const twice = /^variable (\S+) is already defined/.exec(message)?.[1];
  if (twice) return w.redeclared(twice, 'java');
  const final = /^cannot assign a value to (?:static )?final variable (\S+?)(?:;|$)/.exec(message)?.[1];
  if (final) return j.finalValue(final);
  const given = /^(?:method|constructor) (\S+) in .+? cannot be applied to given types;; required: (.+?); found: (.+?);/.exec(message);
  if (given) {
    const types = (list: string) => (/^no arguments/.test(list) ? j.nothing : `(${list.split(',').join(', ')})`);
    return j.givenTypes(given[1], types(given[2]), types(given[3]));
  }
  const operands = /^bad operand types for binary operator '(.+?)'; first type: (.+?); second type: (.+?)$/.exec(message);
  if (operands) return j.operands(operands[1], operands[2], operands[3]);
  const needsStatic = /^non-static (?:method|variable) ([^\s(]+).* cannot be referenced from a static context/.exec(message)?.[1];
  if (needsStatic) return j.needsStatic(needsStatic);
  const loop = /^(break|continue) outside/.exec(message)?.[1];
  if (loop) return j.outsideLoop(loop);
  const owner = /^class (\S+) is public, should be declared in a file named/.exec(message)?.[1];
  if (owner) return j.classFile(owner);
  const unreported = /^unreported exception (\S+?);/.exec(message)?.[1];
  if (unreported) return j.unreported(unreported);
  const plain = /^unexpected type; required: reference; found: (\w+)/.exec(message)?.[1];
  if (plain && WRAPPERS[plain]) return j.wrapper(plain, WRAPPERS[plain]);
  const pack = /^package (\S+) does not exist/.exec(message)?.[1];
  if (pack) return j.noPackage(pack);
  const simple = /^(\w+) cannot be dereferenced/.exec(message)?.[1];
  if (simple) return j.noMembers(simple);
  const odd = /^illegal character: '(.+)'/.exec(message)?.[1];
  if (odd) {
    const ch = odd.replace(/^\\u([0-9a-f]{4})$/i, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    return /[“”‘’«»]/.test(ch) ? w.curlyQuotes : w.strangeCharacter(ch);
  }
  return lineHint(message, code, w, j);
}

export function explainJavac(p: SyntaxProblem, lines: readonly string[], program: string, language: Language): BrokenView {
  const w = WORDS[language];
  const code = (lines[p.line - 1] ?? '').trim();
  return {
    file: p.file,
    line: p.line,
    ...(code ? { code } : {}),
    title: samePath(p.file, program) ? w.title(p.line) : w.blockedBy(fileName(p.file), p.line),
    sentences: [javacHint(p.message, code, w, JAVAC[language]) ?? w.other],
    raw: `${p.type}: ${p.message}`,
  };
}
