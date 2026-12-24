import type { Language } from './messages';

/*
 * "Primeiros passos": lições curtas para quem nunca programou, na ordem em que uma ideia precisa da
 * outra. Cada lição é um arquivo que roda sozinho: um exemplo para ver andando e um desafio, conferido
 * pelos mesmos comentários dos exercícios (@exercicio e @espera).
 *
 * Nos modelos, «idade|age» é a palavra em português e em inglês, @goal vira o desafio e @class, a classe
 * do Java. O programa termina escrevendo na tela porque o valor criado na última linha nunca aparece: o
 * programa acaba antes de parar de novo.
 */

export type LessonLanguage = 'python' | 'javascript' | 'java';
export const LESSON_LANGUAGES: readonly LessonLanguage[] = ['python', 'javascript', 'java'];

type Text = Record<Language, string>;

export interface Lesson {
  id: string;
  /** Nome curto do arquivo, sem acento. */
  slug: Text;
  title: Text;
  text: Text;
  goal: Text;
  /** O que o desafio precisa alcançar, no formato do @espera. */
  expects: string[];
  code: Partial<Record<LessonLanguage, string>>;
}

const LESSONS: readonly Lesson[] = [
  {
    id: 'variavel',
    slug: { pt: 'variavel', en: 'variable' },
    title: { pt: 'variável', en: 'variable' },
    text: {
      pt: 'Uma variável é uma caixa com nome. O sinal = guarda na caixa da esquerda o valor da direita. Guardar de novo troca o valor antigo.',
      en: 'A variable is a box with a name. The = sign stores the value on the right in the box on the left. Storing again replaces the old value.',
    },
    goal: { pt: 'Troque o 0 para que pontos valha 10.', en: 'Change the 0 so that points holds 10.' },
    expects: ['«pontos|points» = 10'],
    code: {
      python: `
«idade|age» = 18
«cidade|city» = "Salvador"
«idade|age» = 19
print(«idade|age»)

@goal
«pontos|points» = 0
print(«pontos|points»)
`,
      javascript: `
let «idade|age» = 18;
let «cidade|city» = "Salvador";
«idade|age» = 19;
console.log(«idade|age»);

@goal
let «pontos|points» = 0;
console.log(«pontos|points»);
`,
      java: `
public class @class {
    public static void main(String[] args) {
        int «idade|age» = 18;
        String «cidade|city» = "Salvador";
        «idade|age» = 19;
        System.out.println(«idade|age»);

        @goal
        int «pontos|points» = 0;
        System.out.println(«pontos|points»);
    }
}
`,
    },
  },
  {
    id: 'conta',
    slug: { pt: 'conta', en: 'math' },
    title: { pt: 'conta', en: 'math' },
    text: {
      pt: 'O computador faz primeiro a conta da direita e só depois guarda o resultado. O * multiplica e a / divide.',
      en: 'The computer works out the right side first, and only then stores the result. The * multiplies and the / divides.',
    },
    goal: { pt: 'Some o frete ao total: a compra deve dar 19.', en: 'Add the shipping to the total: the purchase should be 19.' },
    expects: ['«compra|purchase» = 19'],
    code: {
      python: `
«preco|price» = 5
«quantidade|amount» = 3
total = «preco|price» * «quantidade|amount»
print(total)

@goal
«frete|shipping» = 4
«compra|purchase» = total
print(«compra|purchase»)
`,
      javascript: `
const «preco|price» = 5;
const «quantidade|amount» = 3;
const total = «preco|price» * «quantidade|amount»;
console.log(total);

@goal
const «frete|shipping» = 4;
const «compra|purchase» = total;
console.log(«compra|purchase»);
`,
      java: `
public class @class {
    public static void main(String[] args) {
        int «preco|price» = 5;
        int «quantidade|amount» = 3;
        int total = «preco|price» * «quantidade|amount»;
        System.out.println(total);

        @goal
        int «frete|shipping» = 4;
        int «compra|purchase» = total;
        System.out.println(«compra|purchase»);
    }
}
`,
    },
  },
  {
    id: 'texto',
    slug: { pt: 'texto', en: 'text' },
    title: { pt: 'texto', en: 'text' },
    text: {
      pt: 'Texto fica entre aspas. O + junta dois textos, e o espaço entre as palavras também precisa estar entre aspas.',
      en: 'Text goes between quotes. The + joins two texts, and the space between words has to be between quotes too.',
    },
    goal: { pt: 'Junte nome e sobrenome com um espaço no meio: Ana Souza.', en: 'Join the first and last name with a space in between: Ana Souza.' },
    expects: ['«completo|full» = Ana Souza'],
    code: {
      python: `
«nome|name» = "Ana"
«saudacao|greeting» = "«Olá|Hello», " + «nome|name»
«letras|letters» = len(«nome|name»)
print(«saudacao|greeting»)

@goal
«sobrenome|last_name» = "Souza"
«completo|full» = «nome|name»
print(«completo|full»)
`,
      javascript: `
const «nome|name» = "Ana";
const «saudacao|greeting» = "«Olá|Hello», " + «nome|name»;
const «letras|letters» = «nome|name».length;
console.log(«saudacao|greeting»);

@goal
const «sobrenome|lastName» = "Souza";
const «completo|full» = «nome|name»;
console.log(«completo|full»);
`,
      java: `
public class @class {
    public static void main(String[] args) {
        String «nome|name» = "Ana";
        String «saudacao|greeting» = "«Olá|Hello», " + «nome|name»;
        int «letras|letters» = «nome|name».length();
        System.out.println(«saudacao|greeting»);

        @goal
        String «sobrenome|lastName» = "Souza";
        String «completo|full» = «nome|name»;
        System.out.println(«completo|full»);
    }
}
`,
    },
  },
  {
    id: 'tela',
    slug: { pt: 'tela', en: 'screen' },
    title: { pt: 'escrever na tela', en: 'write on the screen' },
    text: {
      pt: 'Este comando escreve na tela do programa. Sem aspas, ele faz a conta e escreve o resultado; com aspas, escreve o texto do jeito que está.',
      en: 'This command writes on the program screen. Without quotes it does the math and writes the result; with quotes it writes the text as it is.',
    },
    goal: { pt: 'Faça a última linha escrever: Eu sei programar', en: 'Make the last line write: I can code' },
    expects: ['«tela|screen» = «Eu sei programar|I can code»'],
    code: {
      python: `
print("«Bom dia|Good morning»!")
print(2 + 3)
print("2 + 3")

@goal
print("")
`,
      javascript: `
console.log("«Bom dia|Good morning»!");
console.log(2 + 3);
console.log("2 + 3");

@goal
console.log("");
`,
      java: `
public class @class {
    public static void main(String[] args) {
        System.out.println("«Bom dia|Good morning»!");
        System.out.println(2 + 3);
        System.out.println("2 + 3");

        @goal
        System.out.println("");
    }
}
`,
    },
  },
  {
    id: 'teclado',
    slug: { pt: 'teclado', en: 'keyboard' },
    title: { pt: 'ler do teclado', en: 'read from the keyboard' },
    text: {
      pt: 'O programa para e espera você digitar. O que chega é sempre texto: para fazer conta, é preciso transformar em número.',
      en: 'The program stops and waits for you to type. What arrives is always text: to do math with it, turn it into a number.',
    },
    goal: {
      pt: 'Faça futuro ser a idade daqui a 10 anos. Para conferir, responda 20.',
      en: 'Make future the age 10 years from now. To check it, answer 20.',
    },
    expects: ['«idade|age» = 20', '«futuro|future» = 30'],
    // O Node não tem um jeito curto de ler do teclado: o JavaScript pula esta lição.
    code: {
      python: `
«nome|name» = input("«Qual é o seu nome|What is your name»? ")
print("«Olá|Hello»,", «nome|name»)
«idade|age» = int(input("«Quantos anos você tem|How old are you»? "))

@goal
«futuro|future» = «idade|age»
print(«futuro|future»)
`,
      java: `
import java.util.Scanner;

public class @class {
    public static void main(String[] args) {
        Scanner «teclado|keyboard» = new Scanner(System.in);
        System.out.print("«Qual é o seu nome|What is your name»? ");
        String «nome|name» = «teclado|keyboard».nextLine();
        System.out.print("«Quantos anos você tem|How old are you»? ");
        int «idade|age» = Integer.parseInt(«teclado|keyboard».nextLine());

        @goal
        int «futuro|future» = «idade|age»;
        System.out.println(«futuro|future»);
    }
}
`,
    },
  },
  {
    id: 'if',
    slug: { pt: 'decisao', en: 'decision' },
    title: { pt: 'decidir com if', en: 'decide with if' },
    text: {
      pt: 'O if faz uma pergunta de sim ou não. Se a resposta for verdadeira, roda o bloco de dentro; se for falsa, pula para o else.',
      en: 'The if asks a yes or no question. If the answer is true, it runs the block inside; if it is false, it jumps to the else.',
    },
    goal: { pt: 'Quem tira 7 também passa. Conserte a pergunta, sem mudar a nota.', en: 'A grade of 7 also passes. Fix the question, without changing the grade.' },
    expects: ['«nota|grade» = 7', '«resultado|result» = «aprovado|passed»'],
    code: {
      python: `
«idade|age» = 15
if «idade|age» >= 18:
    print("«pode dirigir|can drive»")
else:
    print("«ainda não pode dirigir|cannot drive yet»")

@goal
«nota|grade» = 7
if «nota|grade» > 7:
    «resultado|result» = "«aprovado|passed»"
else:
    «resultado|result» = "«reprovado|failed»"
print(«resultado|result»)
`,
      javascript: `
const «idade|age» = 15;
if («idade|age» >= 18) {
  console.log("«pode dirigir|can drive»");
} else {
  console.log("«ainda não pode dirigir|cannot drive yet»");
}

@goal
const «nota|grade» = 7;
let «resultado|result»;
if («nota|grade» > 7) {
  «resultado|result» = "«aprovado|passed»";
} else {
  «resultado|result» = "«reprovado|failed»";
}
console.log(«resultado|result»);
`,
      java: `
public class @class {
    public static void main(String[] args) {
        int «idade|age» = 15;
        if («idade|age» >= 18) {
            System.out.println("«pode dirigir|can drive»");
        } else {
            System.out.println("«ainda não pode dirigir|cannot drive yet»");
        }

        @goal
        int «nota|grade» = 7;
        String «resultado|result»;
        if («nota|grade» > 7) {
            «resultado|result» = "«aprovado|passed»";
        } else {
            «resultado|result» = "«reprovado|failed»";
        }
        System.out.println(«resultado|result»);
    }
}
`,
    },
  },
  {
    id: 'while',
    slug: { pt: 'enquanto', en: 'while' },
    title: { pt: 'repetir com while', en: 'repeat with while' },
    text: {
      pt: 'O while repete o bloco enquanto a pergunta for verdadeira. Alguma coisa dentro do bloco precisa mudar, senão ele nunca para.',
      en: 'The while repeats the block as long as the question is true. Something inside the block has to change, or it never stops.',
    },
    goal: { pt: 'Continue dobrando até o número passar de 100: ele deve parar em 128.', en: 'Keep doubling until the number goes past 100: it should stop at 128.' },
    expects: ['«numero|number» = 128'],
    code: {
      python: `
«contador|counter» = 3
while «contador|counter» > 0:
    print(«contador|counter»)
    «contador|counter» = «contador|counter» - 1
print("«Fogo|Liftoff»!")

@goal
«numero|number» = 1
while «numero|number» < 10:
    «numero|number» = «numero|number» * 2
print(«numero|number»)
`,
      javascript: `
let «contador|counter» = 3;
while («contador|counter» > 0) {
  console.log(«contador|counter»);
  «contador|counter» = «contador|counter» - 1;
}
console.log("«Fogo|Liftoff»!");

@goal
let «numero|number» = 1;
while («numero|number» < 10) {
  «numero|number» = «numero|number» * 2;
}
console.log(«numero|number»);
`,
      java: `
public class @class {
    public static void main(String[] args) {
        int «contador|counter» = 3;
        while («contador|counter» > 0) {
            System.out.println(«contador|counter»);
            «contador|counter» = «contador|counter» - 1;
        }
        System.out.println("«Fogo|Liftoff»!");

        @goal
        int «numero|number» = 1;
        while («numero|number» < 10) {
            «numero|number» = «numero|number» * 2;
        }
        System.out.println(«numero|number»);
    }
}
`,
    },
  },
  {
    id: 'for',
    slug: { pt: 'contagem', en: 'counting' },
    title: { pt: 'repetir com for', en: 'repeat with for' },
    text: {
      pt: 'O for é um laço que conta sozinho: a cada volta, a variável dele recebe o próximo número. Repare em qual número ele para.',
      en: 'The for is a loop that counts on its own: on each round, its variable gets the next number. Notice which number it stops at.',
    },
    goal: { pt: 'Some de 1 até 10. Falta o último número: o total deve dar 55.', en: 'Add from 1 to 10. The last number is missing: the total should be 55.' },
    expects: ['total = 55'],
    code: {
      python: `
«soma|sum_so_far» = 0
for «numero|number» in range(1, 4):
    «soma|sum_so_far» = «soma|sum_so_far» + «numero|number»
print(«soma|sum_so_far»)

@goal
total = 0
for n in range(1, 10):
    total = total + n
print(total)
`,
      javascript: `
let «soma|sum» = 0;
for (let «numero|number» = 1; «numero|number» < 4; «numero|number»++) {
  «soma|sum» = «soma|sum» + «numero|number»;
}
console.log(«soma|sum»);

@goal
let total = 0;
for (let n = 1; n < 10; n++) {
  total = total + n;
}
console.log(total);
`,
      java: `
public class @class {
    public static void main(String[] args) {
        int «soma|sum» = 0;
        for (int «numero|number» = 1; «numero|number» < 4; «numero|number»++) {
            «soma|sum» = «soma|sum» + «numero|number»;
        }
        System.out.println(«soma|sum»);

        @goal
        int total = 0;
        for (int n = 1; n < 10; n++) {
            total = total + n;
        }
        System.out.println(total);
    }
}
`,
    },
  },
  {
    id: 'funcao',
    slug: { pt: 'funcao', en: 'function' },
    title: { pt: 'função', en: 'function' },
    text: {
      pt: 'Uma função é um pedaço de código com nome, que recebe valores e devolve uma resposta com return. Use o botão "Entrar em" para ver a função por dentro.',
      en: 'A function is a piece of code with a name, which takes values and gives back an answer with return. Use the "Step into" button to see inside it.',
    },
    goal: { pt: 'Faça triplo devolver o número vezes 3: b deve valer 15.', en: 'Make triple give back the number times 3: b should be 15.' },
    expects: ['b = 15'],
    code: {
      python: `
def «dobro|double»(n):
    return n * 2


a = «dobro|double»(4)
print(a)


@goal
def «triplo|triple»(n):
    return n


b = «triplo|triple»(5)
print(b)
`,
      javascript: `
function «dobro|double»(n) {
  return n * 2;
}

const a = «dobro|double»(4);
console.log(a);

@goal
function «triplo|triple»(n) {
  return n;
}

const b = «triplo|triple»(5);
console.log(b);
`,
      java: `
public class @class {
    static int «dobro|twice»(int n) {
        return n * 2;
    }

    @goal
    static int «triplo|triple»(int n) {
        return n;
    }

    public static void main(String[] args) {
        int a = «dobro|twice»(4);
        System.out.println(a);

        int b = «triplo|triple»(5);
        System.out.println(b);
    }
}
`,
    },
  },
  {
    id: 'lista',
    slug: { pt: 'lista', en: 'list' },
    title: { pt: 'lista', en: 'list' },
    text: {
      pt: 'Uma lista guarda vários valores em ordem, e cada um tem uma posição. A primeira posição é a 0, não a 1.',
      en: 'A list keeps several values in order, and each one has a position. The first position is 0, not 1.',
    },
    goal: { pt: 'Este laço acha a menor nota. Conserte para achar a maior: 9.', en: 'This loop finds the lowest grade. Fix it to find the highest one: 9.' },
    expects: ['«maior|highest» = 9'],
    code: {
      python: `
«notas|grades» = [7, 9, 4]
print(«notas|grades»[0])
«notas|grades»[2] = 8

@goal
«maior|highest» = «notas|grades»[0]
for «nota|grade» in «notas|grades»:
    if «nota|grade» < «maior|highest»:
        «maior|highest» = «nota|grade»
print(«maior|highest»)
`,
      javascript: `
const «notas|grades» = [7, 9, 4];
console.log(«notas|grades»[0]);
«notas|grades»[2] = 8;

@goal
let «maior|highest» = «notas|grades»[0];
for (const «nota|grade» of «notas|grades») {
  if («nota|grade» < «maior|highest») {
    «maior|highest» = «nota|grade»;
  }
}
console.log(«maior|highest»);
`,
      java: `
public class @class {
    public static void main(String[] args) {
        int[] «notas|grades» = {7, 9, 4};
        System.out.println(«notas|grades»[0]);
        «notas|grades»[2] = 8;

        @goal
        int «maior|highest» = «notas|grades»[0];
        for (int i = 0; i < «notas|grades».length; i++) {
            if («notas|grades»[i] < «maior|highest») {
                «maior|highest» = «notas|grades»[i];
            }
        }
        System.out.println(«maior|highest»);
    }
}
`,
    },
  },
];

export function lessonsOf(language: LessonLanguage): readonly Lesson[] {
  return LESSONS.filter((l) => l.code[language] !== undefined);
}

const EXTENSION: Record<LessonLanguage, string> = { python: 'py', javascript: 'js', java: 'java' };
const two = (n: number) => String(n).padStart(2, '0');
const say = (template: string, ui: Language) => template.replace(/«([^|»]*)\|([^»]*)»/g, (_all, pt: string, en: string) => (ui === 'pt' ? pt : en));

export interface LessonFile {
  folder: string;
  name: string;
  source: string;
}

export function lessonFile(language: LessonLanguage, index: number, ui: Language): LessonFile {
  const lesson = lessonsOf(language)[index];
  const n = index + 1;
  const comment = language === 'python' ? '#' : '//';
  // No Java, a classe e o arquivo têm o mesmo nome, que não pode começar com número.
  const javaClass = `${ui === 'pt' ? 'Licao' : 'Lesson'}${two(n)}`;
  const goal = [
    `${ui === 'pt' ? '@exercicio' : '@exercise'} ${lesson.goal[ui]}`,
    ...lesson.expects.map((e) => `${ui === 'pt' ? '@espera' : '@expect'} ${say(e, ui)}`),
  ];
  const code = say((lesson.code[language] ?? '').trimStart(), ui)
    .replace(/@class/g, javaClass)
    .replace(/^( *)@goal$/m, (_all, indent: string) => goal.map((line) => `${indent}${comment} ${line}`).join('\n'));
  return {
    folder: `${language}-${ui}`,
    name: `${language === 'java' ? javaClass : `${two(n)}_${lesson.slug[ui]}`}.${EXTENSION[language]}`,
    source: `${comment} ${ui === 'pt' ? 'Lição' : 'Lesson'} ${n}: ${lesson.title[ui]}\n${code}`,
  };
}

export interface LessonPlace {
  language: LessonLanguage;
  index: number;
  ui: Language;
}

/** De que lição é o arquivo; undefined quando ele não é da trilha. */
export function lessonAt(file: string | undefined): LessonPlace | undefined {
  const [name, folder] = file?.split(/[\\/]/).reverse() ?? [];
  const m = /^(python|javascript|java)-(pt|en)$/.exec(folder ?? '');
  if (!m) return undefined;
  const language = m[1] as LessonLanguage;
  const ui = m[2] as Language;
  const index = lessonsOf(language).findIndex((_l, k) => lessonFile(language, k, ui).name === name);
  return index < 0 ? undefined : { language, index, ui };
}

/** O que fica guardado entre uma sessão e outra. */
export interface TrailProgress {
  /** Linguagem escolhida; sem ela, a trilha ainda não começou. */
  language?: LessonLanguage;
  /** Desafios feitos: "python/variavel". */
  done: string[];
}

export const doneKey = (language: LessonLanguage, index: number) => `${language}/${lessonsOf(language)[index].id}`;

export interface TrailView {
  total: number;
  done: number;
  /** Um por lição, na ordem: o desafio já foi feito? */
  marks: boolean[];
  /** A lição aberta no editor. */
  lesson?: { n: number; title: string; text: string; done: boolean };
  /** Com uma lição aberta, a seguinte; sem ela, a primeira que falta. */
  next?: { n: number; title: string };
}

export function trailView(progress: TrailProgress, file: string | undefined, ui: Language): TrailView {
  const place = lessonAt(file);
  const language = place?.language ?? progress.language ?? 'python';
  const lessons = lessonsOf(language);
  const isDone = (k: number) => progress.done.includes(doneKey(language, k));
  const words = place?.ui ?? ui;
  const next = place ? place.index + 1 : lessons.findIndex((_l, k) => !isDone(k));
  const marks = lessons.map((_l, k) => isDone(k));
  return {
    total: lessons.length,
    done: marks.filter(Boolean).length,
    marks,
    ...(place ? { lesson: { n: place.index + 1, title: lessons[place.index].title[words], text: lessons[place.index].text[words], done: isDone(place.index) } } : {}),
    ...(lessons[next] ? { next: { n: next + 1, title: lessons[next].title[words] } } : {}),
  };
}
