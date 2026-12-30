import type { DapScope, DapStackFrame, DapVariable } from '../dap';
import type { Session } from '../dapCollector';
import { IDENT, literal, NAME_START } from '../../model/names';
import type { StackRange } from '../../model/snapshot';

/*
 * Todo debugger do VS Code fala o mesmo protocolo (DAP), mas cada um escreve
 * os valores do seu jeito: Java manda "int[5]@10", JavaScript "(5) [5, 1, 4]",
 * Python "[5, 1, 4]". Um adaptador de linguagem traduz esse texto para as
 * categorias que o painel entende. O coletor (dapCollector.ts) só fala com
 * esta interface; o resto do projeto nem sabe que existem linguagens.
 */

/** O que uma variável do debugger é, para o painel. */
export type VariableShape =
  /**
   * Coleção indexada a ser expandida. "list" cresce e encolhe; "array" tem tamanho
   * fixo. Sem length, o tamanho é contado pelas posições que o debugger devolver.
   * grid: matriz guardada numa fileira só, como o int[,] do C#.
   * first: no Lua, a primeira posição é a 1.
   */
  | { kind: 'sequence'; length?: number; collection: 'array' | 'list' | 'set'; id?: string; role?: CollectionRole; grid?: { rows: number; cols: number }; first?: 1 }
  /**
   * Instância de uma classe. id é a identidade na memória quando o debugger
   * mostra uma ("@12" no Java, "0x..." no Python); sem ela, o coletor compara
   * com evaluate. address é a expressão que aponta para ele, quando o objeto é um
   * valor guardado num lugar (struct do Go) e ponteiros podem apontar para esse lugar.
   * inline: struct do C guardado no lugar; dentro de um array, fica como texto na célula.
   */
  | { kind: 'object'; type: string; id?: string; address?: string; inline?: boolean }
  /** Referência vazia: null do Java, que não diz o tipo. */
  | { kind: 'null' }
  /** Dicionário: HashMap, dict, objeto literal ou Map do JavaScript. */
  | { kind: 'map'; length?: number; id?: string }
  /** Coleção vazia que o debugger não deixa expandir, mas que o aluno precisa ver nascer. */
  | { kind: 'empty-list'; collection?: 'set' | 'stack' | 'queue' }
  /** Inteiro que pode servir de índice (i, j, inicio...). */
  | { kind: 'integer'; value: number }
  /** Qualquer outro valor simples: texto, booleano, número com vírgula, caractere. */
  | { kind: 'scalar'; value: string; /** É uma função ou uma classe guardada na variável. */ callable?: true }
  /** Objetos, funções, módulos: ainda não desenhamos. */
  | { kind: 'skip' };

export interface CollectionRole {
  role: 'stack' | 'queue' | 'deque' | 'heap';
  /** O debugger entrega o topo da pilha na posição 0 (o painel inverte para o topo ficar no fim). */
  topFirst: boolean;
}

/** Coleção lida por expressões: o tamanho, e depois os itens de uma vez. */
export interface IndirectSequence {
  length: string;
  /** Expressão com os itens; com bits, com as palavras que guardam os bits. */
  items: (count: number) => string;
  /**
   * std::vector<bool> guarda um bit por item em palavras de máquina. width é
   * a expressão com o tamanho da palavra em bytes: unsigned long tem 4 no
   * Windows e 8 no Linux.
   */
  bits?: { width: string };
}

/** O lugar para onde um ponteiro aponta (C e C++). */
export interface PointedPlace {
  address: bigint;
  /** Tipo do que mora lá, escrito como em storage. "void" não diz qual é. */
  type: string;
  /** O nome que o debugger já dá ao endereço de uma global, com os bytes além do começo dela. */
  symbol?: { name: string; offset: number };
  /** Ponteiro de char: quase sempre é um texto, e só às vezes o endereço de uma letra. */
  text?: true;
}

export interface LanguageAdapter {
  /** Identificador estável, usado no log e nos testes. */
  readonly id: string;
  /** Nome para mostrar ao aluno. */
  readonly label: string;
  /** Tipos de sessão de debug (session.type) que este adaptador entende. */
  readonly debugTypes: readonly string[];
  /** Extensões de arquivo, usadas quando o tipo da sessão não é conhecido. */
  readonly extensions: readonly string[];

  /** Escopos com as variáveis locais do método ou função parada. */
  localScopes(scopes: DapScope[]): DapScope[];
  /**
   * Escopos com as variáveis de fora da função parada que o debugger já lista: Globals do
   * debugpy; Closure, Module e Script do js-debug. Delas, só entram as que a função usa.
   */
  outerScopes?(scopes: DapScope[]): DapScope[];
  /**
   * Variáveis de fora da função que o debugger não lista em escopo nenhum (static do Java e do
   * C#, global do C, var de pacote do Go): os nomes declarados no código, lidos com evaluate.
   */
  outerNames?(source: string): string[];
  /**
   * Variável criada sem dizer onde é global (Lua): no topo do programa, as que ele escreve moram num
   * escopo de fora, e não no das locais.
   */
  looseGlobals?: boolean;
  /** O texto do programa com chaves, linha por linha, para linguagens que fecham os blocos com "end" (braced.ts). */
  braced?(source: string): string;
  /** Avaliar esta parte da condição só lê, sem mudar o programa? names: as variáveis do passo. Sem isto, vale isSafe. */
  readsOnly?(part: string, names: ReadonlySet<string>): boolean;
  /** Valor que toda variável da função já tem antes de a linha que a cria rodar: nil no Ruby. */
  unborn?: string;
  /** O que o debugger escreve no lugar do valor quando não sabe achar a variável: ela existe, e o valor não vem. */
  unavailable?: string;
  shape(v: DapVariable): VariableShape;
  /** Posição de um filho de coleção ("0", "[0]"...), ou undefined se não é posição. */
  elementIndex(name: string): number | undefined;
  /** O que a resposta a uma condição quer dizer, quando não é true ou false (0 e 1 no C). */
  truth?(result: string): boolean | undefined;
  /** Como escrever uma expressão do código para este debugger, quando não é do jeito que está. */
  expression?(expression: string): string;
  /** Pergunta "este valor conta como verdadeiro?" na linguagem: bool(fila), !!(atual). */
  truthy?(expression: string): string;
  /** O debugger erra as contas da linguagem: a condição é calculada com os valores do passo, sem perguntar. */
  computes?: true;
  /** O debugger para mais de uma vez na mesma linha (nestas linhas) sem nada mudar: o painel junta as paradas num passo só. */
  repeatsStops?: true | RegExp;
  /** Os nomes que o bloco em que a linha está recebe (do |k| do Ruby): as outras variáveis dele são de fora. */
  blockParams?(lines: readonly string[], line: number): string[];
  /** Nomes que o debugger não conhece, com o que perguntar no lugar (NULL e as constantes do #define). */
  constants?(source: string): Map<string, string>;
  /** Valor de um elemento de coleção, já como o aluno escreveria no código. */
  formatElement(v: DapVariable): string;

  /**
   * Elemento que precisa ser aberto para mostrar o valor de verdade (Java mostra
   * "Character@41" dentro de coleções). Devolve como formatar o valor de dentro.
   */
  unbox?(v: DapVariable): ((inner: DapVariable) => string) | undefined;
  /**
   * Tamanho que o debugger informa num filho, quando entrega só parte da coleção
   * ("len()" no debugpy, que para em 100 filhos).
   */
  reportedSize?(children: DapVariable[]): number | undefined;
  /**
   * Valor de uma posição dentro do tamanho que o debugger não mandou. Sem isto, a posição
   * vira "?" (não foi lida). No JavaScript, é o buraco de um array esparso: vale undefined.
   */
  hole?: string;
  /**
   * Coleção que o debugger não abre sozinho, lida por expressões: o tamanho e os
   * itens (std::vector num gdb sem os pretty-printers do Python).
   */
  indirectSequence?(v: DapVariable): IndirectSequence | undefined;
  /**
   * Ponteiro que é array (o int v[] recebido pela função, o vetor de malloc), com a expressão do
   * tamanho achada no código: como ler os itens. undefined se o ponteiro não pode ser array.
   */
  pointerSequence?(v: DapVariable, length: string): IndirectSequence | undefined;
  /** Para onde o ponteiro aponta. undefined para o que não é ponteiro, para NULL, lixo e função. */
  pointsTo?(v: DapVariable): PointedPlace | undefined;
  /** O tipo do que mora na variável e, num array, as medidas: "int [2][3]" são { type: 'int', sizes: [2, 3] }. */
  storage?(v: DapVariable): { type: string; sizes: number[] };
  /**
   * Os itens que moram juntos num lugar longe da variável (std::vector): o tipo deles e as contas que dizem onde o primeiro
   * começa e onde o último acaba, uma para cada biblioteca padrão.
   */
  itemsAway?(v: DapVariable): { type: string; ends: readonly (readonly [first: string, end: string])[] } | undefined;
  /** Bytes que um valor do tipo ocupa; undefined quando depende da máquina, e aí quem diz é o programa. */
  sizeOf?(type: string): number | undefined;
  /**
   * Texto de um array de char do C num campo de struct (char nome[20]): "ana", não as vinte posições.
   */
  fieldText?(v: DapVariable): string | undefined;
  /**
   * O mesmo texto, montado pelos itens, quando o debugger mostra o campo só pelo tamanho ("[10]",
   * como o gdb real): cada item é uma letra ("97 'a'"), até a primeira '\000'.
   */
  fieldTextFromItems?(v: DapVariable, items: DapVariable[]): string | undefined;
  /**
   * Objeto de uma classe de biblioteca (não do aluno) com texto legível: o Optional do Java pelo
   * toString, o Decimal do Python pelo repr. Sem isto, a variável ficava de fora.
   */
  libraryText?(v: DapVariable, children: () => Promise<DapVariable[]>): Promise<string | undefined>;
  /** Expressão com o texto de um valor que o debugger não mostra (std::string sem pretty-printers). */
  indirectText?(v: DapVariable): string | undefined;
  /** Pilha ou fila, pelo uso no código-fonte. */
  collectionRole?(source: string, name: string): CollectionRole | undefined;
  /**
   * Variável que o debugger cria com o valor que uma função acabou de devolver
   * ("Return value" no js-debug, "(return) f" no debugpy). Não é variável do aluno.
   */
  returnValue?(v: DapVariable): ReturnedValue | undefined;

  /**
   * Ponteiro para um número, um texto, uma lista ou um map (*int, *[]int): o tipo do que está lá. O valor não diz o endereço,
   * e quem diz é addressExpr. undefined para o que não é ponteiro, para nil e para struct.
   */
  pointerTo?(v: DapVariable): string | undefined;
  /** A pergunta que dá o endereço que um ponteiro guarda ("p", "&x"), quando o debugger mostra só o que está lá (Go). */
  addressExpr?(pointer: string): string;
  /** O ponteiro para um endereço, escrito como o debugger o aceita em qualquer chamada. type é o tipo do ponteiro. */
  pointerAt?(type: string, address: string): string;
  /** Onde a pilha está agora, na linguagem em que ela muda de lugar quando cresce (Go): a pergunta e a leitura da resposta. */
  movingStack?: { ask: string; read(answer: string): StackRange | undefined };
  /** O tipo de cada item de um array ou de uma lista ("[]int" → "int"), para procurar neles o lugar de um ponteiro. */
  itemType?(v: DapVariable): string | undefined;
  /** Único filho de um ponteiro que é o objeto apontado (Go); os campos estão dentro dele. */
  pointee?(fields: DapVariable[]): DapVariable | undefined;
  /** Campos de um objeto, sem o que o debugger acrescenta ("special variables", "[[Prototype]]"). */
  objectFields?(fields: DapVariable[]): DapVariable[];
  /**
   * A classe que o new criou, quando a variável é um ponteiro para a de cima (Animal *a = new Cachorro()): a pergunta que
   * diz qual é, e como ler a resposta.
   */
  realClass?: { ask: (expression: string) => string; read: (answer: string) => string | undefined };
  /** A classe de cima, quando o filho é a parte do objeto que vem dela, com os campos dentro: "Animal (base)" no gdb. */
  baseClass?(field: DapVariable): string | undefined;
  /** Valor vazio num campo de objeto: null, None, undefined. */
  isNull?(v: DapVariable): boolean;
  /**
   * Expressão que diz se a e b são o mesmo objeto ("a === b", "a is b"). Só
   * para debuggers que não mostram a identidade no valor.
   */
  identityExpr?(a: string, b: string): string;
  /** Como identityExpr, para arrays, quando a regra é outra. */
  sameArrayExpr?(a: string, b: string): string;
  /**
   * Uma entrada de dicionário a partir de um filho do dicionário; undefined
   * para o que não é entrada ("len()", "[[Prototype]]"...).
   */
  mapEntry?(child: DapVariable): MapEntry | undefined;
  /**
   * Variável que guarda um erro capturado (o "e" do catch). messageField:
   * campo do objeto que tem a mensagem, quando ela não vem no próprio valor.
   * messageCall: o que perguntar ao programa quando nem o campo tem.
   */
  caughtError?(v: DapVariable): { type: string; message?: string; messageField?: string; messageCall?: string } | undefined;
  /** Variável que o debugger inventa com o erro em andamento, e que não é do aluno ("$exception"). */
  thrownName?: string;
  /**
   * Arruma a resposta de "variables" antes de qualquer leitura: o debugger do
   * C# põe o tipo no nome ("i [int]") e acrescenta filhos que não são do
   * programa ("Raw View").
   */
  normalize?(vars: DapVariable[]): DapVariable[];
  /**
   * Sessão que responde as mesmas requisições com as variáveis já traduzidas, para as linguagens em
   * que o texto do valor não basta (translated.ts). lines: o texto do arquivo parado.
   */
  translate?(session: Session, lines: readonly string[]): Session;
  /**
   * Quadros da pilha com o nome que as outras linguagens usam ("{main}" do PHP vira "<module>") e com os da
   * biblioteca marcados (asLibrary), quando o debugger não marca.
   */
  frames?(frames: DapStackFrame[]): DapStackFrame[];
  /** O que separa o enum da constante no código: Cor.AZUL (o padrão) ou Cor::Azul. */
  enumSeparator?: string;
  /** Atribuir um array copia os itens: dois arrays iguais nunca são o mesmo (PHP). */
  arraysAreValues?: boolean;
  /** Lista e dicionário nascem iguais ([] no PHP, {} no Lua): o código usa este vazio com chave de texto? */
  emptyIsMap?(source: string, name: string): boolean;
  /** A variável que o painel não sabe desenhar entra no aviso do passo, em vez de sumir sem dizer nada. */
  saysUnread?: boolean;
  /**
   * Filho de um conjunto que é item (o resto é "len()", "[[Prototype]]"...),
   * para debuggers que não numeram os itens: a ordem em que vêm vira a posição.
   */
  setItem?(child: DapVariable): boolean;
  /**
   * Item de conjunto ou entrada de dicionário que o debugger embrulha num objeto, com o item de
   * verdade no filho "value": o texto de fora ("Array(2)", "No") não diz o que ele guarda.
   */
  wrappedItem?(child: DapVariable): boolean;
  /** Filho que não é variável: um grupo delas (o debugpy põe as funções em "function variables"). */
  variableGroup?(v: DapVariable): boolean;
  /** A variável é a própria função ou classe, com o nome dela, e não um valor guardado. */
  isOwnName?(v: DapVariable): boolean;
  /** Objeto que é só a embalagem de uma lista (queue.Queue): os campos em que ela pode estar e o que ela é. */
  heldList?(v: DapVariable): { fields: string[]; role: 'queue' | 'stack' | 'heap' } | undefined;
}

/** O valor dentro de um embrulho: a variável "lazy" o devolve como único filho; o objeto comum, no campo "value". */
export const boxedField = (fields: readonly DapVariable[]): DapVariable | undefined => fields.find((f) => f.name === 'value') ?? (fields.length === 1 ? fields[0] : undefined);

/** Quadro de uma biblioteca, e não do programa do aluno, marcado como o js-debug e o Dart já mandam. */
export const asLibrary = (f: DapStackFrame): DapStackFrame => ({ ...f, source: { ...f.source, presentationHint: 'deemphasize' } });

export interface MapEntry {
  key: string;
  value: string;
}

/**
 * Separa "chave:valor" no primeiro ":" fora de aspas. O Java mostra a
 * entrada de um HashMap assim: '"sol":"1"'.
 */
export function splitEntry(text: string): MapEntry | undefined {
  const sides = entrySides(text);
  return sides && { key: sides[0], value: unquoteSimple(sides[1]) };
}

/** Os dois lados de uma entrada, como o debugger escreveu. */
export function entrySides(text: string): [key: string, value: string] | undefined {
  let quote: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ':' || (ch === '=' && text[i + 1] === '>')) {
      return [text.slice(0, i).trim(), text.slice(ch === ':' ? i + 1 : i + 2).trim()];
    }
  }
  return undefined;
}

/** '"1"' vira 1: o Java põe aspas até em números dentro de um mapa. */
function unquoteSimple(value: string): string {
  const m = /^"(-?\d+(?:\.\d+)?|true|false)"$/.exec(value);
  return m ? m[1] : value;
}

export { IDENT };

/** Classes declaradas no arquivo: só objetos delas são desenhados. */
export function declaredClasses(source: string): Set<string> {
  // class (Java, JavaScript, Python, C#, C++), struct (C, C++, C#) e record (C#, Java; no C#, também record struct).
  const declared = [...source.matchAll(new RegExp(`\\b(?:class|struct|record(?:\\s+(?:class|struct)\\b)?)\\s+(${IDENT})`, 'gu'))].map((m) => m[1]);
  // Em Go o nome vem antes: type No struct, type Pilha[T any] struct.
  const go = [...source.matchAll(new RegExp(`\\btype\\s+(${IDENT})(?:\\[[^\\]]*\\])?\\s+struct\\b`, 'gu'))].map((m) => m[1]);
  // C: o nome que o programa usa é o do typedef ("typedef struct no {...} No, *Lista;" e "typedef struct no No;").
  const typedefBody = [...source.matchAll(new RegExp(`\\btypedef\\s+(?:struct|union)\\s*(?:${IDENT}\\s*)?\\{[^{}]*(?:\\{[^{}]*\\}[^{}]*)*\\}\\s*(${IDENT})\\s*[,;]`, 'gu'))].map((m) => m[1]);
  const typedefTag = [...source.matchAll(new RegExp(`\\btypedef\\s+(?:struct|union)\\s+${IDENT}\\s+(${IDENT})\\s*[,;]`, 'gu'))].map((m) => m[1]);
  // JavaScript: const No = class { } e a função construtora, que só é classe porque alguém a usa com new.
  const assigned = [...source.matchAll(new RegExp(`(${IDENT})\\s*[=:]\\s*class\\b`, 'gu'))].map((m) => m[1]);
  const built = new Set([...source.matchAll(new RegExp(`\\bnew\\s+(${IDENT})`, 'gu'))].map((m) => m[1]));
  const functions = [...source.matchAll(new RegExp(`\\bfunction\\s+(${IDENT})|(${IDENT})\\s*=\\s*function\\b`, 'gu'))].map((m) => m[1] ?? m[2]).filter((name) => built.has(name));
  // Lua: a tabela que ganha métodos ("function Conta:depositar(v)") é a classe.
  const lua = [...source.matchAll(new RegExp(`\\bfunction\\s+(${IDENT})[.:]${IDENT}\\s*\\(`, 'gu'))].map((m) => m[1]);
  // Ruby: Ponto = Struct.new(:x, :y), Ponto = Data.define(:x) e Erro = Class.new(StandardError).
  const ruby = [...source.matchAll(new RegExp(`^[ \\t]*(${IDENT})\\s*=\\s*(?:Struct|Class)\\.new\\b|^[ \\t]*(${IDENT})\\s*=\\s*Data\\.define\\b`, 'gmu'))].map((m) => m[1] ?? m[2]);
  // Python: Aluno = namedtuple("Aluno", ...) e Aluno = NamedTuple("Aluno", ...) também são classes do aluno.
  const named = [...source.matchAll(new RegExp(`^[ \\t]*(${IDENT})\\s*=\\s*(?:collections\\.|typing\\.)?(?:namedtuple|NamedTuple)\\s*\\(`, 'gmu'))].map((m) => m[1]);
  return new Set([...declared, ...go, ...typedefBody, ...typedefTag, ...assigned, ...functions, ...lua, ...ruby, ...named]);
}

/** Enums declarados no arquivo (Java: enum Cor): o valor é a constante, não um objeto. */
export function declaredEnums(source: string): Set<string> {
  return new Set([...source.matchAll(new RegExp(`\\benum\\s+(?:class\\s+)?(${IDENT})`, 'gu'))].map((m) => m[1]));
}

export interface ReturnedValue {
  /** Função que devolveu, quando o debugger diz. */
  function?: string;
  /**
   * true: o valor é o que a função parada está para devolver (js-debug).
   * false: uma função que já terminou devolveu este valor (debugpy).
   */
  pending?: boolean;
  value: string;
}

/** "3" ou "[3]" vira 3. Serve para a maioria dos debuggers. */
export function numericIndex(name: string): number | undefined {
  const m = /^\[?(\d+)\]?$/.exec(name);
  return m ? Number(m[1]) : undefined;
}

/** Grupo de paginação "[0..99]" ou "0..99" que alguns debuggers criam para coleções grandes. */
export function isRangeGroup(name: string): boolean {
  return /^\[?(\d+)\s*\.\.\s*(\d+)\]?$/.test(name);
}

/**
 * Texto que é um inteiro, como "-3" ou "42". Acima de 2^53 o número do JavaScript perde dígitos
 * (fib(80) = 23416728348467685 virava ...684, e 25! virava 1.55e+25): esse fica como texto, igual veio.
 */
export function asInteger(text: string): number | undefined {
  if (!/^-?\d+$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : undefined;
}

/** Inteiro grande demais para virar número sem perder dígitos: o texto exato. */
export function bigIntegerText(text: string): string | undefined {
  return /^-?\d+$/.test(text) && asInteger(text) === undefined ? text : undefined;
}

export interface MethodCall {
  method: string;
  /** Argumentos como estão no código, sem espaços nas pontas ("" quando não há). */
  args: string;
}

/**
 * Métodos chamados numa variável em todo o arquivo: "pilha.push(x)" vira
 * { method: "push", args: "x" }. Base das regras de pilha e fila de cada linguagem.
 */
export function methodsCalledOn(source: string, name: string): MethodCall[] {
  const n = literal(name);
  // Até o primeiro ")": basta para separar pop() de pop(0) e não perde push(s.charAt(i)).
  return [...source.matchAll(new RegExp(`${NAME_START}${n}\\s*\\.\\s*(\\w+)\\s*\\(([^)]*)`, 'gu'))].map((m) => ({
    method: m[1],
    args: m[2].trim(),
  }));
}
