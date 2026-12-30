import type { Exercise } from './annotations';
import type { Block } from './block';
import type { Command } from './command';
import type { ClassInfo } from './classes';
import type { ConditionInfo } from './condition';
import type { Detour } from './detour';
import type { Pause } from './functionAt';

/**
 * Modelo neutro de linguagem. Nada aqui conhece o Debug Adapter Protocol:
 * a camada src/debug traduz o que o adaptador manda para estes tipos, e o
 * painel só desenha estes tipos.
 */

export interface ArrayVar {
  name: string;
  /** Valores já formatados para exibição, um por posição. */
  values: string[];
  /** Tamanho real; pode ser maior que values.length se foi truncado. */
  length: number;
  /** Número da primeira posição, quando não é 0: as listas do Lua começam em 1. */
  first?: 1;
  /**
   * Sem valor, é array. "list" para coleções que crescem e encolhem (ArrayList).
   * "stack" e "queue" têm uma ordem combinada: na pilha, values[0] é o fundo e
   * o último é o topo; na fila, values[0] é a frente, quem sai primeiro.
   * "set" é um conjunto: sem posições e sem repetidos, na ordem em que o debugger mostra.
   * "deque" entra e sai pelas duas pontas; values[0] é a frente. "heap" é uma fila de
   * prioridade: values é o array por dentro, com a raiz em values[0].
   */
  kind?: 'array' | 'list' | 'stack' | 'queue' | 'text' | 'set' | 'deque' | 'heap';
  /**
   * Linhas de uma matriz (array de arrays). Cada linha se chama "nome[i]".
   * Quando existe, values guarda só um resumo de cada linha.
   */
  rows?: ArrayVar[];
  /** Posições que guardam objetos: o id do objeto em heap (null nas outras). */
  refs?: (string | null)[];
  /** Posições em que mora um struct do C: todos os campos dele, que em values não cabem. null na que ainda não foi lida. */
  fields?: (CellField[] | null)[];
  /** Identidade do objeto na memória: duas variáveis com o mesmo id são o mesmo array. */
  id?: string;
}

/** "nome" e, no struct que mora dentro do outro, "nascimento.ano". */
export interface CellField {
  name: string;
  value: string;
}

/**
 * Objeto de uma classe do aluno (Conta, No...). id identifica o objeto na
 * memória dentro do passo e, sempre que o debugger permite, entre passos.
 */
export interface HeapObject {
  id: string;
  /** Nome curto da classe: "Conta", "No". */
  type: string;
  fields: ObjectField[];
  /** O limite de objetos lidos acabou antes deste: os campos não foram lidos. */
  truncated?: boolean;
  /**
   * Expressão que alcança o objeto neste passo ("inicio.proximo"). Serve para
   * reconhecer o mesmo objeto no passo seguinte quando o debugger não mostra
   * identidade (JavaScript).
   */
  expr?: string;
  /** C e C++: a posição ou a variável em que ele mora, quando não veio do malloc nem do new: "turma[1]", "cx (main)". */
  place?: string;
}

export interface ObjectField {
  name: string;
  /** Valor como texto; para referência, o texto que o debugger mostra. */
  value: string;
  /** id do objeto apontado; null quando o campo é null/None/undefined de propósito. */
  ref?: string | null;
  /** O objeto mora no próprio campo (um struct dentro do outro), e não em outro lugar. */
  holds?: true;
  /** O campo guarda um array ou uma lista: o que há em cada posição. value só mostra as primeiras. */
  items?: Pick<ArrayVar, 'values' | 'length' | 'first' | 'kind' | 'rows' | 'fields'>;
  /** O campo guarda um dicionário. value só mostra as primeiras chaves. */
  entries?: Pick<MapVar, 'entries' | 'length'>;
  /** Num ponteiro do C que leva a um array, o endereço que ele guarda. */
  at?: string;
}

/** Variável local que guarda um objeto (ou null). */
export interface Reference {
  name: string;
  ref: string | null;
  /** O objeto mora na própria variável (struct do C e do Go): ela não aponta para ele, e um ponteiro pode apontar. */
  holds?: true;
  /** É outro nome de uma variável (Caixa &r do C++). */
  alias?: true;
}

/** Dicionário: chave e valor como o aluno escreveria. */
export interface MapVar {
  name: string;
  entries: { key: string; value: string; items?: string[] }[];
  /** Tamanho real; pode ser maior que entries.length se foi truncado. */
  length: number;
  id?: string;
  /** Variáveis que o código usa como chave para percorrer a lista guardada ali: o nó atual de um grafo. */
  walked?: string[];
}

/** Inteiro que pode apontar para uma posição: i, j, inicio, fim... */
export interface Pointer {
  name: string;
  value: number;
}

/** Qualquer outra variável simples: boolean, char, double, String. */
export interface Scalar {
  name: string;
  value: string;
  /** Uma função ou uma classe guardada na variável. */
  callable?: true;
  /** O endereço, quando o nome do lugar passa por outro ponteiro (&atual->valor): ele muda sem este mudar. */
  at?: string;
}

/** Onde fica a pilha de uma goroutine: o primeiro endereço e o primeiro depois dela, em decimal. */
export interface StackRange {
  lo: string;
  hi: string;
}

export interface Snapshot {
  /** Linha onde o programa parou: a próxima a ser executada. */
  line: number;
  file: string;
  /** Texto dessa linha no arquivo, sem espaços nas pontas, quando foi possível ler. */
  code?: string;
  arrays: ArrayVar[];
  pointers: Pointer[];
  /**
   * Variáveis que o código usa como posição (dentro de colchetes ou na conta de
   * uma delas). Quando existe, só elas viram seta; sem o código-fonte, vale o valor.
   */
  indexNames?: string[];
  scalars?: Scalar[];
  /**
   * Variáveis de um bloco de fora escondidas por uma de dentro com o mesmo
   * nome (let total dentro de um bloco esconde o total de fora).
   */
  shadowed?: Scalar[];
  /** Dicionários: HashMap, dict, objeto literal, Map. */
  maps?: MapVar[];
  /**
   * Variáveis que o programa tem e que o painel não sabe desenhar, com o tipo que o debugger dá. quiet: existe, e não há
   * o que dizer dela (a lambda do Java).
   */
  unread?: { name: string; type?: string; quiet?: true }[];
  /** Variáveis que já foram criadas e que o debugger listou sem o valor nesta parada. */
  missing?: string[];
  /** C e C++: endereços da memória que o programa já devolveu (free, delete). Um ponteiro ainda pode guardar um deles. */
  freed?: string[];
  /**
   * Quem ainda guarda um endereço que foi liberado e que o programa já deu a outra variável: depois de free(v), o malloc de w
   * pode devolver o mesmo lugar, e v continua sem valer. A chave é o nome da variável ou "id do objeto.campo".
   */
  stale?: Record<string, string>;
  /** C e C++: quantos itens cabem na memória que o programa pediu (malloc, new[]), pelo endereço. */
  blocks?: Record<string, number>;
  /** Go: os lugares por onde a pilha desta goroutine passou, o de agora por último. */
  stacks?: readonly StackRange[];
  /** Objetos das classes do aluno que as variáveis alcançam. */
  heap?: HeapObject[];
  /** Variáveis locais que apontam para objetos. */
  refs?: Reference[];
  /**
   * Chamadas em andamento só do código do aluno, da mais antiga (embaixo) até
   * a atual (no topo). Vazio quando o debugger não informa.
   */
  calls?: CallFrame[];
  /** Valor que uma função acabou de devolver, quando o debugger informa. */
  returned?: { function?: string; value: string; pending?: boolean };
  /** A condição que a linha parada vai testar, já avaliada parte por parte. */
  condition?: ConditionInfo;
  /** Onde fica o corpo do if ou do laço da linha parada. */
  block?: Block;
  /** O comando em que o programa parou, quando o debugger para em cada um da linha. */
  here?: Command;
  /** O programa parou na chave que fecha a função: dali ele só pode voltar para quem chamou. */
  ends?: true;
  /** C++: o debugger mostra outra linha, mas o programa continua nesta (detour.ts). */
  detour?: Detour;
  /** O Lua para no end de uma local function para criar a função: o nome dela. */
  makes?: string;
  /** De onde sai o break em que o programa parou. */
  breaks?: 'switch' | 'loop';
  /** O que há na pilha embaixo de calls, quando ela não coube. */
  callsBelow?: CallsBelow;
  /** Erro que um catch capturou, com a variável em que ele o guardou (o "e"), se há uma. */
  caught?: { name?: string; type: string; message?: string };
  /** O erro que trouxe o programa até aqui, quando dá para ter certeza dele (fault.ts). */
  fault?: Fault;
  /** Classes do arquivo: de quem herdam e que métodos escrevem. */
  classes?: Record<string, ClassInfo>;
  /** O programa parou por um erro que ninguém tratou. */
  exception?: ExceptionInfo;
  /** O que o programa escreveu na tela desde a parada anterior. */
  printed?: string;
  /** O programa seguiu daqui até o fim, sem parar de novo: o que ele ainda escreveu. */
  finished?: { printed?: string };
  /** Função do próprio arquivo que a linha parada chama: dá para entrar nela. */
  enters?: string;
  /** O programa parou num breakpoint: pode ter rodado muitas linhas desde o passo anterior. */
  jumped?: boolean;
  /** A pessoa pediu para sair da função (Shift+F11): o painel não viu as linhas que faltavam nela. */
  steppedOut?: true;
  /** Paradas que o painel não leu: o F10 veio antes de a leitura terminar. */
  skipped?: number;
  /** De que thread, worker ou processo é a parada, no programa que faz mais de uma coisa ao mesmo tempo. A primeira fica sem número. */
  thread?: number;
  /** Notas do professor na linha parada (comentários @note). */
  notes?: string[];
  /** Exercício declarado no arquivo (comentários @exercise e @expect). */
  exercise?: Exercise;
}

/** Uma chamada de função em andamento e as variáveis dela. */
export interface CallFrame {
  /** Nome da função, sem classe nem parâmetros: "fatorial". */
  name: string;
  line: number;
  /** Classe do objeto cujo método está rodando (Cachorro em bichos[i].falar()). */
  owner?: string;
  /** Código de fora de qualquer função (o "<module>" do Python). */
  program?: boolean;
  /**
   * Qual função é, quando o nome não basta: duas classes têm __init__, e o Java tem busca(v, x)
   * e busca(v, x, i). No código de fora das funções, o nome do arquivo.
   */
  fn?: string;
  /** O que está rodando, quando não é uma função com nome. */
  kind?: CallKind;
  /** Nomes de vars que são desta chamada, na ordem dos parâmetros: sem as variáveis de fora e, no começo dela, sem as que ainda não existem. */
  args?: string[];
  /** Parâmetros simples que o código da função nunca muda: com outro valor, a chamada é outra. */
  fixed?: string[];
  /** A função já tinha rodado um pedaço e pausado (yield, await) antes desta parada. */
  resumed?: true;
  /** Da linha dela em diante há um yield ou um await: fora da pilha, ela pode só ter pausado. */
  pauses?: Pause;
  /** O yield ou o await da linha dela. false: a palavra está lá e não é isso (num texto, numa função de dentro, no Ruby). */
  pausing?: Pause | false;
  /** A linha dela prende a thread até uma tarefa acabar (.Result, .Wait()): fora da pilha, ela continua ali. */
  holds?: true;
  /** A thread dela estava presa assim, e soltou agora. */
  held?: true;
  /** Nenhuma função espera por ela: tinha ficado marcada para rodar depois (setTimeout, then, Future). */
  later?: true;
  /** Função de uma biblioteca: só entra na pilha quando o programa para dentro dela. */
  library?: true;
  /** Quem a chamou foi uma biblioteca (o forEach, o sort), e não a função que está embaixo dela aqui. */
  callback?: true;
  /** Variáveis simples da chamada, já como texto. */
  vars: Scalar[];
}

/**
 * anonymous: arrow, lambda; class: o corpo de uma class do Python; fields e statics: os campos e
 * a parte static que a linguagem prepara sozinha; items: a conta (x for x in v) do Python.
 */
export type CallKind = 'anonymous' | 'class' | 'fields' | 'statics' | 'items';

/** Um erro no meio do caminho: a linha que falhou, aonde ele chegou e as chamadas que ele tirou da pilha neste passo. */
export interface Fault {
  /** A linha que deu erro. Sem ela, o painel não viu o programa parado lá. */
  line?: number;
  /** A função em que essa linha está, quando não é a que está rodando agora. */
  fn?: string;
  /**
   * Aonde ele chegou. check: num except que ainda vai ver se trata esse tipo de erro. with: na linha do with, que
   * fecha o que abriu antes de o erro seguir.
   */
  at?: 'catch' | 'check' | 'finally' | 'with';
  /** As chamadas que ele interrompeu, pela posição na pilha. */
  broke?: number[];
  /** As que podem ter terminado antes dele: quem falhou pode ter sido a biblioteca que as chamou. */
  maybe?: number[];
  /** Ele já estava no ar na parada anterior. */
  still?: true;
  /** O programa já estava neste finally, e o erro continua esperando ele acabar. */
  stays?: true;
}

/** Chamadas que esperam embaixo das que o painel leu: a recursão funda tem centenas. */
export interface CallsBelow {
  total: number;
  /** Sem o código de fora das funções. */
  functions: number;
  /** Quantas de cada função (pela fn, ou pelo nome). */
  same: Record<string, number>;
}

export interface ExceptionInfo {
  /** Nome curto do tipo: "ArrayIndexOutOfBoundsException", "IndexError", "TypeError". */
  type: string;
  message: string;
}
