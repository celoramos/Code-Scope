import { rubyBraced } from './braced';
import type { Language } from './messages';

/*
 * O programa que nem começa. Quem acha o erro é a própria linguagem; aqui a mensagem dela ("'(' was never
 * closed") vira o que a pessoa precisa fazer. Sem analisador próprio: na dúvida, a frase não chuta.
 */

export type SyntaxLanguage = 'python' | 'javascript' | 'java' | 'php' | 'ruby' | 'rust' | 'dart' | 'lua';

export interface SyntaxProblem {
  file: string;
  line: number;
  type: string;
  message: string;
  language: SyntaxLanguage;
}

/** O que o painel mostra. */
export interface BrokenView {
  file: string;
  line: number;
  code?: string;
  title: string;
  sentences: string[];
  /** A mensagem original: aprender a ler as duas faz parte. */
  raw: string;
  /** O que fazer, quando não é corrigir a linha e rodar de novo. */
  fix?: string;
}

/** Fim do traceback do Python: a última linha citada e a mensagem. Erro com o programa andando fica de fora. */
export function pythonProblem(stderr: string): SyntaxProblem | undefined {
  const text = stderr.replace(/\r\n/g, '\n');
  const m = /^(SyntaxError|IndentationError|TabError): (.+)$/m.exec(text);
  const place = m && [...text.slice(0, m.index).matchAll(/^\s*File "(.+)", line (\d+)$/gm)].at(-1);
  return m && place ? { file: place[1], line: Number(place[2]), type: m[1], message: m[2].trim(), language: 'python' } : undefined;
}

/** O Node escreve "arquivo:linha", a linha, o ^ e a mensagem. */
export function nodeProblem(stderr: string): SyntaxProblem | undefined {
  const text = stderr.replace(/\r\n/g, '\n');
  const m = /^SyntaxError: (.+)$/m.exec(text);
  const place = m && /^(?:file:\/\/\/)?(.+?):(\d+)$/m.exec(text.slice(0, m.index));
  return m && place ? { file: place[1], line: Number(place[2]), type: 'SyntaxError', message: m[1].trim(), language: 'javascript' } : undefined;
}

/** O Java não roda com erro: a mensagem é a que o editor sublinha. */
export const javaProblem = (file: string, line: number, message: string): SyntaxProblem => ({ file, line, type: 'Java', message, language: 'java' });

export interface Words {
  title(line: number): string;
  /** O Java pergunta antes de rodar, porque há um erro no próprio arquivo ou em outro. */
  blocked(line: number): string;
  blockedBy(file: string, line: number): string;
  stillRuns(program: string, file: string): string;
  answer: string;
  /** Dois arquivos com o mesmo nome, em pastas diferentes: o Java abriu o outro, ou nenhum. */
  twin(name: string, opened: boolean): string;
  twinFolders(mine: string, other: string, opened: boolean): string;
  twinWhy: string;
  twinFix(folder: string): string;
  /** O programa foi pedido e não abre: o editor pode ter feito uma pergunta. */
  waiting: string;
  waitingWhy: string;
  unclosed(open: string, close: string): string;
  /** O arquivo acabou com uma chave aberta. */
  endOpen(line: number, open: string, close: string): string;
  endMissing(close: string): string;
  text: string;
  extra(close: string): string;
  colon: string;
  elif(language: string, word: string): string;
  elseIf: string;
  body(word: string | undefined, line: string): string;
  indentExtra: string;
  indentMismatch: string;
  tabs: string;
  compare: string;
  assignLeft: string;
  print: string;
  comma: string;
  outsideFunction: string;
  outsideLoop(word: string): string;
  numberName: string;
  curlyQuotes: string;
  strangeCharacter(ch: string): string;
  misspelled(written: string, meant: string): string;
  elseAlone: string;
  braces: string;
  spaceInName(joined: string): string;
  increment(name: string, op: string): string;
  reserved(word: string): string;
  redeclared(name: string, language: SyntaxLanguage): string;
  constValue: string;
  semicolon: string;
  /** create: a linha que cria a variável, na linguagem dela. */
  unknownName(name: string, create?: string): string;
  wrongType(from: string, to: string): string;
  noValue(name: string): string;
  missingImport(name: string, from: string): string;
  unknownType(name: string, meant?: string): string;
  unknownMethod(name: string, type: string): string;
  missingReturn(type: string): string;
  /** O bloco de Ruby que não tem o end. */
  needsEnd(line: number): string;
  missingWord(word: string): string;
  /** "x += 1", que o Lua não tem. */
  longhand(name: string, op: string): string;
  /** A variável do Rust que não aceita outro valor. */
  mutable(name: string): string;
  noMainTitle: string;
  noMain(example: string): string;
  /** O compilador do Rust explica bem, em inglês. */
  compiler: string;
  other: string;
}

const pt: Words = {
  title: (line) => `O programa não começou: há um erro na linha ${line}.`,
  blocked: (line) => `O Java achou um erro na linha ${line}.`,
  blockedBy: (file, line) => `O Java achou um erro em outro arquivo: ${file}, linha ${line}.`,
  stillRuns: (program, file) => `Se ${program} não usa ${file}, ele roda mesmo assim.`,
  answer: 'Para rodar mesmo assim, escolha Continue na pergunta que o editor abriu. Se ela já fechou, rode de novo.',
  twin: (name, opened) => `Há dois arquivos ${name}, e o Java ${opened ? 'abriu o outro' : 'não sabe qual abrir'}.`,
  twinFolders: (mine, other, opened) => `O seu está em ${mine}. O ${opened ? 'que abriu' : 'outro'} está em ${other}.`,
  twinWhy: 'O Java procura o programa pelo nome da classe, e o nome é o mesmo nos dois.',
  twinFix: (folder) => `Abra só a pasta ${folder} (menu Arquivo > Abrir Pasta) e rode de novo. Dar outro nome ao arquivo e à classe também resolve.`,
  waiting: 'O programa ainda não abriu.',
  waitingWhy: 'Se o editor perguntou "Build failed, do you want to continue?", há um erro em algum arquivo Java desta pasta.',
  unclosed: (open, close) => `Você abriu um ${open} e não fechou. Coloque o ${close} no lugar certo.`,
  endOpen: (line, open, close) => `O arquivo acabou e algo ficou aberto: a linha ${line} abriu um ${open} que não foi fechado. Coloque o ${close}.`,
  endMissing: (close) => `Falta fechar um bloco: coloque o ${close} que está faltando.`,
  text: 'O texto começou com aspas e não foi fechado. Termine o texto com as mesmas aspas.',
  extra: (close) => `Está sobrando um ${close}: ele não fecha nada que esteja aberto. Apague-o ou veja se faltou abrir antes.`,
  colon: 'Falta o : no fim da linha. Em Python, if, else, for, while e def terminam com dois-pontos.',
  elif: (language, word) => `Em ${language}, "else if" se escreve ${word}.`,
  elseIf: 'O else sozinho não faz pergunta. Para perguntar de novo, escreva else if ( ... ).',
  body: (word, line) => `Depois d${word ? `o ${word} d` : ''}a linha ${line}, a linha de baixo precisa começar com 4 espaços: é assim que o Python sabe o que está dentro.`,
  indentExtra: 'Esta linha começa mais para dentro do que devia. Apague os espaços do começo.',
  indentMismatch: 'O começo desta linha não combina com o das outras. Use a mesma quantidade de espaços das linhas do mesmo bloco.',
  tabs: 'O começo da linha mistura Tab e espaços. Use só espaços.',
  compare: 'Um = guarda um valor. Para comparar dois valores, use ==.',
  assignLeft: 'À esquerda do = vai o nome da variável que recebe o valor. Para comparar, use ==.',
  print: 'O print precisa de parênteses: print("oi").',
  comma: 'Parece que falta uma vírgula entre dois valores.',
  outsideFunction: 'O return só funciona dentro de uma função. Confira os espaços no começo da linha.',
  outsideLoop: (word) => `O ${word} só funciona dentro de um laço (for ou while). Confira os espaços no começo da linha.`,
  numberName: 'O nome de uma variável não pode começar com número. Comece com uma letra.',
  curlyQuotes: 'Estas aspas são as de texto comum. No código, use as aspas retas do teclado: "oi".',
  strangeCharacter: (ch) => `O sinal ${ch} não faz parte da linguagem. Apague-o e digite de novo pelo teclado.`,
  misspelled: (written, meant) => `${written} não existe. Você quis dizer ${meant}?`,
  elseAlone: 'Este else não tem um if antes dele, começando na mesma coluna.',
  braces: 'O Python não usa chaves. Termine a linha com : e coloque 4 espaços no começo das linhas de dentro.',
  spaceInName: (joined) => `O nome de uma variável não pode ter espaço. Junte as palavras: ${joined}.`,
  increment: (name, op) => `O Python não tem ${op}${op}. Escreva ${name} = ${name} ${op} 1.`,
  reserved: (word) => `${word} já é uma palavra da linguagem. Escolha outro nome para a variável.`,
  redeclared: (name, language) => `A variável ${name} já foi criada antes. Para trocar o valor dela, escreva ${name} = ... sem o ${language === 'java' ? 'tipo na frente' : 'let'}.`,
  constValue: 'Uma const precisa de um valor já na criação: const x = 10. Se o valor vem depois, use let.',
  semicolon: 'Falta o ; no fim da linha.',
  unknownName: (name, create = `int ${name} = 0;`) => `${name} não existe aqui. Confira se o nome está escrito igual ao da criação, ou crie a variável antes: ${create}`,
  wrongType: (from, to) => `A variável guarda ${to}, e o valor é ${from}. Troque o tipo da variável ou o valor.`,
  noValue: (name) => `${name} ainda não recebeu nenhum valor. Coloque um valor nela antes de usar.`,
  missingImport: (name, from) => `Para usar ${name}, falta a linha import ${from}.${name}; no começo do arquivo.`,
  unknownType: (name, meant) => `${name} não existe aqui. ${meant ? `Você quis dizer ${meant}?` : 'Confira se o nome está escrito certo, com as maiúsculas no lugar.'}`,
  unknownMethod: (name, type) => `${name} não existe em ${type}. Confira o nome, as maiúsculas e os valores entre parênteses.`,
  missingReturn: (type) => `Esta função promete devolver ${type}, mas falta o return em algum caminho dela.`,
  needsEnd: (line) => `A linha ${line} abriu um bloco que não foi fechado. Coloque a palavra end depois da última linha de dentro dele.`,
  missingWord: (word) => `Falta a palavra ${word}.`,
  longhand: (name, op) => `O Lua não tem ${op}=. Escreva ${name} = ${name} ${op} ...`,
  mutable: (name) => `Em Rust, a variável só muda de valor se for criada com mut: let mut ${name} = ...`,
  noMainTitle: 'O programa não começou: falta a função main.',
  noMain: (example) => `O programa começa pela função main, e este arquivo não tem uma. Coloque o código dentro dela: ${example}`,
  compiler: 'O Rust não aceitou esta linha. A mensagem abaixo diz o motivo, e a parte que começa com help costuma dizer como corrigir.',
  other: 'O computador não entendeu esta linha. Compare com uma parecida que funciona: parênteses, aspas e sinais.',
};

const en: Words = {
  title: (line) => `The program did not start: there is an error on line ${line}.`,
  blocked: (line) => `Java found an error on line ${line}.`,
  blockedBy: (file, line) => `Java found an error in another file: ${file}, line ${line}.`,
  stillRuns: (program, file) => `If ${program} does not use ${file}, it runs anyway.`,
  answer: 'To run it anyway, choose Continue in the question the editor opened. If it is already closed, run it again.',
  twin: (name, opened) => `There are two ${name} files, and Java ${opened ? 'opened the other one' : 'cannot tell which one to run'}.`,
  twinFolders: (mine, other, opened) => `Yours is in ${mine}. The ${opened ? 'one that opened' : 'other one'} is in ${other}.`,
  twinWhy: 'Java looks for the program by its class name, and both have the same name.',
  twinFix: (folder) => `Open only the ${folder} folder (File > Open Folder menu) and run it again. Giving the file and the class another name also works.`,
  waiting: 'The program has not opened yet.',
  waitingWhy: 'If the editor asked "Build failed, do you want to continue?", there is an error in some Java file in this folder.',
  unclosed: (open, close) => `You opened a ${open} and did not close it. Put the ${close} in the right place.`,
  endOpen: (line, open, close) => `The file ended with something still open: line ${line} opened a ${open} that was never closed. Add the ${close}.`,
  endMissing: (close) => `A block is not closed: add the missing ${close}.`,
  text: 'The text starts with a quote and never ends. Close the text with the same quote.',
  extra: (close) => `There is one ${close} too many: it does not close anything that is open. Delete it, or check whether you forgot to open one before.`,
  colon: 'The : at the end of the line is missing. In Python, if, else, for, while and def end with a colon.',
  elif: (language, word) => `In ${language}, "else if" is written ${word}.`,
  elseIf: 'An else on its own does not ask anything. To ask again, write else if ( ... ).',
  body: (word, line) => `After the ${word ? `${word} on ` : ''}line ${line}, the line below has to start with 4 spaces: that is how Python knows what is inside.`,
  indentExtra: 'This line starts further in than it should. Delete the spaces at the start.',
  indentMismatch: 'The start of this line does not match the others. Use the same number of spaces as the lines in the same block.',
  tabs: 'The start of the line mixes Tab and spaces. Use only spaces.',
  compare: 'A single = stores a value. To compare two values, use ==.',
  assignLeft: 'On the left of the = goes the name of the variable that gets the value. To compare, use ==.',
  print: 'print needs parentheses: print("hi").',
  comma: 'It looks like a comma is missing between two values.',
  outsideFunction: 'return only works inside a function. Check the spaces at the start of the line.',
  outsideLoop: (word) => `${word} only works inside a loop (for or while). Check the spaces at the start of the line.`,
  numberName: 'A variable name cannot start with a number. Start it with a letter.',
  curlyQuotes: 'These are the curly quotes used in documents. In code, use the straight quotes from the keyboard: "hi".',
  strangeCharacter: (ch) => `The ${ch} character is not part of the language. Delete it and type it again on the keyboard.`,
  misspelled: (written, meant) => `${written} does not exist. Did you mean ${meant}?`,
  elseAlone: 'This else has no if before it, starting in the same column.',
  braces: 'Python does not use braces. End the line with : and put 4 spaces at the start of the lines inside.',
  spaceInName: (joined) => `A variable name cannot have a space. Join the words: ${joined}.`,
  increment: (name, op) => `Python has no ${op}${op}. Write ${name} = ${name} ${op} 1.`,
  reserved: (word) => `${word} is already a word of the language. Pick another name for the variable.`,
  redeclared: (name, language) => `The variable ${name} was already created. To change its value, write ${name} = ... without the ${language === 'java' ? 'type in front' : 'let'}.`,
  constValue: 'A const needs a value when it is created: const x = 10. If the value comes later, use let.',
  semicolon: 'The ; at the end of the line is missing.',
  unknownName: (name, create = `int ${name} = 0;`) => `${name} does not exist here. Check that the name is spelled the same as when it was created, or create the variable first: ${create}`,
  wrongType: (from, to) => `The variable holds ${to}, and the value is ${from}. Change the type of the variable or the value.`,
  noValue: (name) => `${name} has no value yet. Give it a value before using it.`,
  missingImport: (name, from) => `To use ${name}, add the line import ${from}.${name}; at the start of the file.`,
  unknownType: (name, meant) => `${name} does not exist here. ${meant ? `Did you mean ${meant}?` : 'Check the spelling and the capital letters.'}`,
  unknownMethod: (name, type) => `${name} does not exist in ${type}. Check the name, the capital letters and the values in parentheses.`,
  missingReturn: (type) => `This function promises to return ${type}, but a return is missing on some path.`,
  needsEnd: (line) => `Line ${line} opened a block that was never closed. Add the word end after the last line inside it.`,
  missingWord: (word) => `The word ${word} is missing.`,
  longhand: (name, op) => `Lua has no ${op}=. Write ${name} = ${name} ${op} ...`,
  mutable: (name) => `In Rust, a variable can only change its value if it is created with mut: let mut ${name} = ...`,
  noMainTitle: 'The program did not start: the main function is missing.',
  noMain: (example) => `The program starts at the main function, and this file does not have one. Put the code inside it: ${example}`,
  compiler: 'Rust did not accept this line. The message below says why, and the part that starts with help usually says how to fix it.',
  other: 'The computer did not understand this line. Compare it with a similar one that works: parentheses, quotes and signs.',
};

export const WORDS: Record<Language, Words> = { pt, en };

const CLOSE: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const KEYWORDS = {
  python: ['if', 'elif', 'else', 'for', 'while', 'def', 'class', 'return', 'import', 'from', 'try', 'except', 'with', 'in', 'is', 'and', 'or', 'not', 'pass', 'break', 'continue', 'lambda', 'global', 'del', 'None', 'True', 'False'],
  javascript: ['if', 'else', 'for', 'while', 'function', 'class', 'return', 'new', 'switch', 'case', 'default', 'break', 'continue', 'try', 'catch', 'const', 'var', 'do', 'in', 'this', 'typeof', 'delete', 'null', 'true', 'false'],
};
/** Palavras que abrem um bloco em Python: "whille True:" quis dizer uma delas. */
const PY_BLOCKS = ['if', 'elif', 'else', 'for', 'while', 'def', 'class', 'try', 'except', 'with'];

/** As classes de java.util que aparecem nas primeiras aulas, e as que não precisam de import. */
export const JAVA_UTIL = ['Scanner', 'ArrayList', 'List', 'HashMap', 'Map', 'HashSet', 'Set', 'Random', 'Arrays', 'Collections', 'LinkedList', 'Queue', 'Stack', 'Locale'];
export const JAVA_KNOWN = ['String', 'System', 'Integer', 'Double', 'Boolean', 'Math', 'boolean', 'double', 'int', ...JAVA_UTIL];

/** Texto e comentário fora: um ( dentro de aspas não abre nada. */
const bare = (line: string, language: SyntaxLanguage) => line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""').replace(COMMENT[language] ?? /\/\/.*$/, '');
const COMMENT: Partial<Record<SyntaxLanguage, RegExp>> = { python: /#.*$/, ruby: /#.*$/, php: /(?:#|\/\/).*$/, lua: /--.*$/ };

interface Opening {
  ch: string;
  line: number;
}

/** O que as linhas abriram e não fecharam, do mais antigo ao mais novo. */
function stillOpen(lines: readonly string[], language: SyntaxLanguage): Opening[] {
  const open: Opening[] = [];
  lines.forEach((text, k) => {
    for (const ch of bare(text, language)) {
      if (CLOSE[ch]) open.push({ ch, line: k + 1 });
      else if (')]}'.includes(ch) && CLOSE[open.at(-1)?.ch ?? ''] === ch) open.pop();
    }
  });
  return open;
}

const ELSE_IF = /^\s*else\s+if\b/;
const indentOf = (text = '') => text.search(/\S/);

/** A linha do bloco de Ruby que ficou sem o end. O que o recuo mostra vale mais que a ordem dos end. */
function withoutEnd(lines: readonly string[]): number | undefined {
  const open: number[] = [];
  for (const [k, text] of rubyBraced(lines.join('\n')).split('\n').entries())
    // O else e o rescue continuam o bloco que já estava aberto.
    for (const part of bare(text, 'javascript').match(/\}\s*(?:else|catch|finally)\b[^{}]*\{|[{}]/g) ?? []) {
      if (part === '{') open.push(k + 1);
      if (part !== '}') continue;
      const mine = open.map((line) => indentOf(lines[line - 1])).lastIndexOf(indentOf(lines[k]));
      const inside = mine < 0 ? undefined : open[mine + 1];
      if (inside && indentOf(lines[inside - 1]) > indentOf(lines[k])) return inside;
      open.pop();
    }
  return open[0];
}

/** "else if" abre outro bloco dentro do else, e quem escreve assim fecha um só. */
function splitElse(lines: readonly string[], opened: number): number {
  const found = lines.findIndex((text, k) => k >= opened && ELSE_IF.test(text) && indentOf(text) === indentOf(lines[opened - 1]));
  return found < 0 ? opened : found + 1;
}

/** Uma letra trocada, a mais ou a menos. */
export function isNear(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let k = 0;
  while (k < a.length && a[k] === b[k]) k++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - k && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [left, right] = [a.slice(k, a.length - end), b.slice(k, b.length - end)];
  return left.length <= 1 && right.length <= 1 ? true : left.length === 2 && left === [...right].reverse().join('');
}

function pythonHint(message: string, code: string, w: Words): string | undefined {
  const closed = /^'([([{])' was never closed/.exec(message)?.[1];
  if (closed) return w.unclosed(closed, CLOSE[closed]);
  const body = /^expected an indented block after (?:'(\w+)' statement|.*?) on line (\d+)/.exec(message);
  if (body) return w.body(body[1], body[2]);
  if (ELSE_IF.test(code)) return w.elif('Python', 'elif');
  if (/^expected ':'/.test(message)) return w.colon;
  if (/^unexpected indent/.test(message)) return w.indentExtra;
  if (/^unindent does not match/.test(message)) return w.indentMismatch;
  if (/^inconsistent use of tabs/.test(message)) return w.tabs;
  if (/^cannot assign to/.test(message)) return w.assignLeft;
  if (/Maybe you meant '=='/.test(message)) return w.compare;
  if (/^unterminated/.test(message)) return w.text;
  const extra = /^unmatched '(.)'/.exec(message)?.[1];
  if (extra) return w.extra(extra);
  if (/^Missing parentheses in call to 'print'/.test(message)) return w.print;
  if (/forgot a comma/.test(message)) return w.comma;
  if (/^'return' outside function/.test(message)) return w.outsideFunction;
  const loop = /^'?(break|continue)'? (?:outside loop|not properly in loop)/.exec(message)?.[1];
  if (loop) return w.outsideLoop(loop);
  if (/^invalid decimal literal/.test(message)) return w.numberName;
  const odd = /^invalid (?:non-printable )?character '(.)'/u.exec(message)?.[1];
  if (odd) return /[“”‘’«»]/.test(odd) ? w.curlyQuotes : w.strangeCharacter(odd);
  // Daqui para baixo a mensagem é só "invalid syntax": o que dá para saber está na linha.
  const text = bare(code, 'python').trim();
  const reserved = /^(\w+)\s*=(?!=)/.exec(text)?.[1];
  if (reserved && KEYWORDS.python.includes(reserved)) return w.reserved(reserved);
  if (/\{$/.test(text)) return w.braces;
  if (/^else\s*:/.test(text)) return w.elseAlone;
  const step = /([\p{L}_][\p{L}\p{N}_]*)\s*(\+\+|--)\s*$/u.exec(text);
  if (step) return w.increment(step[1], step[2][0]);
  const first = /^([\p{L}_]+)\b/u.exec(text)?.[1] ?? '';
  const meant = /:$/.test(text) && !PY_BLOCKS.includes(first) ? PY_BLOCKS.find((k) => isNear(first, k)) : undefined;
  if (meant) return w.misspelled(first, meant);
  return spaced(text, '', (a, b) => `${a}_${b}`, KEYWORDS.python, w);
}

/** "nome completo = 1": duas palavras onde só cabe uma. */
export function spaced(text: string, before: string, join: (a: string, b: string) => string, keywords: string[], w: Words): string | undefined {
  const m = new RegExp(`^${before}([\\p{L}_][\\p{L}\\p{N}_]*)\\s+([\\p{L}_][\\p{L}\\p{N}_]*)\\s*=(?!=)`, 'u').exec(text);
  return m && !keywords.includes(m[1]) ? w.spaceInName(join(m[1], m[2])) : undefined;
}

function nodeHint(message: string, code: string, lines: readonly string[], line: number, w: Words): string | undefined {
  const text = bare(code, 'javascript').trim();
  if (/^Unexpected end of input/.test(message)) return leftOpen(lines, 'javascript', w);
  const twice = /^Identifier '(.+)' has already been declared/.exec(message)?.[1];
  if (twice) return w.redeclared(twice, 'javascript');
  if (/^Missing initializer in const/.test(message)) return w.constValue;
  if (/^missing \) after/.test(message)) return w.unclosed('(', ')');
  if (/^Invalid or unexpected token/.test(message)) {
    if (/["'`]/.test(text.replace(/""/g, ''))) return w.text;
    if (/[“”‘’«»]/.test(text)) return w.curlyQuotes;
    if (/(?:^|\s)\d+\p{L}/u.test(text)) return w.numberName;
    return undefined;
  }
  const name = spaced(text, '(?:let|const|var)\\s+', (a, b) => a + b[0].toUpperCase() + b.slice(1), KEYWORDS.javascript, w);
  if (name) return name;
  const token = /^Unexpected token '(.+)'/.exec(message)?.[1];
  if (token && KEYWORDS.javascript.includes(token) && new RegExp(`(?:let|const|var)\\s+${token}\\b`).test(text)) return w.reserved(token);
  if (/^\}?\s*else\b(?!\s*(?:if\b|\{)).*\{$/.test(text)) return w.elseIf;
  return token ? strangeSign(token, text, lines, line, 'javascript', w) : undefined;
}

/** O que ficou aberto até o fim do arquivo. */
function leftOpen(lines: readonly string[], language: SyntaxLanguage, w: Words): string | undefined {
  const open = stillOpen(lines, language).at(-1);
  return open && w.endOpen(open.line, open.ch, CLOSE[open.ch]);
}

/** O sinal que a linguagem estranhou vem depois do que ficou aberto na mesma linha, ou fecha o que ninguém abriu. */
function strangeSign(token: string, text: string, lines: readonly string[], line: number, language: SyntaxLanguage, w: Words): string | undefined {
  const open = stillOpen([text.slice(0, token === '{' ? text.lastIndexOf('{') : undefined)], language).at(-1);
  if (open && open.ch !== '{') return w.unclosed(open.ch, CLOSE[open.ch]);
  return ')]}'.includes(token) && stillOpen(lines.slice(0, line), language).length === 0 ? w.extra(token) : undefined;
}

/** O número da última linha que serve. */
function lastLine(lines: readonly string[], fits: (text: string) => boolean): number | undefined {
  for (let k = lines.length; k > 0; k--) if (fits(lines[k - 1])) return k;
  return undefined;
}

/** A última linha em que sobrou uma aspa sem par. */
function openText(lines: readonly string[], language: SyntaxLanguage): number | undefined {
  return lastLine(lines, (text) => /["']/.test(bare(text, language).replace(/""/g, '')));
}

const PHP_TOKEN = /unexpected (?:\w+ )*["'](.+?)["'](?:,|$)/;

/** O PHP estranha o começo de uma linha quando a de cima acabou sem o ; */
function endsWithoutSemicolon(message: string, lines: readonly string[], line: number): boolean {
  const token = PHP_TOKEN.exec(message)?.[1];
  const next = lines.slice(line).find((text) => text.trim() !== '');
  return token !== undefined && next !== undefined && next.trim().startsWith(token) && /[^;{}:,([\s]\s*$/.test(bare(lines[line - 1] ?? '', 'php')) && !/^\s*<\?php\s*$/.test(lines[line - 1] ?? '');
}

/** A linha a corrigir: PHP, Ruby, Rust e Lua às vezes só estranham a seguinte, ou o fim do arquivo. */
export function placed(p: SyntaxProblem, lines: readonly string[]): SyntaxProblem {
  const at = placeOf(p, lines);
  return at === undefined ? p : { ...p, line: at };
}

function placeOf({ language, message, line }: SyntaxProblem, lines: readonly string[]): number | undefined {
  if (language === 'lua') {
    const opened = Number(/to close '.+?' at line (\d+)/.exec(message)?.[1]);
    return opened ? splitElse(lines, opened) : undefined;
  }
  if (language === 'ruby') {
    if (/^unterminated string/.test(message)) return openText(lines, language);
    const opened = RUBY_NO_END.test(message) ? withoutEnd(lines) : undefined;
    if (opened) return splitElse(lines, opened);
    return RUBY_UNCLOSED.test(message) ? stillOpen(lines, language).at(-1)?.line : undefined;
  }
  if (language === 'rust') return /unclosed delimiter/.test(message) ? stillOpen(lines, language).at(-1)?.line : undefined;
  if (language !== 'php') return undefined;
  if (/unexpected end of file/.test(message)) return openText(lines, language) ?? stillOpen(lines, language).at(-1)?.line;
  const before = lastLine(lines.slice(0, line - 1), (text) => text.trim() !== '');
  return before !== undefined && endsWithoutSemicolon(message, lines, before) ? before : undefined;
}

function phpHint(message: string, code: string, lines: readonly string[], line: number, w: Words): string | undefined {
  const opened = /^Unclosed '(.)'/.exec(message)?.[1];
  if (opened) return w.endOpen(line, opened, CLOSE[opened]);
  const extra = /^Unmatched '(.)'/.exec(message)?.[1];
  if (extra) return w.extra(extra);
  if (/unexpected end of file/.test(message)) return openText(lines, 'php') ? w.text : leftOpen(lines, 'php', w);
  if (endsWithoutSemicolon(message, lines, line)) return w.semicolon;
  const token = PHP_TOKEN.exec(message)?.[1];
  return token ? strangeSign(token, bare(code, 'php').trim(), lines, line, 'php', w) : undefined;
}

/** Do 3.4 em diante e até o 3.3. Só o 4.0 marca a linha que abriu; os outros marcam o fim do arquivo. */
const RUBY_NO_END = /^expected (?:an `end`|a block beginning with `do`)|unexpected \S+, expecting .?end\b(?!-)/;
const RUBY_UNCLOSED = /^expected (?:a matching|a `[)\]}]` to close|a block beginning with `\{`|an expression for the array element)|expecting '[)\]}]'/;

function rubyHint(message: string, lines: readonly string[], line: number, w: Words): string | undefined {
  if (RUBY_NO_END.test(message)) {
    if (ELSE_IF.test(lines[line - 1] ?? '')) return w.elif('Ruby', 'elsif');
    return withoutEnd(lines) ? w.needsEnd(line) : w.endMissing('end');
  }
  if (RUBY_UNCLOSED.test(message)) return leftOpen(lines, 'ruby', w);
  if (/^unterminated string/.test(message)) return w.text;
  const extra = /unexpected [`']([)\]}]|end)'/.exec(message)?.[1];
  return extra && w.extra(extra);
}

function rustHint(message: string, lines: readonly string[], w: Words): string {
  if (/^expected (?:`;`|one of `\.`, `;`)/.test(message)) return w.semicolon;
  if (/unclosed delimiter/.test(message)) return leftOpen(lines, 'rust', w) ?? w.compiler;
  const extra = /^unexpected closing delimiter: `(.)`/.exec(message)?.[1];
  if (extra) return w.extra(extra);
  if (/^unterminated double quote string/.test(message)) return w.text;
  const fixed = /^cannot (?:assign twice to immutable variable|borrow) `(\w+)`(?!.*behind)(?:$| as mutable, as it is not declared as mutable)/m.exec(message)?.[1];
  if (fixed) return w.mutable(fixed);
  const unknown = /^cannot find value `(.+?)` in this scope/.exec(message)?.[1];
  return unknown ? w.unknownName(unknown, `let ${unknown} = 0;`) : w.compiler;
}

function dartHint(message: string, line: number, w: Words): string | undefined {
  const missing = /^Expected (?:to find )?'(.)'/.exec(message)?.[1];
  if (missing === ';') return w.semicolon;
  if (missing === ')' || missing === ']') return w.unclosed(missing === ')' ? '(' : '[', missing);
  if (missing === '}') return w.endMissing('}');
  const opened = /^Can't find '(.)' to match '(.)'/.exec(message);
  if (opened) return w.endOpen(line, opened[2], opened[1]);
  if (/^(?:Unterminated string literal|String starting with)/.test(message)) return w.text;
  const unknown = /^Undefined name '(.+?)'/.exec(message)?.[1];
  if (unknown) return w.unknownName(unknown, `var ${unknown} = 0;`);
  const types = /^A value of type '(.+?)' can't be assigned to a variable of type '(.+?)'/.exec(message);
  return types ? w.wrongType(types[1], types[2]) : undefined;
}

function luaHint(message: string, code: string, line: number, w: Words): string | undefined {
  if (/^unfinished string/.test(message)) return w.text;
  const missing = /^'(.+?)' expected/.exec(message)?.[1] ?? '';
  const opened = /to close '([([{])'/.exec(message)?.[1];
  if (opened) return w.endOpen(line, opened, CLOSE[opened]);
  if (missing === 'end' && ELSE_IF.test(code)) return w.elif('Lua', 'elseif');
  if (missing === 'end') return /to close/.test(message) ? w.needsEnd(line) : w.endMissing('end');
  if (/^(?:then|do|until|in)$/.test(missing)) return w.missingWord(missing);
  if (missing === ')' || missing === ']') return w.unclosed(missing === ')' ? '(' : '[', missing);
  const step = /^([\p{L}_][\p{L}\p{N}_.]*)\s*([-+*/])=/u.exec(bare(code, 'lua').trim());
  return step ? w.longhand(step[1], step[2]) : undefined;
}

const MAIN: Partial<Record<SyntaxLanguage, string>> = { rust: 'fn main() { ... }', dart: 'void main() { ... }' };
/** O Rust e o Dart dizem que falta a main cada um do seu jeito. */
const noMain = (p: SyntaxProblem) => (/^`main` function not found|must have a 'main' function/.test(p.message) ? MAIN[p.language] : undefined);

function javaHint(message: string, w: Words): string | undefined {
  const insert = /insert "(.+?)" to complete/.exec(message)?.[1];
  if (insert === ';') return w.semicolon;
  if (insert === ')' || insert === ']') return w.unclosed(insert === ')' ? '(' : '[', insert);
  if (insert === '}') return w.endMissing('}');
  if (/String literal is not properly closed/.test(message)) return w.text;
  const unknown = /^(\S+) cannot be resolved to a variable/.exec(message)?.[1];
  if (unknown) return w.unknownName(unknown);
  const type = /^(\w+) cannot be resolved(?: to a type)?$/.exec(message)?.[1];
  if (type) return JAVA_UTIL.includes(type) ? w.missingImport(type, 'java.util') : w.unknownType(type, JAVA_KNOWN.find((k) => isNear(type, k)));
  const method = /^The method (\w+)\(.*\) is undefined for the type (\S+)/.exec(message);
  if (method) return w.unknownMethod(method[1], method[2]);
  const result = /^This method must return a result of type (\S+)/.exec(message)?.[1];
  if (result) return w.missingReturn(result);
  const types = /^Type mismatch: cannot convert from (.+) to (.+)$/.exec(message);
  if (types) return w.wrongType(types[1], types[2]);
  const twice = /^Duplicate local variable (\S+)/.exec(message)?.[1];
  if (twice) return w.redeclared(twice, 'java');
  const empty = /^The local variable (\S+) may not have been initialized/.exec(message)?.[1];
  return empty && w.noValue(empty);
}

/** O editor também sublinha o que não impede de rodar (um package fora do lugar): só vale o que se sabe explicar. */
export const stopsJava = (message: string): boolean => /^Syntax error/.test(message) || javaHint(message, en) !== undefined;

const HINTS: Record<SyntaxLanguage, (p: SyntaxProblem, code: string, lines: readonly string[], w: Words) => string | undefined> = {
  python: (p, code, _lines, w) => pythonHint(p.message, code, w),
  javascript: (p, code, lines, w) => nodeHint(p.message, code, lines, p.line, w),
  java: (p, _code, _lines, w) => javaHint(p.message, w),
  php: (p, code, lines, w) => phpHint(p.message, code, lines, p.line, w),
  ruby: (p, _code, lines, w) => rubyHint(p.message, lines, p.line, w),
  rust: (p, _code, lines, w) => rustHint(p.message, lines, w),
  dart: (p, _code, _lines, w) => dartHint(p.message, p.line, w),
  lua: (p, code, _lines, w) => luaHint(p.message, code, p.line, w),
};

export function explainSyntax(p: SyntaxProblem, lines: readonly string[], language: Language): BrokenView {
  const w = WORDS[language];
  const raw = `${p.type}: ${p.message}`;
  const main = noMain(p);
  if (main) return { file: p.file, line: p.line, title: w.noMainTitle, sentences: [w.noMain(main)], raw };
  const code = (lines[p.line - 1] ?? '').trim();
  const hint = HINTS[p.language](p, code, lines, w);
  return {
    file: p.file,
    line: p.line,
    ...(code ? { code } : {}),
    title: w.title(p.line),
    sentences: [hint ?? w.other],
    raw,
  };
}

export const fileName = (file: string) => file.split(/[\\/]/).pop() ?? file;
/** O mesmo caminho pode chegar como C:\\a ou c:/a. */
export const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

/** O Java parou para perguntar se roda com um erro: qual é, onde está e como responder. */
export function explainBlocked(p: SyntaxProblem, lines: readonly string[], program: string, language: Language): BrokenView {
  const w = WORDS[language];
  const [here, there] = [fileName(program), fileName(p.file)];
  const view = explainSyntax(p, lines, language);
  return samePath(p.file, program)
    ? { ...view, title: w.blocked(p.line), fix: w.answer }
    : { ...view, title: w.blockedBy(there, p.line), sentences: [...view.sentences, w.stillRuns(here, there)], fix: w.answer };
}

/** O fim do caminho de cada pasta, a partir do ponto em que elas ficam diferentes. */
function apart(a: string, b: string): [string, string] {
  const [x, y] = [a, b].map((file) => file.split(/[\\/]/).slice(0, -1));
  let same = 0;
  while (same < Math.min(x.length, y.length) && samePath(x[same], y[same])) same++;
  // Uma pasta dentro da outra: a de fora também precisa de um nome.
  if (same === x.length || same === y.length) same = Math.max(same - 1, 0);
  return [x.slice(same).join('/'), y.slice(same).join('/')];
}

/** Há um arquivo de mesmo nome em outra pasta, e o Java abriu aquele, ou nenhum (opened falso). */
export function explainTwin(mine: string, other: string, language: Language, opened = true): BrokenView {
  const w = WORDS[language];
  const [here, there] = apart(mine, other);
  return { file: mine, line: 1, title: w.twin(fileName(mine), opened), sentences: [w.twinFolders(here, there, opened), w.twinWhy], fix: w.twinFix(here.split('/')[0]), raw: other };
}

/** O programa Java foi pedido e nada acontece. */
export function explainWaiting(program: string, language: Language): BrokenView {
  const w = WORDS[language];
  return { file: program, line: 1, title: w.waiting, sentences: [w.waitingWhy], fix: w.answer, raw: '' };
}
