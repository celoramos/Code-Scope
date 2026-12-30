import type { Language } from '../model/messages';

/*
 * As palavras que as frases do painel usam e que ninguém nasce sabendo. Cada uma em até duas frases curtas,
 * com exemplo quando ajuda. Ficam de fora as que também são palavra comum na frase ("volta", "chamada").
 */

export interface Term {
  id: string;
  /** Como a palavra aparece nas frases. */
  words: string[];
  /** Só no tipo embaixo da caixa: numa frase, a palavra é comum ("o número de voltas"). */
  kindOnly?: true;
  text: string;
}

const pt: Term[] = [
  { id: 'variable', words: ['variável', 'variáveis'], text: 'uma caixa com nome que guarda um valor. O valor pode mudar enquanto o programa roda.' },
  { id: 'condition', words: ['condição', 'condições'], text: 'uma pergunta que só tem duas respostas, verdadeiro ou falso. Ela decide qual linha roda depois.' },
  { id: 'loop', words: ['laço', 'laços'], text: 'linhas que o programa repete. O for e o while são laços.' },
  { id: 'block', words: ['bloco', 'blocos'], text: 'as linhas que ficam dentro de um if, de um laço ou de uma função.' },
  { id: 'function', words: ['função', 'funções'], text: 'um pedaço de código com nome. Ele roda quando alguém escreve o nome com parênteses, como dobro(4).' },
  { id: 'parameter', words: ['parâmetro', 'parâmetros'], text: 'o nome que o valor entre parênteses ganha dentro da função.' },
  { id: 'return', words: ['devolveu', 'devolve'], text: 'devolver (return) é entregar o resultado a quem chamou a função. Depois disso, a função acaba.' },
  { id: 'recursion', words: ['recursão'], text: 'quando uma função chama a si mesma com um problema menor, até chegar num caso simples.' },
  { id: 'base-case', words: ['caso base'], text: 'o caso simples da recursão: a função responde sem chamar a si mesma.' },
  { id: 'list', words: ['lista', 'listas'], text: 'vários valores em ordem, com um nome só. O primeiro fica na posição 0.' },
  { id: 'array', words: ['array', 'arrays'], text: 'vários valores em ordem, com um nome só e tamanho fixo em várias linguagens. O primeiro fica na posição 0.' },
  { id: 'position', words: ['posição', 'posições', 'índice', 'índices'], text: 'o número de cada valor na lista. A contagem começa em 0: o segundo valor está na posição 1.' },
  { id: 'matrix', words: ['matriz', 'matrizes'], text: 'uma tabela, com linhas e colunas. Cada linha é uma lista.' },
  { id: 'stack', words: ['pilha', 'pilhas'], text: 'como uma pilha de pratos: o último que entra é o primeiro que sai.' },
  { id: 'queue', words: ['fila', 'filas'], text: 'como a fila do mercado: o primeiro que entra é o primeiro que sai.' },
  { id: 'dictionary', words: ['dicionário', 'dicionários'], text: 'guarda pares de chave e valor. Pela chave você acha o valor, como numa agenda.' },
  { id: 'set', words: ['conjunto', 'conjuntos'], text: 'guarda valores sem repetir nenhum.' },
  { id: 'object', words: ['objeto', 'objetos'], text: 'vários valores juntos, cada um com seu nome. Duas variáveis podem apontar para o mesmo objeto.' },
  { id: 'class', words: ['classe', 'classes'], text: 'o molde de um objeto: diz que valores ele guarda e o que ele sabe fazer.' },
  { id: 'field', words: ['campo', 'campos'], text: 'um valor que mora dentro de um objeto, como nota em aluno.nota.' },
  { id: 'module', words: ['módulo', 'módulos'], text: 'um arquivo com código pronto. O import traz esse código para o seu programa.' },
  { id: 'scope', words: ['escopo'], text: 'a parte do programa em que a variável existe. Fora dela, o nome não vale.' },
  { id: 'breakpoint', words: ['breakpoint', 'breakpoints'], text: 'a marca vermelha ao lado de uma linha. O programa para quando chega nela.' },
  { id: 'null', words: ['null', 'None', 'nil'], text: 'nenhum valor: a variável existe, mas não aponta para nada.' },
  { id: 'integer', words: ['inteiro', 'inteiros'], text: 'número sem casas decimais, como 7 ou -2.' },
  { id: 'decimal', words: ['decimal', 'decimais'], text: 'número com casas depois da vírgula. No código a vírgula vira ponto: 3.5.' },
  { id: 'number', kindOnly: true, words: ['número'], text: 'um valor para fazer contas, sem aspas. Com aspas, "10" é texto.' },
  { id: 'text', words: ['texto', 'textos'], text: 'letras entre aspas, como "Ana". Até "10" entre aspas é texto, e não número.' },
  { id: 'letter', kindOnly: true, words: ['letra'], text: 'um caractere só. Em Java e em C ele vai entre aspas simples: \'a\'.' },
  { id: 'boolean', words: ['verdadeiro ou falso'], text: 'um valor que só pode ser um dos dois. É o que uma comparação como 5 > 3 devolve.' },
  { id: 'none', kindOnly: true, words: ['vazio'], text: 'a variável existe, mas ainda não tem valor.' },
  { id: 'address', kindOnly: true, words: ['endereço'], text: 'o lugar da memória onde um valor está. &x é o lugar do x, e *p é o que está no lugar que p guarda.' },
];

const en: Term[] = [
  { id: 'variable', words: ['variable', 'variables'], text: 'a box with a name that holds a value. The value can change while the program runs.' },
  { id: 'condition', words: ['condition', 'conditions'], text: 'a question with only two answers, true or false. It decides which line runs next.' },
  { id: 'loop', words: ['loop', 'loops'], text: 'lines that the program repeats. for and while are loops.' },
  { id: 'block', words: ['block', 'blocks'], text: 'the lines inside an if, a loop or a function.' },
  { id: 'function', words: ['function', 'functions'], text: 'a piece of code with a name. It runs when someone writes the name with parentheses, like double(4).' },
  { id: 'parameter', words: ['parameter', 'parameters'], text: 'the name that the value in parentheses gets inside the function.' },
  { id: 'return', words: ['returned', 'returns'], text: 'to return is to hand the result to whoever called the function. After that, the function is over.' },
  { id: 'recursion', words: ['recursion'], text: 'when a function calls itself with a smaller problem, until it reaches a simple case.' },
  { id: 'base-case', words: ['base case'], text: 'the simple case of a recursion: the function answers without calling itself.' },
  { id: 'list', words: ['list', 'lists'], text: 'several values in order, under one name. The first one is at position 0.' },
  { id: 'array', words: ['array', 'arrays'], text: 'several values in order, under one name, with a fixed size in many languages. The first is at position 0.' },
  { id: 'position', words: ['position', 'positions', 'index', 'indexes'], text: 'the number of each value in the list. Counting starts at 0: the second value is at position 1.' },
  { id: 'matrix', words: ['matrix', 'matrices'], text: 'a table, with rows and columns. Each row is a list.' },
  { id: 'stack', words: ['stack', 'stacks'], text: 'like a pile of plates: the last one in is the first one out.' },
  { id: 'queue', words: ['queue', 'queues'], text: 'like the line at a store: the first one in is the first one out.' },
  { id: 'dictionary', words: ['dictionary', 'dictionaries'], text: 'holds pairs of key and value. The key finds the value, like in a phone book.' },
  { id: 'set', words: ['set', 'sets'], text: 'holds values without repeating any.' },
  { id: 'object', words: ['object', 'objects'], text: 'several values together, each with its own name. Two variables can point to the same object.' },
  { id: 'class', words: ['class', 'classes'], text: 'the mold of an object: it says which values it holds and what it can do.' },
  { id: 'field', words: ['field', 'fields'], text: 'a value that lives inside an object, like grade in student.grade.' },
  { id: 'module', words: ['module', 'modules'], text: 'a file with ready-made code. import brings that code into your program.' },
  { id: 'scope', words: ['scope'], text: 'the part of the program where the variable exists. Outside it, the name means nothing.' },
  { id: 'breakpoint', words: ['breakpoint', 'breakpoints'], text: 'the red mark next to a line. The program stops when it gets there.' },
  { id: 'null', words: ['null', 'None', 'nil'], text: 'no value: the variable exists, but points to nothing.' },
  { id: 'integer', words: ['whole number', 'whole numbers'], text: 'a number with no decimal places, like 7 or -2.' },
  { id: 'decimal', words: ['decimal', 'decimals'], text: 'a number with digits after the point, like 3.5.' },
  { id: 'number', kindOnly: true, words: ['number'], text: 'a value to do math with, without quotes. With quotes, "10" is text.' },
  { id: 'text', words: ['text', 'texts'], text: 'letters inside quotes, like "Ana". Even "10" inside quotes is text, not a number.' },
  { id: 'letter', kindOnly: true, words: ['letter'], text: 'a single character. In Java and C it goes in single quotes: \'a\'.' },
  { id: 'boolean', words: ['true or false'], text: 'a value that can only be one of the two. It is what a comparison like 5 > 3 gives.' },
  { id: 'none', kindOnly: true, words: ['empty'], text: 'the variable exists, but has no value yet.' },
  { id: 'address', kindOnly: true, words: ['address'], text: 'the place in memory where a value is. &x is the place of x, and *p is what is in the place that p holds.' },
];

export const GLOSSARY: Record<Language, Term[]> = { pt, en };
