/**
 * As frases do modo iniciante em cada idioma. A lógica de qual frase usar
 * fica em explain.ts, flow.ts e frame.ts; aqui só o texto, lado a lado, para
 * quem traduz ver as duas versões juntas.
 */

export type Language = 'pt' | 'en';

import type { Structure } from './diff';
import type { CallKind } from './snapshot';

export type CollectionKind = 'list' | 'stack' | 'queue' | 'deque' | 'heap';

/** Quem continua quando uma chamada termina, com o nome quando ele ajuda. undefined: ninguém continua de onde parou. */
type Back = { to?: string } | undefined;

/** A palavra que trata um erro em cada linguagem. */
export type CatchWord = 'catch' | 'except' | 'rescue';

export type ErrorKindName = 'index' | 'null' | 'zero' | 'key' | 'format' | 'recursion' | 'name' | 'type' | 'other';

export interface Messages {
  /** F5 entre breakpoints: o painel não viu as linhas do meio. */
  jumped(line: number): string;
  /** F10 mais rápido que a leitura: passos ficaram de fora do histórico. */
  skipped(steps: number): string;
  /** O debugger parou em outra thread, goroutine, worker ou processo. */
  elsewhere: string;
  /** Nível detalhado: a linha que rodou e a próxima. */
  detailLines(executed: number | undefined, next: number): string;
  /** Nível detalhado: chamadas em andamento. */
  detailDepth(depth: number): string;
  /** Heap de prioridade: quem entrou e quem ficou na raiz. */
  priorityIn(array: string, value: string, root: string): string;
  priorityManyIn(array: string, values: string[], root: string): string;
  /** Heap de prioridade: quem saiu e quem ficou na raiz (undefined se esvaziou). */
  priorityOut(array: string, value: string, root: string | undefined): string;
  /** Primeira parada: a linha que ainda vai rodar e as variáveis que já existem. */
  /** Sem names, o painel não conseguiu ler o passo: não diz que o programa não tem variáveis. */
  firstStop(line: number, names?: string[]): string;
  firstStep(description: string): string;
  nothingChanged: string;
  /** Variáveis que o painel não sabe desenhar. */
  unread(names: string[]): string;
  nothingChangedShown(names: string[]): string;
  /** O painel só mostra os primeiros itens. Sem shown, não dá para dizer quantos: só uma parte. */
  nothingChangedPart(name: string, shown?: number, of?: 'rows' | 'eachRow'): string;
  nothingChangedObjects(shown: number): string;
  valueMissing(names: string[]): string;
  /* O que a linha fez, quando nenhuma variável mudou. */
  ranFunction(name: string): string;
  /** creates: como se cria um objeto dela, new Conta(...) ou Conta(...); sem ele, de um Enum ou de uma classe abstrata. */
  ranClass(name: string, creates?: string): string;
  /** O Python roda o corpo da classe ao montá-la. */
  ranClassBody(name: string): string;
  ranDecorator(name: string): string;
  ranImport(modules: string[]): string;
  ranImportNames(names: string[], module: string): string;
  ranPass(code: string): string;
  ranTry: string;
  /** back: há quem chamou esperando por ela. */
  ranReturn(back: boolean): string;
  ranYield: string;
  ranStrict: string;
  ranAnnotation(name: string, type: string): string;
  /** O último passo: o programa não parou mais. */
  finished(line: number): string;
  ranPrint: string;
  printed(text: string): string;
  /** Número lido do teclado como texto, e o que o transforma em número. */
  typedNumber(value: string, toNumber: string): string;
  ranCall(name: string): string;
  ranAwait(name: string): string;
  ranBuilding: string;
  ranSameItems(name: string): string;
  /** O debugger parou de novo no mesmo comando. */
  ranPart(line: number): string;
  /** Sem o texto da lista, quando ele é comprido demais. */
  ranForEach(items: string | undefined, keys: boolean): string;
  /** A chamada da linha já tinha terminado num passo anterior. */
  ranRest(line: number): string;
  /** C++: o debugger passou pelo } da função no meio de um comando. */
  detour(line: number): string;
  /** O comando que parou no meio terminou, e o que ele mudou já foi contado. */
  lineDone(line: number): string;
  /** C++: a função já acabou, e o que falta é destruir o que ela criou. */
  leaving: string;
  ranSame(name: string, value: string): string;
  /** Do valor só se sabe a classe: pode ser outro objeto igual. */
  ranReceived(name: string, value: string): string;
  ranSwapSelf(place: string): string;
  ranSwapEqual(a: string, b: string, value: string): string;

  set(array: string, index: number, from: string, to: string): string;
  swap(array: string, a: number, b: number): string;
  /** Troca feita com uma variável auxiliar, em dois passos. */
  swapTwoSteps(array: string, a: number, b: number): string;

  collectionCreated(kind: CollectionKind, array: string, length: number): string;
  /** Conjunto: sem posição e sem repetidos. */
  setCreated(array: string, length: number): string;
  describeSet(array: string, length: number): string;
  setAdded(array: string, value: string): string;
  setRemoved(array: string, value: string): string;
  /** add de um valor que já estava: o conjunto não muda. */
  setAlreadyHad(array: string, value: string): string;
  matrixCreated(array: string, rows: number, cols: number): string;
  /** Lista de listas de tamanhos diferentes: não há um número de colunas para dizer. */
  nestedCreated(kind: 'list' | 'array', name: string, n: number): string;
  arrayCreated(array: string, length: number): string;
  arrayRemoved(array: string): string;
  arrayResized(array: string, from: number, to: number): string;
  /** O nome aponta para outra lista: a de antes não mudou. */
  replaced(kind: Structure | 'map', name: string, items: string): string;

  pushed(array: string, value: string): string;
  enqueued(array: string, value: string): string;
  insertedShifting(array: string, value: string, index: number): string;
  insertedAtEnd(array: string, value: string, index: number): string;
  popped(array: string, value: string): string;
  dequeued(array: string, value: string): string;
  removedShifting(array: string, value: string, index: number): string;
  removedFromEnd(array: string, value: string, index: number): string;
  /** Bloco de itens de uma vez (addAll, extend, splice). */
  insertedManyAtEnd(array: string, values: string[], index: number): string;
  insertedManyShifting(array: string, values: string[], index: number): string;
  removedManyFromEnd(array: string, values: string[]): string;
  removedManyShifting(array: string, values: string[], index: number): string;

  variableCreated(name: string, value: string | number): string;
  variableGone(name: string): string;
  variableChanged(name: string, from: string | number, to: string | number): string;
  /** A linha escreveu por um ponteiro do C: a frase da mudança e a razão dela. */
  throughPointer(change: string, pointer: string, place: string): string;
  /** O free e o delete do C. still: estes ponteiros continuam com o endereço do que foi liberado. */
  memoryFreed(pointers: string[], still: boolean): string;
  pointerForward(name: string, from: number, to: number): string;
  pointerBack(name: string, from: number, to: number): string;
  pointerRestarted(name: string): string;

  /** "numeros tem 5 posições", usado no primeiro passo. */
  describeArray(array: string, length: number): string;
  describeMatrix(array: string, rows: number, cols: number): string;
  describeNested(kind: 'list' | 'array', name: string, n: number): string;
  describeCollection(kind: CollectionKind, array: string, length: number): string;

  flowBreak: string;
  flowBreakSwitch: string;
  /** Para onde o switch foi. */
  flowSwitch(value: string, line: number): string;
  flowMatch(value: string): string;
  /** O case de um match: entrou nele, foi para o próximo ou saiu do match. */
  flowCase(line: number, went: 'in' | 'next' | 'out'): string;
  flowLoopEnd(line: number): string;
  flowIfTrue(line: number): string;
  flowIfFalse(line: number): string;
  flowLoopEnter(line: number): string;
  flowLoopExit(line: number): string;
  /** again: a condição do until ainda é falsa, e o corpo roda. */
  flowUntil(line: number, again: boolean): string;
  flowUnless(line: number, entered: boolean): string;

  peekStack(array: string, value: string): string;
  peekQueue(array: string, value: string): string;

  errorTitle(type: string): string;
  /** arr[expr] pediu uma posição que não existe; last é a última que existe. */
  /** start: a primeira posição da linguagem, 0 ou 1. */
  errorIndex(array: string, expr: string, index: number, last: number, start: number): string;
  errorIndexEmpty(array: string, expr: string, index: number): string;
  errorIndexTip(length: number): string;
  /** A posição inexistente vira undefined, nil ou null, e o erro vem ao usar esse valor. */
  errorUndefinedFromIndex(array: string, index: number, language: string, empty: string): string;
  errorKind(kind: ErrorKindName, message: string): string;
  handledTitle(type: string): string;
  /**
   * name: a variável que guardou o erro. Um catch pode não dar nome a ele. Sem line, aqui e abaixo, o painel não viu a
   * linha que falhou. O erro que veio de outra função traz as duas: fn, onde ele começou, e home, onde ficou.
   */
  handledJump(line: number | undefined, name: string | undefined, word: CatchWord, fn?: string, home?: string): string;
  /** O erro na própria função. */
  faultHere(line: number | undefined, inTry: boolean, fn?: string): string;
  /** home, aqui e abaixo: a função a que o erro chegou, quando ele veio de outra. Vazio: ela não tem nome. */
  faultCaught(word: CatchWord, home: string | undefined): string;
  faultChecks(word: CatchWord, line: number, home: string | undefined): string;
  /** O except da linha before não era para este erro. */
  faultRefused(word: CatchWord, before: number): string;
  faultChecksNext(line: number): string;
  faultFinally(home: string | undefined): string;
  faultWith(home: string | undefined): string;

  /** vars já vem como "n = 3, i = 0". */
  /** name undefined, aqui e abaixo: a função não tem nome (arrow, lambda). */
  /** who: quem espera por ela. scheduled: ninguém, porque ela tinha ficado marcada para rodar depois. */
  callEntered(name: string | undefined, vars: string, who: 'caller' | 'nobody' | 'scheduled'): string;
  callRecursive(name: string, vars: string, copies: number): string;
  /** A recursão passou por outra função: by chamou name, que já estava na pilha. */
  callRecursiveVia(name: string, by: string, vars: string, copies: number): string;
  callReturned(name: string | undefined, value: string | undefined, back: Back): string;
  /** O painel não viu as linhas do meio: ela terminou ou só pausou. */
  callUnsure(name: string | undefined, by: 'yield' | 'await', back: Back): string;
  /** A chamada acabou e a mesma função foi chamada de novo, no mesmo lugar (o callback do map). */
  callAgain(name: string | undefined, value: string | undefined, vars: string): string;
  /** A função pausou num yield ou num await, sem terminar. */
  callPaused(name: string | undefined, by: 'yield' | 'await'): string;
  /** A thread dela ficou presa na linha, esperando uma tarefa acabar (.Result, .Wait()). */
  callHeld(name: string | undefined, line: number): string;
  callSwitched(name: string | undefined, by: 'yield' | 'await', vars: string): string;
  /** O programa passou para outra chamada da mesma função, que já tinha começado. */
  callOther(name: string | undefined, vars: string): string;
  /** As que esperavam, num await, pela que acabou de pausar. Muitas viram uma contagem. */
  callsWaited(who: (string | undefined)[] | number): string;
  callResumed(name: string | undefined, vars: string): string;
  /** Muitas chamadas entraram ou saíram num passo só. */
  callsStarted(count: number, top: string | undefined, vars: string): string;
  callsEnded(count: number, back: boolean): string;
  /** O erro tirou a chamada da pilha antes do fim dela. still: ele já tinha passado por outra. */
  callBroken(part: string, line: number | undefined, still: boolean): string;
  /** As que esperavam pela que o erro interrompeu. */
  callsBrokenToo(names: (string | undefined)[]): string;
  callsBroken(count: number, line: number | undefined, still: boolean): string;
  /** O painel não sabe se elas terminaram antes do erro. */
  callsMaybeBroken(who: (string | undefined)[] | number): string;
  /** O que estava rodando, no meio de uma frase. */
  callPart(name: string | undefined, what: CallKind | 'module' | undefined, owner: string | undefined): string;
  classBodyEntered(name: string): string;
  classBodyEnded(name: string): string;
  /** Os campos ou a parte static que a classe prepara sozinha. */
  classSetupEntered(what: 'fields' | 'statics', owner: string | undefined): string;
  classSetupEnded(what: 'fields' | 'statics', owner: string | undefined): string;
  itemsEntered: string;
  itemsEnded: string;
  moduleEntered(file: string): string;
  /** Um arquivo que ninguém importou agora: o que começou o programa, depois dos módulos dele. */
  moduleRuns(file: string): string;
  modulePaused(file: string): string;
  moduleHeld(file: string, line: number): string;
  moduleResumed(file: string): string;
  moduleEnded(file: string, back: boolean): string;
  /** A função parada chegou ao return e já sabe o que vai devolver. back: há quem chamou esperando por ela. */
  callReturning(name: string | undefined, value: string, back: boolean): string;
  /** Uma função que já tinha pausado num await chegou ao fim: o valor não volta por quem chamou. */
  asyncEnding(name: string | undefined): string;
  /** A função acabou sem um return: o Ruby devolve o valor da última linha. */
  callEnding(name: string, value: string): string;
  /** Uma chamada inteira aconteceu dentro do passo (F10 por cima dela). */
  callGaveBack(name: string, value: string): string;
  callPolymorphic(method: string, owner: string, base: string): string;
  callInherited(method: string, owner: string, from: string): string;

  /** "o objeto Conta ('Ana')": value é o primeiro campo simples. */
  objectLabel(type: string, value: string): string;
  newObjectLabel(type: string, value: string): string;
  /** Nó de lista ligada ou árvore: o valor basta. */
  nodeLabel(value: string): string;
  newNodeLabel(value: string): string;
  objectCreated(type: string, name: string, value?: string): string;
  objectHeld(type: string, name: string, value?: string): string;
  refPointsTo(name: string, label: string): string;
  refAlias(name: string, other: string): string;
  /** A referência do C++ (Aluno &a = turma[0]): não aponta, é a mesma variável. */
  refOtherName(name: string, other: string): string;
  refNull(name: string): string;
  fieldChanged(path: string, from: string, to: string): string;
  /** as: o valor, o objeto apontado, ou null quando nasce sem apontar para nada. */
  fieldCreated(path: string, as: { value: string } | { label: string } | null): string;
  fieldRemoved(path: string): string;
  fieldPointsTo(path: string, label: string): string;
  fieldNull(path: string): string;
  arrayAlias(first: string, other: string): string;

  graphVisited(node: string, visited: number, total: number): string;
  graphCurrent(node: string): string;
  intDivision(a: number, b: number, result: number, exact: string): string;
  floorDivision(a: number, b: number, result: number, exact: string): string;
  floatPrecision(name: string, value: string): string;
  overflow(name: string, from: number, to: number): string;
  shadowStarted(name: string, inner: string, outer: string): string;
  shadowEnded(name: string, value: string): string;
  shadowField(name: string, owner: string): string;
  rangeNarrowed(array: string, from: number, to: number, dropped: number): string;
  rangeEmpty(array: string): string;
  /** keyword: if, elif, unless, while, until, for. */
  /** first: o laço está começando, nenhuma volta rodou. */
  conditionResult(keyword: string, line: number, result: boolean, first?: boolean): string;
  /** No for, o começo (int i = 0) ou o passo (i++) rodam antes de a condição ser testada. */
  forAhead(phase: 'start' | 'step', code: string, vars: { name: string; value: string }[]): string;
  /** A parte que decidiu sozinha: as seguintes nem rodam. */
  shortCircuit(part: string, value: boolean): string;
  /** if (x = 2): roda sem erro, mas guarda em vez de comparar. */
  storesInCondition(name: string, value: string, equals: string): string;
  textCreated(name: string, letters: number): string;
  textAppend(name: string, letter: string, middle: boolean): string;
  textChanged(name: string, letters: number): string;
  mapCreated(name: string, length: number): string;
  describeMap(name: string, length: number): string;
  mapPutNew(name: string, key: string, value: string): string;
  mapUpdated(name: string, key: string, from: string, to: string): string;
  mapRemoved(name: string, key: string): string;
  /** == (ou is) deu "não é o mesmo" com dois lados iguais por dentro. fix: como perguntar pelo conteúdo. */
  identityTrap(expr: string, result: boolean, a: string, b: string, fix?: string): string;
  /** == entre textos iguais no Java deu verdadeiro por causa dos literais reaproveitados. */
  stringPool(expr: string, a: string, b: string): string;
  identitySame(expr: string, a: string, b: string): string;
  /** equals (ou ==) pelo conteúdo deu verdadeiro com dois objetos diferentes. */
  contentEqual(expr: string, a: string, b: string, identityExpr: string): string;
  /** A classe não escreveu equals (ou __eq__): o herdado só compara identidade. lang: java, csharp ou python. */
  equalsNotWritten(expr: string, cls: string, lang: string): string;
  arrayEqualsIsIdentity(expr: string, a: string, b: string, lang: string): string;
  /** s.trim() sozinho na linha: o texto novo se perdeu. fix: a linha que guarda o novo. */
  discardedText(name: string, call: string, value: string, fix: string): string;
  discardedList(name: string, call: string, fix: string): string;
  /** x.sort(): a própria lista mudou. other: outro nome para a mesma lista. */
  inPlace(name: string, call: string, other?: string): string;
  newCopy(target: string, source: string, expr: string): string;
  newText(target: string, source: string, expr: string, value: string): string;
}

/** O método que compara conteúdo em cada linguagem. */
const eqName = (lang: string) => (lang === 'csharp' ? 'Equals' : lang === 'python' ? '__eq__' : 'equals');

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const ptNoun = { list: 'lista', stack: 'pilha', queue: 'fila', deque: 'deque', heap: 'fila de prioridade' };
const ptPositions = (n: number) => count(n, 'posição', 'posições');
const ptItems = (n: number) => count(n, 'item', 'itens');
/** "a, b e c"; listas longas cortam no quinto item. */
const ptList = (vs: string[]) => joinList(vs, 'e', 'mais');
const enList = (vs: string[]) => joinList(vs, 'and', 'more');
function joinList(vs: string[], and: string, more: string): string {
  if (vs.length > 5) return `${vs.slice(0, 4).join(', ')} ${and} ${vs.length - 4} ${more}`;
  return vs.length < 2 ? vs.join('') : `${vs.slice(0, -1).join(', ')} ${and} ${vs[vs.length - 1]}`;
}
const ptBack = (back: Back) => (back ? ` ${back.to ? `A chamada de ${back.to}` : 'Quem chamou'} continua de onde parou.` : '');
const enBack = (back: Back) => (back ? ` ${back.to ? `The call of ${back.to}` : 'The caller'} continues where it stopped.` : '');
/** Aonde o erro chegou, com a palavra função: "chegou a guardar" e "o catch de tentar" parecem verbos. Vazio: a função não tem nome. */
const ptTo = (home: string | undefined) => (home ? `à função ${home}` : 'a quem chamou');
const ptOf = (home: string | undefined) => (home ? `da função ${home}` : 'de quem chamou');
const enHome = (home: string | undefined) => (home ? `the function ${home}` : 'the caller');
const ptSize = (rows: number, cols: number) => `${count(rows, 'linha', 'linhas')} e ${count(cols, 'coluna', 'colunas')}`;

const ptOther: Record<Structure | 'map', string> = {
  array: 'outro array',
  list: 'outra lista',
  stack: 'outra pilha',
  queue: 'outra fila',
  deque: 'outro deque',
  heap: 'outra fila de prioridade',
  matrix: 'outra matriz',
  set: 'outro conjunto',
  text: 'outro texto',
  map: 'outro dicionário',
};

const pt: Messages = {
  jumped: (line) => `O programa correu até o breakpoint da linha ${line}. O que aparece abaixo é tudo que mudou desde a parada anterior, de uma vez.`,
  skipped: (steps) =>
    `O passo veio antes de o painel terminar de ler, e ${steps === 1 ? '1 passo ficou' : `${steps} passos ficaram`} de fora. O que aparece abaixo é tudo que mudou desde o último passo lido, de uma vez.`,
  elsewhere: 'Este passo é de outra parte do programa, que roda ao mesmo tempo que a do passo anterior: outra thread ou outro processo.',
  detailLines: (executed, next) => (executed === undefined ? `linha ${next}` : `linha ${executed} → ${next}`),
  detailDepth: (depth) => `${depth} chamadas em andamento`,
  priorityIn: (arr, v, root) => `${v} entrou em ${arr}. Quem sai primeiro agora é ${root}, na raiz.`,
  priorityManyIn: (arr, vs, root) => `${ptList(vs)} entraram em ${arr}. Quem sai primeiro agora é ${root}, na raiz.`,
  priorityOut: (arr, v, root) => (root === undefined ? `${v} saiu de ${arr}, que ficou vazia.` : `${v} saiu de ${arr}. A nova raiz é ${root}.`),
  firstStop: (line, names) =>
    `O programa parou antes da linha ${line}, que ainda não rodou.${!names ? '' : names.length === 0 ? ' Nenhuma variável foi criada até aqui.' : names.length === 1 ? ` Até aqui existe a variável ${names[0]}.` : ` Até aqui existem as variáveis ${ptList(names)}.`}`,
  firstStep: (d) => `Primeiro passo: ${d}.`,
  nothingChanged: 'Nada mudou neste passo.',
  unread: (names) => `O painel ainda não sabe desenhar ${ptList(names)}. O valor está em Variáveis, no painel de execução do VS Code.`,
  nothingChangedShown: (names) => `Nada mudou no que o painel mostra. Ele ainda não sabe desenhar ${ptList(names)}.`,
  nothingChangedPart: (name, shown, of) => {
    const from = of === 'eachRow' ? `cada linha de ${name}` : name;
    const [one, many] = of === 'rows' ? ['a primeira linha', `as ${shown} primeiras linhas`] : ['o primeiro item', `os ${shown} primeiros itens`];
    return `Nada mudou no que o painel mostra: de ${from}, só ${shown === undefined ? 'aparece uma parte' : shown === 1 ? `aparece ${one}` : `aparecem ${many}`}.`;
  },
  nothingChangedObjects: (shown) => `Nada mudou no que o painel mostra: ele só abre os ${shown} primeiros objetos.`,
  valueMissing: (names) => `O debugger não informou o valor de ${ptList(names)} nesta linha.`,
  ranFunction: (name) => `A função ${name} foi criada. O código dela só roda quando alguém a chamar.`,
  ranClass: (name, creates) => `A classe ${name} foi criada.${creates ? ` Ela é o molde: um objeto só existe quando alguém usar ${creates}.` : ''}`,
  ranClassBody: (name) => `O corpo da classe ${name} começa agora.`,
  ranDecorator: (name) => `O decorador @${name} recebe o que está escrito logo abaixo e devolve a versão que fica com aquele nome.`,
  ranImport: (modules) =>
    modules.length === 1
      ? `O módulo ${modules[0]} foi carregado: o que ele traz já pode ser usado.`
      : `Os módulos ${ptList(modules)} foram carregados: o que eles trazem já pode ser usado.`,
  ranImportNames: (names, module) => (names.length === 1 ? `${names[0]} veio do módulo ${module} e já pode ser usado.` : `${ptList(names)} vieram do módulo ${module} e já podem ser usados.`),
  ranPass: (code) => `${code} não faz nada: ele só ocupa o lugar de um bloco que não pode ficar vazio.`,
  ranTry: 'O programa entrou no try: se uma linha dele der erro, ele pula para o except em vez de parar.',
  ranReturn: (back) => `O return encerra a função aqui${back ? ': falta voltar para quem chamou' : ''}.`,
  ranYield: 'O yield entregou um valor, e quem pediu já quis o próximo: a função continua de onde tinha pausado.',
  ranStrict: "'use strict' liga o modo estrito: o JavaScript passa a acusar erros que deixaria passar, como usar uma variável que não foi criada.",
  ranAnnotation: (name, type) => `${name}: ${type} só anota o tipo. Nenhum valor foi guardado.`,
  finished: (line) => `O programa seguiu da linha ${line} até o fim e terminou.`,
  ranPrint: 'A linha escreveu na tela. Nenhuma variável mudou.',
  printed: (text) => `A linha escreveu na tela: ${text}`,
  typedNumber: (value, toNumber) => `O que a pessoa digita chega como texto, mesmo quando é um número: ${value} tem aspas e não entra em conta. Para virar número, use ${toNumber}.`,
  ranCall: (name) => `${name}(...) rodou inteira, e nenhuma variável do painel mudou.`,
  ranAwait: (name) => `O await esperou ${name}(...) terminar, e nenhuma variável do painel mudou.`,
  ranBuilding: 'A linha ainda está montando a lista: ela pega os itens um por vez.',
  ranSameItems: (name) => `${name} tem os mesmos itens de antes: no painel nada muda.`,
  ranPart: (line) => `A linha ${line} ainda não terminou: o programa parou no meio dela.`,
  ranForEach: (items, keys) => `O laço vai pegar ${keys ? 'as chaves' : 'os itens'} ${items ? `de ${items}` : keys ? 'do objeto' : 'da lista'}, ${keys ? 'uma' : 'um'} por volta.`,
  ranRest: (line) => `A chamada já tinha voltado, e o resto da linha ${line} não mudou nada no painel.`,
  detour: (line) => `O debugger mostra a linha ${line}, mas o programa não chegou ao fim da função: o C++ só está cuidando de valores temporários.`,
  lineDone: (line) => `A linha ${line} terminou.`,
  leaving: 'A função já fez tudo o que tinha para fazer: antes de sair, o C++ destrói as variáveis dela.',
  ranSame: (name, value) => `${name} recebeu ${value}, o mesmo valor que já tinha.`,
  ranReceived: (name, value) => `${name} recebeu ${value}.`,
  ranSwapSelf: (place) => `Os dois lados são a mesma posição, ${place}: trocar uma posição com ela mesma não muda nada.`,
  ranSwapEqual: (a, b, value) => `${a} e ${b} guardam o mesmo valor, ${value}: a troca foi feita, mas não aparece.`,

  set: (arr, i, from, to) => `${arr}[${i}] mudou de ${from} para ${to}.`,
  swap: (arr, a, b) => `${arr}[${a}] e ${arr}[${b}] trocaram de lugar.`,
  swapTwoSteps: (arr, a, b) =>
    `${arr}[${a}] e ${arr}[${b}] terminaram de trocar de lugar. A troca levou dois passos e usou uma variável auxiliar.`,

  collectionCreated: (kind, arr, n) =>
    `A ${ptNoun[kind]} ${arr} foi criada ${n === 0 ? 'vazia' : `com ${ptItems(n)}`}.`,
  setCreated: (arr, n) => `O conjunto ${arr} foi criado ${n === 0 ? 'vazio' : `com ${ptItems(n)}`}.`,
  describeSet: (arr, n) => (n === 0 ? `${arr} é um conjunto vazio` : `${arr} é um conjunto com ${ptItems(n)}`),
  setAdded: (arr, v) => `${v} entrou no conjunto ${arr}.`,
  setRemoved: (arr, v) => `${v} saiu do conjunto ${arr}.`,
  setAlreadyHad: (arr, v) => `${v} já estava em ${arr}, então nada mudou: um conjunto não guarda repetidos.`,
  matrixCreated: (arr, rows, cols) => `A matriz ${arr} foi criada com ${ptSize(rows, cols)}.`,
  nestedCreated: (kind, name, n) => (kind === 'list' ? `A lista ${name} foi criada com ${n} listas dentro` : `O array ${name} foi criado com ${n} arrays dentro`) + ', de tamanhos diferentes.',
  arrayCreated: (arr, n) => `O array ${arr} foi criado com ${ptPositions(n)}.`,
  arrayRemoved: (arr) => `O array ${arr} saiu de escopo.`,
  arrayResized: (arr, from, to) => `${arr} agora tem ${ptPositions(to)} (antes tinha ${from}).`,
  replaced: (kind, name, items) => `${name} agora é ${ptOther[kind]}: ${items}.`,

  pushed: (arr, v) => `${v} foi empilhado no topo de ${arr}.`,
  enqueued: (arr, v) => `${v} entrou no fim da fila ${arr}.`,
  insertedShifting: (arr, v, i) =>
    `${arr} ganhou ${v} na posição ${i}. Os itens que estavam dali em diante andaram uma posição.`,
  insertedAtEnd: (arr, v, i) => `${arr} ganhou ${v} no fim, na posição ${i}.`,
  // A regra da estrutura vai junto: é o que o aluno precisa guardar.
  popped: (arr, v) => `${v} saiu do topo de ${arr}. Na pilha, sai sempre o último que entrou.`,
  dequeued: (arr, v) => `${v} saiu da frente da fila ${arr}. Na fila, sai sempre quem chegou primeiro.`,
  removedShifting: (arr, v, i) => `${v} saiu de ${arr} (posição ${i}). Os itens seguintes voltaram uma posição.`,
  removedFromEnd: (arr, v, i) => `${v} saiu do fim de ${arr} (posição ${i}).`,
  insertedManyAtEnd: (arr, vs, i) => `${arr} ganhou ${ptList(vs)} no fim, a partir da posição ${i}.`,
  insertedManyShifting: (arr, vs, i) =>
    `${arr} ganhou ${ptList(vs)} a partir da posição ${i}. Os itens que estavam dali em diante andaram ${ptPositions(vs.length)}.`,
  removedManyFromEnd: (arr, vs) => `${ptList(vs)} saíram do fim de ${arr}.`,
  removedManyShifting: (arr, vs, i) =>
    `${ptList(vs)} saíram de ${arr} a partir da posição ${i}. Os itens seguintes voltaram ${ptPositions(vs.length)}.`,

  variableCreated: (name, v) => `${name} foi criada valendo ${v}.`,
  variableGone: (name) => `${name} saiu de escopo.`,
  variableChanged: (name, from, to) => `${name} mudou de ${from} para ${to}.`,
  throughPointer: (change, pointer, place) => `${change.replace(/\.$/, '')}, porque ${pointer} é ${place}.`,
  memoryFreed: (ps, still) =>
    `A memória para onde ${ptList(ps)} ${ps.length > 1 ? 'apontavam' : 'apontava'} foi liberada${still ? `: ${ps.length > 1 ? 'eles ainda guardam' : `${ps[0]} ainda guarda`} o endereço, mas o que estava lá não vale mais` : ''}.`,
  pointerForward: (name, from, to) => `${name} avançou de ${from} para ${to}.`,
  pointerBack: (name, from, to) => `${name} recuou de ${from} para ${to}.`,
  pointerRestarted: (name) => `${name} voltou para 0 (o laço recomeçou).`,

  describeArray: (arr, n) => `${arr} tem ${ptPositions(n)}`,
  describeMatrix: (arr, rows, cols) => `${arr} tem ${ptSize(rows, cols)}`,
  describeNested: (kind, name, n) => `${name} tem ${n} ${kind === 'list' ? 'listas' : 'arrays'} dentro, de tamanhos diferentes`,
  describeCollection: (kind, arr, n) =>
    n === 0 ? `${arr} é uma ${ptNoun[kind]} vazia` : `${arr} é uma ${ptNoun[kind]} com ${ptItems(n)}`,

  flowBreak: 'O break interrompeu o laço.',
  flowBreakSwitch: 'O break encerrou o switch: os cases de baixo não rodam.',
  flowSwitch: (value, line) => `O switch olhou quanto vale ${value} e foi direto para a linha ${line}.`,
  flowMatch: (value) => `O match vai comparar ${value} com cada case, de cima para baixo, e entra no primeiro que combinar.`,
  flowCase: (line, went) =>
    ({
      in: `O case da linha ${line} combinou: o programa entrou nele.`,
      next: `O case da linha ${line} não combinou: o programa tenta o próximo.`,
      out: `O case da linha ${line} não combinou, e não há outro: o programa saiu do match.`,
    })[went],
  flowLoopEnd: (line) => `Fim de uma volta do laço: o programa voltou para a linha ${line}.`,
  flowIfTrue: (line) => `A condição da linha ${line} foi verdadeira: o programa entrou no if.`,
  flowIfFalse: (line) => `A condição da linha ${line} foi falsa: o programa pulou o bloco do if.`,
  flowLoopEnter: (line) => `A condição do laço na linha ${line} é verdadeira: o programa entra no corpo do laço.`,
  flowLoopExit: (line) => `A condição do laço na linha ${line} ficou falsa: o laço terminou.`,
  flowUntil: (line, again) => `A condição do until na linha ${line} ${again ? 'ainda é falsa: o programa entra no corpo do laço' : 'ficou verdadeira: o laço terminou'}.`,
  flowUnless: (line, entered) => `A condição da linha ${line} foi ${entered ? 'falsa: o programa entrou no unless' : 'verdadeira: o programa pulou o bloco do unless'}.`,

  peekStack: (arr, v) => `peek() só olhou o topo de ${arr}: ${v} continua lá.`,
  peekQueue: (arr, v) => `peek() só olhou a frente da fila ${arr}: ${v} continua lá.`,

  errorTitle: (type) => (type ? `Erro: ${type}` : 'Erro'),
  errorIndex: (arr, expr, i, last, start) =>
    `${arr}[${expr}] tentou usar a posição ${i}, mas ${arr} só tem as posições de ${start} a ${last}.`,
  errorIndexEmpty: (arr, expr, i) => `${arr}[${expr}] tentou usar a posição ${i}, mas ${arr} está vazio: não tem nenhuma posição.`,
  errorIndexTip: (n) =>
    `Com ${ptPositions(n)}, a última é a ${Math.max(n - 1, 0)}. Se o laço usa <= com o tamanho, ele passa uma vez a mais: troque por <.`,
  errorUndefinedFromIndex: (arr, i, language, empty) =>
    `Em ${language}, ler uma posição que não existe não dá erro na hora: ${arr}[${i}] vale ${empty}, e o erro aparece ao usar esse ${empty}.`,
  errorKind: (kind, msg) =>
    ({
      index: 'O programa tentou usar uma posição que não existe na coleção.',
      null: 'O programa tentou usar um valor vazio (null, undefined, None ou nil) como se fosse um objeto: não dá para ler campos nem chamar métodos de algo que não existe.',
      zero: 'Divisão por zero: nenhum número pode ser dividido por 0. Confira o valor do divisor antes de dividir.',
      key: `A chave ${msg} não existe no dicionário. Confira se ela está lá antes de ler, ou use um valor padrão.`,
      format: 'Um texto que não é número foi convertido para número.',
      recursion: 'Recursão sem fim: a função chamou a si mesma tantas vezes que a pilha de chamadas encheu. Confira o caso base, a condição que faz a recursão parar.',
      name: 'O programa usou um nome que não foi criado: confira se está escrito igual à declaração e se ela vem antes do uso.',
      type: 'Um valor foi usado com o tipo errado, como somar texto com número ou chamar algo que não é função.',
      other: 'O programa parou por causa de um erro que ninguém tratou.',
    })[kind],

  handledTitle: (type) => `Erro tratado: ${type}`,
  handledJump: (line, name, word, fn, home) =>
    `${line === undefined ? 'Um erro fez o programa pular' : `A linha ${line}${fn ? `, na função ${fn},` : ''} deu erro, e o programa pulou`} direto para o ${word}${home ? ` ${ptOf(home)}` : ''}: o resto do try não rodou. ${name ? `O erro ficou guardado em ${name}, e o programa continua.` : 'O programa continua.'}`,
  faultHere: (line, inTry, fn) => `${line === undefined ? 'Uma linha do try' : `A linha ${line}${fn ? `, na função ${fn},` : ''}`} deu erro${inTry ? ', e o resto do try não rodou' : ''}.`,
  faultCaught: (word, home) => `O ${word}${home === undefined ? '' : ` ${ptOf(home)}`} vai tratar o erro: o programa continua por ele.`,
  faultChecks: (word, line, home) =>
    `${home === undefined ? 'Agora' : `O erro chegou ${ptTo(home)}, e agora`} o ${word} da linha ${line} confere se trata esse tipo de erro.`,
  faultRefused: (word, before) => `O ${word} da linha ${before} não trata esse tipo de erro.`,
  faultChecksNext: (line) => `Agora quem confere é o da linha ${line}.`,
  faultFinally: (home) => (home === undefined ? 'O finally roda antes de o erro seguir adiante.' : `O erro chegou ${ptTo(home)}: o finally roda antes de ele seguir adiante.`),
  faultWith: (home) =>
    home === undefined ? 'O with fecha o que abriu antes de o erro seguir adiante.' : `O erro chegou ${ptTo(home)}: o with fecha o que abriu antes de ele seguir adiante.`,
  callEntered: (name, vars, who) =>
    `O programa entrou ${name ? `na função ${name}` : 'numa função sem nome'}${vars ? `, com ${vars}` : ''}.${
      { caller: ' Quem chamou fica esperando ela terminar.', nobody: '', scheduled: ' Ela tinha ficado marcada para rodar depois, e a vez dela chegou agora.' }[who]
    }`,
  callRecursive: (name, vars, copies) =>
    `${name} chamou ${name} de novo (recursão)${vars ? `, agora com ${vars}` : ''}. Há ${copies} chamadas de ${name} na pilha, cada uma com as próprias variáveis.`,
  callRecursiveVia: (name, by, vars, copies) =>
    `${by} chamou ${name}, que já estava na pilha (recursão)${vars ? `, agora com ${vars}` : ''}. Há ${copies} chamadas de ${name} na pilha, cada uma com as próprias variáveis.`,
  callReturned: (name, value, back) => `${name ?? 'A função sem nome'} terminou${value !== undefined ? ` e devolveu ${value}` : ''}.${ptBack(back)}`,
  callUnsure: (name, by, back) => `${name ?? 'A função sem nome'} terminou ou pausou num ${by}.${ptBack(back)}`,
  callAgain: (name, value, vars) =>
    `${name ?? 'A função sem nome'} terminou${value !== undefined ? ` e devolveu ${value}` : ''}. O programa entrou nela de novo${vars ? `, agora com ${vars}` : ''}.`,
  callPaused: (name, by) =>
    by === 'yield'
      ? `${name ?? 'A função sem nome'} entregou um valor com yield e pausou: ela continua dali quando pedirem o próximo.`
      : `${name ?? 'A função sem nome'} chegou a um await e pausou: ela continua dali quando a espera acabar, e enquanto isso o resto do programa anda.`,
  callHeld: (name, line) => `${name ?? 'A função sem nome'} ficou esperando a tarefa terminar, parada na linha ${line}.`,
  callSwitched: (name, by, vars) =>
    `${name ?? 'A função sem nome'} ${by === 'yield' ? 'entregou um valor com yield' : 'chegou a um await'} e pausou. Agora anda outra chamada ${name ? `de ${name}` : 'dela'}${vars ? `, com ${vars}` : ''}.`,
  callOther: (name, vars) => `Agora anda outra chamada ${name ? `de ${name}` : 'da função sem nome'}${vars ? `, com ${vars}` : ''}.`,
  callsWaited: (who) => {
    if (typeof who === 'number') return `${who} chamadas esperavam por ela num await e pausaram junto.`;
    const names = who.map((n, k) => n ?? `${k === 0 ? 'A' : 'a'} função sem nome`);
    return names.length === 1 ? `${names[0]} esperava por ela num await e pausou junto.` : `${ptList(names)} esperavam por ela num await e pausaram junto.`;
  },
  callResumed: (name, vars) => `${name ?? 'A função sem nome'} voltou a rodar de onde tinha pausado${vars ? `, com ${vars}` : ''}.`,
  callsStarted: (count, top, vars) =>
    `${count} chamadas começaram desde a última parada. A que está rodando é ${top ?? 'uma função sem nome'}${vars ? `, com ${vars}` : ''}.`,
  callsEnded: (count, back) => `${count} chamadas terminaram de uma vez.${ptBack(back ? {} : undefined)}`,
  callBroken: (part, line, still) =>
    still
      ? `O erro${line === undefined ? '' : ` da linha ${line}`} interrompeu também ${part}.`
      : `${line === undefined ? 'Um erro' : `A linha ${line} deu erro e`} interrompeu ${part} antes do fim.`,
  callsBrokenToo: (names) => {
    const who = names.map((n, k) => n ?? `${k === 0 ? 'A' : 'a'} função sem nome`);
    return who.length === 1 ? `${who[0]} esperava por ela e foi interrompida junto.` : `${ptList(who)} esperavam por ela e foram interrompidas junto.`;
  },
  callsBroken: (count, line, still) =>
    still
      ? `O erro${line === undefined ? '' : ` da linha ${line}`} interrompeu mais ${count} chamadas.`
      : `${line === undefined ? 'Um erro' : `A linha ${line} deu erro e`} interrompeu ${count} chamadas antes do fim.`,
  callsMaybeBroken: (who) => {
    const names = typeof who === 'number' ? [count(who, 'chamada', 'chamadas')] : who.map((n, k) => n ?? `${k === 0 ? 'A' : 'a'} função sem nome`);
    return (typeof who === 'number' ? who : names.length) === 1 ? `${names[0]} terminou ou foi interrompida pelo erro.` : `${ptList(names)} terminaram ou foram interrompidas pelo erro.`;
  },
  callPart: (name, what, owner) =>
    what === 'module'
      ? `o arquivo ${name}`
      : what === 'class'
        ? `a montagem da classe ${name}`
        : what === 'fields'
          ? `a criação dos campos ${owner ? `de ${owner}` : 'do objeto'}`
          : what === 'statics'
            ? `a preparação da parte static ${owner ? `de ${owner}` : 'da classe'}`
            : what === 'items'
              ? 'a geração dos itens'
              : `a função ${name ?? 'sem nome'}`,
  classBodyEntered: (name) =>
    `O programa está montando a classe ${name}: as linhas soltas dela rodam agora, e o código de cada método só roda quando ele for chamado.`,
  classBodyEnded: (name) => `A classe ${name} ficou pronta.`,
  classSetupEntered: (what, owner) =>
    what === 'fields'
      ? `O programa está criando os campos ${owner ? `de ${owner}` : 'do objeto'} que a classe já traz com valor.`
      : `O programa está preparando a parte static ${owner ? `de ${owner}` : 'da classe'}: ela roda uma vez só, antes de a classe ser usada.`,
  classSetupEnded: (what, owner) =>
    what === 'fields' ? `Os campos ${owner ? `de ${owner}` : 'do objeto'} foram criados.` : `A parte static ${owner ? `de ${owner}` : 'da classe'} ficou pronta.`,
  itemsEntered: 'O programa vai gerar os itens desta linha, um de cada vez.',
  itemsEnded: 'Acabou a geração dos itens. A linha continua de onde parou.',
  moduleEntered: (file) => `O programa começou a rodar o arquivo ${file}, que foi importado.`,
  moduleRuns: (file) => `Agora roda o arquivo ${file}.`,
  modulePaused: (file) => `O arquivo ${file} chegou a um await e pausou: ele continua dali quando a espera acabar, e enquanto isso o resto do programa anda.`,
  moduleHeld: (file, line) => `O arquivo ${file} ficou esperando a tarefa terminar, parado na linha ${line}.`,
  moduleResumed: (file) => `O arquivo ${file} voltou a rodar de onde tinha pausado.`,
  moduleEnded: (file, back) => `O arquivo ${file} terminou de rodar.${back ? ' Quem importou continua de onde parou.' : ''}`,
  callReturning: (name, value, back) => `${name ?? 'A função sem nome'} chegou ao return: vai devolver ${value}${back ? ' para quem chamou' : ''}.`,
  asyncEnding: (name) => `${name ?? 'A função sem nome'} chegou ao fim. Quem estiver esperando por ela num await já pode continuar.`,
  callEnding: (name, value) => `${name} chegou ao fim. Sem um return, o Ruby devolve o valor da última linha que rodou: ${value}.`,
  callGaveBack: (name, value) => `A chamada de ${name} rodou inteira neste passo e devolveu ${value}.`,
  callPolymorphic: (method, owner, base) =>
    `O objeto é um ${owner}, então rodou o ${method} de ${owner}, e não o de ${base}: cada classe pode ter a sua versão do mesmo método (polimorfismo).`,
  callInherited: (method, owner, from) =>
    `${owner} não escreve ${method}, então rodou o ${method} de ${from}: ${owner} herda de ${from} o que não reescreve (herança).`,

  objectLabel: (type, value) => `o objeto ${type} (${value})`,
  newObjectLabel: (type, value) => `um objeto ${type} novo (${value})`,
  nodeLabel: (value) => `o nó ${value}`,
  newNodeLabel: (value) => `um nó novo (${value})`,
  objectCreated: (type, name, value) =>
    `Um objeto ${type} novo foi criado${value !== undefined ? ` (${value})` : ''}, e ${name} aponta para ele.`,
  objectHeld: (type, name, value) => `Um objeto ${type} novo foi criado${value !== undefined ? ` (${value})` : ''}, e mora na própria variável ${name}.`,
  refPointsTo: (name, label) => `${name} agora aponta para ${label}.`,
  refAlias: (name, other) =>
    `${name} aponta para o mesmo objeto que ${other}: não é uma cópia. Mudar o objeto por um muda para o outro.`,
  refOtherName: (name, other) => `${name} é outro nome de ${other}: não é uma cópia. O que muda em um muda no outro.`,
  refNull: (name) => `${name} agora não aponta para nenhum objeto.`,
  fieldChanged: (path, from, to) => `${path} mudou de ${from} para ${to}.`,
  fieldCreated: (path, as) => `O campo ${path} foi criado ${as === null ? 'sem apontar para nada' : 'label' in as ? `e aponta para ${as.label}` : `valendo ${as.value}`}.`,
  fieldRemoved: (path) => `O campo ${path} foi apagado.`,
  fieldPointsTo: (path, label) => `${path} agora aponta para ${label}.`,
  fieldNull: (path) => `${path} agora não aponta para nada: a ligação acabou ali.`,
  arrayAlias: (first, other) => `${other} não é uma cópia: ${first} e ${other} são o mesmo array. Mudar um muda o outro.`,

  graphVisited: (node, n, total) => `${node} foi marcado como visitado (${n} de ${total}): a busca não vai entrar nele de novo.`,
  graphCurrent: (node) => `A busca agora está em ${node} e vai olhar as ligações dele.`,
  intDivision: (a, b, res, exact) =>
    `${a} / ${b} deu ${res}, e não ${exact}: dividir dois inteiros joga fora a parte decimal. Para ter ${exact}, um dos dois precisa ser número com vírgula (${a} / ${b}.0).`,
  floorDivision: (a, b, res, exact) => `${a} // ${b} dá ${res}: o // divide e joga fora a parte decimal (${a} / ${b} daria ${exact}).`,
  floatPrecision: (name, value) =>
    `${name} ficou ${value}, e não um número redondo: o computador guarda números com vírgula em binário, e alguns, como 0.1, não cabem exatos. Por isso não se compara números com vírgula usando ==.`,
  overflow: (name, from, to) =>
    `${name} passou do maior valor que um int guarda (${from > 0 ? '2147483647' : '-2147483648'}) e deu a volta para ${to}. Isso se chama overflow; para números maiores, use long.`,
  shadowStarted: (name, inner, outer) =>
    `Agora existem duas variáveis ${name}: a deste bloco (${inner}) esconde a de fora (${outer}). Até o bloco terminar, ${name} é a de dentro.`,
  shadowEnded: (name, value) => `O bloco terminou e a ${name} de dentro deixou de existir: ${name} volta a ser a de fora (${value}).`,
  shadowField: (name, owner) =>
    `${name} é o parâmetro, não o campo do objeto: o campo é ${owner}.${name}. Os dois têm o mesmo nome, mas são variáveis diferentes.`,
  rangeNarrowed: (arr, from, to, dropped) =>
    `A busca descartou ${ptPositions(dropped)} de ${arr}: agora só olha de ${from} a ${to}.`,
  rangeEmpty: (arr) => `Não sobrou nenhuma posição de ${arr} para olhar: a busca terminou sem achar.`,
  textCreated: (name, n) => `O texto ${name} foi criado com ${count(n, 'letra', 'letras')}${n === 0 ? ' (vazio)' : ''}.`,
  textAppend: (name, letter, middle) =>
    `${name} ganhou ${letter} ${middle ? 'no meio' : 'no fim'}. Na verdade o + criou um texto novo juntando os dois: um texto não muda depois de criado, a variável é que passa a guardar o novo.`,
  textChanged: (name, n) => `${name} agora guarda outro texto, com ${count(n, 'letra', 'letras')}.`,
  forAhead: (phase, code, vars) => {
    const values = ptList(vars.map((v) => `${v.name} valendo ${v.value}`));
    if (phase === 'start') return `O laço começa ${values ? `com ${values}` : `rodando ${code}`}; depois a condição é testada.`;
    return `Primeiro roda o ${code}${values ? `, que deixa ${values}` : ''}; só depois a condição é testada.`;
  },
  conditionResult: (kw, line, result, first) => {
    const loop = (runs: boolean) => (runs ? (first ? 'o laço roda' : 'o laço roda mais uma vez') : first ? 'o laço não roda nenhuma vez' : 'o laço termina');
    const gives = `A condição da linha ${line} vai dar ${result ? 'verdadeiro' : 'falso'}`;
    if (kw === 'until') return `${gives}. O until repete até ela ser verdadeira: ${loop(!result)}.`;
    if (kw === 'unless') return `${gives}. O unless é o contrário do if: o programa vai ${result ? 'pular o bloco dele' : 'entrar nele'}.`;
    const then = kw === 'while' || kw === 'for' ? loop(result) : `o programa vai ${result ? 'entrar no' : 'pular o bloco do'} ${kw}`;
    return `${gives}: ${then}.`;
  },
  shortCircuit: (part, value) =>
    `Como ${part} deu ${value ? 'verdadeiro' : 'falso'}, o resto da condição nem é testado: o resultado já está decidido.`,
  storesInCondition: (name, value, equals) => `Atenção: um = sozinho guarda ${value} em ${name}, em vez de comparar. Para comparar, escreva ${name} ${equals} ${value}.`,
  mapCreated: (name, n) => `O dicionário ${name} foi criado ${n === 0 ? 'vazio' : `com ${count(n, 'chave', 'chaves')}`}.`,
  describeMap: (name, n) => `${name} é um dicionário ${n === 0 ? 'vazio' : `com ${count(n, 'chave', 'chaves')}`}`,
  mapPutNew: (name, key, value) => `A chave ${key} entrou em ${name}, com o valor ${value}.`,
  mapUpdated: (name, key, from, to) => `${name}[${key}] mudou de ${from} para ${to}: a chave já existia, só o valor foi trocado.`,
  mapRemoved: (name, key) => `A chave ${key} saiu de ${name}.`,
  identityTrap: (expr, result, a, b, fix) =>
    `${expr} deu ${result ? 'verdadeiro' : 'falso'} mesmo com ${a} e ${b} iguais por dentro: esse operador pergunta se é o mesmo objeto, e são dois objetos diferentes. ${fix ? `Para comparar o conteúdo, use ${fix}.` : 'Para comparar o conteúdo, compare campo por campo.'}`,
  stringPool: (expr, a, b) =>
    `${expr} deu verdadeiro, mas só porque ${a} e ${b} são o mesmo texto escrito direto no código, que o Java guarda uma vez só. Com texto lido do teclado ou montado com +, daria falso: compare textos com ${a}.equals(${b}).`,
  identitySame: (expr, a, b) => `${expr}: ${a} e ${b} apontam para o mesmo objeto, então é claro que são iguais.`,
  contentEqual: (expr, a, b, identityExpr) =>
    `${expr} deu verdadeiro: o conteúdo é igual, mesmo sendo dois objetos diferentes na memória (${identityExpr} daria falso).`,
  equalsNotWritten: (expr, cls, lang) =>
    `${expr} deu falso mesmo com o mesmo conteúdo: a classe ${cls} não escreveu ${eqName(lang)}, então vale o que ela herda, que só pergunta se é o mesmo objeto, como o ${lang === 'python' ? 'is' : '=='}.`,
  arrayEqualsIsIdentity: (expr, a, b, lang) =>
    `${expr} deu falso mesmo com as mesmas posições: o ${lang === 'csharp' ? 'Equals' : 'equals'} de array só pergunta se é o mesmo array. Para comparar posição por posição, use ${lang === 'csharp' ? `${a}.SequenceEqual(${b})` : `Arrays.equals(${a}, ${b})`}.`,
  discardedText: (name, call, value, fix) =>
    `${call} criou um texto novo, mas ninguém guardou: ${name} continua ${value}. Um texto não muda depois de criado; para ficar com o novo, escreva ${fix}`,
  discardedList: (name, call, fix) =>
    `${call} criou uma lista nova, mas ninguém guardou: ${name} continua igual. Para ficar com ela, escreva ${fix}`,
  inPlace: (name, call, other) =>
    `${call} mudou a própria ${name}, sem criar outra lista.${other ? ` Por isso ${other}, que é a mesma lista, também mudou.` : ' Quem aponta para ela também vê a mudança.'}`,
  newCopy: (target, source, expr) =>
    `${expr} criou uma lista nova para ${target}: ${source} continua como estava, e mudar uma não muda a outra.`,
  newText: (target, source, expr, value) =>
    `${expr} criou um texto novo e guardou em ${target}. ${source} continua ${value}: um texto não muda depois de criado.`,
};

const enPositions = (n: number) => count(n, 'position', 'positions');
const enItems = (n: number) => count(n, 'item', 'items');
const enSize = (rows: number, cols: number) => `${count(rows, 'row', 'rows')} and ${count(cols, 'column', 'columns')}`;

const en: Messages = {
  jumped: (line) => `The program ran until the breakpoint on line ${line}. What follows is everything that changed since the last stop, all at once.`,
  skipped: (steps) =>
    `The step came before the panel finished reading, so ${steps === 1 ? '1 step was' : `${steps} steps were`} left out. What follows is everything that changed since the last step it read, all at once.`,
  elsewhere: 'This step belongs to another part of the program, which runs at the same time as the one in the previous step: another thread or another process.',
  detailLines: (executed, next) => (executed === undefined ? `line ${next}` : `line ${executed} → ${next}`),
  detailDepth: (depth) => `${depth} calls running`,
  priorityIn: (arr, v, root) => `${v} entered ${arr}. The next one out is now ${root}, at the root.`,
  priorityManyIn: (arr, vs, root) => `${enList(vs)} entered ${arr}. The next one out is now ${root}, at the root.`,
  priorityOut: (arr, v, root) => (root === undefined ? `${v} left ${arr}, which is now empty.` : `${v} left ${arr}. The new root is ${root}.`),
  firstStop: (line, names) =>
    `The program stopped before line ${line}, which has not run yet.${!names ? '' : names.length === 0 ? ' No variable has been created so far.' : names.length === 1 ? ` So far there is one variable: ${names[0]}.` : ` So far these variables exist: ${enList(names)}.`}`,
  firstStep: (d) => `First step: ${d}.`,
  nothingChanged: 'Nothing changed in this step.',
  unread: (names) => `The panel cannot draw ${enList(names)} yet. The value is under Variables, in the Run view of VS Code.`,
  nothingChangedShown: (names) => `Nothing changed in what the panel shows. It cannot draw ${enList(names)} yet.`,
  nothingChangedPart: (name, shown, of) => {
    const from = of === 'eachRow' ? `each row of ${name}` : name;
    const [one, many] = of === 'rows' ? ['row', 'rows'] : ['item', 'items'];
    return `Nothing changed in what the panel shows: only ${shown === undefined ? `part of ${from} appears` : shown === 1 ? `the first ${one} of ${from} appears` : `the first ${shown} ${many} of ${from} appear`}.`;
  },
  nothingChangedObjects: (shown) => `Nothing changed in what the panel shows: it only opens the first ${shown} objects.`,
  valueMissing: (names) => `The debugger did not give the value of ${enList(names)} on this line.`,
  ranFunction: (name) => `The function ${name} was created. Its code only runs when someone calls it.`,
  ranClass: (name, creates) => `The class ${name} was created.${creates ? ` It is the mold: an object only exists when someone uses ${creates}.` : ''}`,
  ranClassBody: (name) => `The body of the class ${name} starts now.`,
  ranDecorator: (name) => `The decorator @${name} receives what is written right below and returns the version that keeps that name.`,
  ranImport: (modules) =>
    modules.length === 1
      ? `The module ${modules[0]} was loaded: what it brings can be used now.`
      : `The modules ${enList(modules)} were loaded: what they bring can be used now.`,
  ranImportNames: (names, module) => `${enList(names)} came from the module ${module} and can be used now.`,
  ranPass: (code) => `${code} does nothing: it only fills a block that cannot be empty.`,
  ranTry: 'The program entered the try: if one of its lines raises an error, it jumps to the except instead of stopping.',
  ranReturn: (back) => `The return ends the function here${back ? ': next it goes back to the caller' : ''}.`,
  ranYield: 'The yield handed over a value, and the next one was already requested: the function continues from where it had paused.',
  ranStrict: "'use strict' turns on strict mode: JavaScript now reports errors it would let pass, such as using a variable that was never created.",
  ranAnnotation: (name, type) => `${name}: ${type} only notes the type. No value was stored.`,
  finished: (line) => `The program went on from line ${line} to the end and finished.`,
  ranPrint: 'The line wrote to the screen. No variable changed.',
  printed: (text) => `The line wrote to the screen: ${text}`,
  typedNumber: (value, toNumber) => `Whatever is typed arrives as text, even when it is a number: ${value} has quotes and cannot be used in math. To turn it into a number, use ${toNumber}.`,
  ranCall: (name) => `${name}(...) ran entirely, and no variable in the panel changed.`,
  ranAwait: (name) => `The await waited for ${name}(...) to finish, and no variable in the panel changed.`,
  ranBuilding: 'The line is still building the list: it takes the items one at a time.',
  ranSameItems: (name) => `${name} has the same items as before: nothing changes in the panel.`,
  ranPart: (line) => `Line ${line} is not finished yet: the program stopped in the middle of it.`,
  ranForEach: (items, keys) => `The loop will take the ${keys ? 'keys' : 'items'} of ${items ?? (keys ? 'the object' : 'the list')}, one per iteration.`,
  ranRest: (line) => `The call had already returned, and the rest of line ${line} changed nothing in the panel.`,
  detour: (line) => `The debugger shows line ${line}, but the program has not reached the end of the function: C++ is only taking care of temporary values.`,
  lineDone: (line) => `Line ${line} finished.`,
  leaving: 'The function has done everything it had to do: before leaving, C++ destroys its variables.',
  ranSame: (name, value) => `${name} received ${value}, the same value it already had.`,
  ranReceived: (name, value) => `${name} received ${value}.`,
  ranSwapSelf: (place) => `Both sides are the same position, ${place}: swapping a position with itself changes nothing.`,
  ranSwapEqual: (a, b, value) => `${a} and ${b} hold the same value, ${value}: the swap was made, but it does not show.`,

  set: (arr, i, from, to) => `${arr}[${i}] changed from ${from} to ${to}.`,
  swap: (arr, a, b) => `${arr}[${a}] and ${arr}[${b}] swapped places.`,
  swapTwoSteps: (arr, a, b) =>
    `${arr}[${a}] and ${arr}[${b}] finished swapping places. The swap took two steps and used a helper variable.`,

  collectionCreated: (kind, arr, n) => `The ${kind} ${arr} was created ${n === 0 ? 'empty' : `with ${enItems(n)}`}.`,
  setCreated: (arr, n) => `The set ${arr} was created ${n === 0 ? 'empty' : `with ${enItems(n)}`}.`,
  describeSet: (arr, n) => (n === 0 ? `${arr} is an empty set` : `${arr} is a set with ${enItems(n)}`),
  setAdded: (arr, v) => `${v} went into the set ${arr}.`,
  setRemoved: (arr, v) => `${v} left the set ${arr}.`,
  setAlreadyHad: (arr, v) => `${v} was already in ${arr}, so nothing changed: a set keeps no duplicates.`,
  matrixCreated: (arr, rows, cols) => `The matrix ${arr} was created with ${enSize(rows, cols)}.`,
  nestedCreated: (kind, name, n) => `The ${kind} ${name} was created with ${n} ${kind}s inside, of different sizes.`,
  arrayCreated: (arr, n) => `The array ${arr} was created with ${enPositions(n)}.`,
  arrayRemoved: (arr) => `The array ${arr} went out of scope.`,
  arrayResized: (arr, from, to) => `${arr} now has ${enPositions(to)} (it had ${from} before).`,
  replaced: (kind, name, items) => `${name} is now a different ${kind === 'map' ? 'dictionary' : kind}: ${items}.`,

  pushed: (arr, v) => `${v} was pushed onto the top of ${arr}.`,
  enqueued: (arr, v) => `${v} joined the back of the queue ${arr}.`,
  insertedShifting: (arr, v, i) =>
    `${arr} got ${v} at position ${i}. The items from there on moved up one position.`,
  insertedAtEnd: (arr, v, i) => `${arr} got ${v} at the end, at position ${i}.`,
  popped: (arr, v) => `${v} left the top of ${arr}. In a stack, the last one in is always the first one out.`,
  dequeued: (arr, v) => `${v} left the front of the queue ${arr}. In a queue, whoever arrived first always leaves first.`,
  removedShifting: (arr, v, i) => `${v} left ${arr} (position ${i}). The items after it moved back one position.`,
  insertedManyAtEnd: (arr, vs, i) => `${arr} got ${enList(vs)} at the end, from position ${i} on.`,
  insertedManyShifting: (arr, vs, i) =>
    `${arr} got ${enList(vs)} from position ${i} on. The items from there on moved up ${enPositions(vs.length)}.`,
  removedManyFromEnd: (arr, vs) => `${enList(vs)} left the end of ${arr}.`,
  removedManyShifting: (arr, vs, i) =>
    `${enList(vs)} left ${arr} from position ${i} on. The items after them moved back ${enPositions(vs.length)}.`,
  removedFromEnd: (arr, v, i) => `${v} left the end of ${arr} (position ${i}).`,

  variableCreated: (name, v) => `${name} was created with the value ${v}.`,
  variableGone: (name) => `${name} went out of scope.`,
  variableChanged: (name, from, to) => `${name} changed from ${from} to ${to}.`,
  throughPointer: (change, pointer, place) => `${change.replace(/\.$/, '')}, because ${pointer} is ${place}.`,
  memoryFreed: (ps, still) =>
    `The memory ${enList(ps)} pointed to was freed${still ? `: ${ps.length > 1 ? 'they still hold' : `${ps[0]} still holds`} the address, but what was there can't be used any more` : ''}.`,
  pointerForward: (name, from, to) => `${name} moved forward from ${from} to ${to}.`,
  pointerBack: (name, from, to) => `${name} moved back from ${from} to ${to}.`,
  pointerRestarted: (name) => `${name} went back to 0 (the loop started over).`,

  describeArray: (arr, n) => `${arr} has ${enPositions(n)}`,
  describeMatrix: (arr, rows, cols) => `${arr} has ${enSize(rows, cols)}`,
  describeNested: (kind, name, n) => `${name} has ${n} ${kind}s inside, of different sizes`,
  describeCollection: (kind, arr, n) => (n === 0 ? `${arr} is an empty ${kind}` : `${arr} is a ${kind} with ${enItems(n)}`),

  flowBreak: 'The break stopped the loop.',
  flowBreakSwitch: 'The break ended the switch: the cases below do not run.',
  flowSwitch: (value, line) => `The switch looked at the value of ${value} and went straight to line ${line}.`,
  flowMatch: (value) => `The match will compare ${value} with each case, from top to bottom, and enter the first one that fits.`,
  flowCase: (line, went) =>
    ({
      in: `The case on line ${line} matched: the program entered it.`,
      next: `The case on line ${line} did not match: the program tries the next one.`,
      out: `The case on line ${line} did not match, and there is no other: the program left the match.`,
    })[went],
  flowLoopEnd: (line) => `End of one loop iteration: the program went back to line ${line}.`,
  flowIfTrue: (line) => `The condition on line ${line} was true: the program entered the if.`,
  flowIfFalse: (line) => `The condition on line ${line} was false: the program skipped the if block.`,
  flowLoopEnter: (line) => `The loop condition on line ${line} is true: the program enters the loop body.`,
  flowLoopExit: (line) => `The loop condition on line ${line} became false: the loop ended.`,
  flowUntil: (line, again) => `The until condition on line ${line} ${again ? 'is still false: the program enters the loop body' : 'became true: the loop ended'}.`,
  flowUnless: (line, entered) => `The condition on line ${line} was ${entered ? 'false: the program entered the unless' : 'true: the program skipped the unless block'}.`,

  peekStack: (arr, v) => `peek() only looked at the top of ${arr}: ${v} is still there.`,
  peekQueue: (arr, v) => `peek() only looked at the front of the queue ${arr}: ${v} is still there.`,

  errorTitle: (type) => (type ? `Error: ${type}` : 'Error'),
  errorIndex: (arr, expr, i, last, start) =>
    `${arr}[${expr}] tried to use position ${i}, but ${arr} only has positions ${start} to ${last}.`,
  errorIndexEmpty: (arr, expr, i) => `${arr}[${expr}] tried to use position ${i}, but ${arr} is empty: it has no positions.`,
  errorIndexTip: (n) =>
    `With ${enPositions(n)}, the last one is ${Math.max(n - 1, 0)}. If the loop uses <= with the length, it runs one extra time: change it to <.`,
  errorUndefinedFromIndex: (arr, i, language, empty) =>
    `In ${language}, reading a position that does not exist is not an error right away: ${arr}[${i}] is ${empty}, and the error shows up when that ${empty} is used.`,
  errorKind: (kind, msg) =>
    ({
      index: 'The program tried to use a position that does not exist in the collection.',
      null: 'The program tried to use an empty value (null, undefined, None or nil) as if it were an object: you cannot read fields or call methods on something that does not exist.',
      zero: 'Division by zero: no number can be divided by 0. Check the divisor before dividing.',
      key: `The key ${msg} is not in the dictionary. Check that it is there before reading it, or use a default value.`,
      format: 'A text that is not a number was converted to a number.',
      recursion: 'Endless recursion: the function called itself so many times that the call stack filled up. Check the base case, the condition that stops the recursion.',
      name: 'The program used a name that was never created: check that it is spelled like the declaration and that the declaration comes first.',
      type: 'A value was used with the wrong type, like adding text to a number or calling something that is not a function.',
      other: 'The program stopped because of an error that nobody handled.',
    })[kind],

  handledTitle: (type) => `Handled error: ${type}`,
  handledJump: (line, name, word, fn, home) =>
    `${line === undefined ? 'An error made the program jump' : `Line ${line}${fn ? `, in the function ${fn},` : ''} raised an error, and the program jumped`} straight to the ${word}${home ? ` of ${enHome(home)}` : ''}: the rest of the try did not run. ${name ? `The error is stored in ${name}, and the program goes on.` : 'The program goes on.'}`,
  faultHere: (line, inTry, fn) => `${line === undefined ? 'A line of the try' : `Line ${line}${fn ? `, in the function ${fn},` : ''}`} raised an error${inTry ? ', and the rest of the try did not run' : ''}.`,
  faultCaught: (word, home) => `The ${word}${home === undefined ? '' : ` of ${enHome(home)}`} will handle the error: the program goes on from there.`,
  faultChecks: (word, line, home) =>
    `${home === undefined ? 'Now' : `The error reached ${enHome(home)}, and now`} the ${word} on line ${line} checks whether it handles this kind of error.`,
  faultRefused: (word, before) => `The ${word} on line ${before} does not handle this kind of error.`,
  faultChecksNext: (line) => `Now the one on line ${line} checks.`,
  faultFinally: (home) => (home === undefined ? 'The finally runs before the error moves on.' : `The error reached ${enHome(home)}: the finally runs before it moves on.`),
  faultWith: (home) =>
    home === undefined ? 'The with closes what it opened before the error moves on.' : `The error reached ${enHome(home)}: the with closes what it opened before it moves on.`,
  callEntered: (name, vars, who) =>
    `The program entered ${name ? `the function ${name}` : 'an unnamed function'}${vars ? `, with ${vars}` : ''}.${
      { caller: ' The caller waits for it to finish.', nobody: '', scheduled: ' It had been scheduled to run later, and its turn has come.' }[who]
    }`,
  callRecursive: (name, vars, copies) =>
    `${name} called ${name} again (recursion)${vars ? `, now with ${vars}` : ''}. There are ${copies} calls of ${name} on the stack, each with its own variables.`,
  callRecursiveVia: (name, by, vars, copies) =>
    `${by} called ${name}, which was already on the stack (recursion)${vars ? `, now with ${vars}` : ''}. There are ${copies} calls of ${name} on the stack, each with its own variables.`,
  callReturned: (name, value, back) => `${name ?? 'The unnamed function'} finished${value !== undefined ? ` and returned ${value}` : ''}.${enBack(back)}`,
  callUnsure: (name, by, back) => `${name ?? 'The unnamed function'} finished or paused at ${by === 'yield' ? 'a' : 'an'} ${by}.${enBack(back)}`,
  callAgain: (name, value, vars) =>
    `${name ?? 'The unnamed function'} finished${value !== undefined ? ` and returned ${value}` : ''}. The program entered it again${vars ? `, now with ${vars}` : ''}.`,
  callPaused: (name, by) =>
    by === 'yield'
      ? `${name ?? 'The unnamed function'} handed over a value with yield and paused: it continues from there when the next one is requested.`
      : `${name ?? 'The unnamed function'} reached an await and paused: it continues from there when the wait is over, and meanwhile the rest of the program runs.`,
  callHeld: (name, line) => `${name ?? 'The unnamed function'} is waiting for the task to finish, stopped at line ${line}.`,
  callSwitched: (name, by, vars) =>
    `${name ?? 'The unnamed function'} ${by === 'yield' ? 'handed over a value with yield' : 'reached an await'} and paused. Now another call of ${name ?? 'it'} is running${vars ? `, with ${vars}` : ''}.`,
  callOther: (name, vars) => `Now another call of ${name ?? 'the unnamed function'} is running${vars ? `, with ${vars}` : ''}.`,
  callsWaited: (who) => {
    if (typeof who === 'number') return `${who} calls were waiting for it in an await and paused too.`;
    const names = who.map((n, k) => n ?? `${k === 0 ? 'The' : 'the'} unnamed function`);
    return `${enList(names)} ${names.length === 1 ? 'was' : 'were'} waiting for it in an await and paused too.`;
  },
  callResumed: (name, vars) => `${name ?? 'The unnamed function'} is running again from where it had paused${vars ? `, with ${vars}` : ''}.`,
  callsStarted: (count, top, vars) =>
    `${count} calls started since the last stop. The one running is ${top ?? 'an unnamed function'}${vars ? `, with ${vars}` : ''}.`,
  callsEnded: (count, back) => `${count} calls finished at once.${enBack(back ? {} : undefined)}`,
  callBroken: (part, line, still) =>
    still
      ? `The error${line === undefined ? '' : ` from line ${line}`} also interrupted ${part}.`
      : `${line === undefined ? 'An error' : `Line ${line} raised an error and`} interrupted ${part} before its end.`,
  callsBrokenToo: (names) => {
    const who = names.map((n, k) => n ?? `${k === 0 ? 'The' : 'the'} unnamed function`);
    return `${enList(who)} ${who.length === 1 ? 'was waiting for it and was' : 'were waiting for it and were'} interrupted too.`;
  },
  callsBroken: (count, line, still) =>
    still
      ? `The error${line === undefined ? '' : ` from line ${line}`} interrupted ${count} more calls.`
      : `${line === undefined ? 'An error' : `Line ${line} raised an error and`} interrupted ${count} calls before their end.`,
  callsMaybeBroken: (who) => {
    const names = typeof who === 'number' ? [count(who, 'call', 'calls')] : who.map((n, k) => n ?? `${k === 0 ? 'The' : 'the'} unnamed function`);
    return `${enList(names)} finished or ${(typeof who === 'number' ? who : names.length) === 1 ? 'was' : 'were'} interrupted by the error.`;
  },
  callPart: (name, what, owner) =>
    what === 'module'
      ? `the file ${name}`
      : what === 'class'
        ? `the building of the class ${name}`
        : what === 'fields'
          ? `the creation of the fields of ${owner ?? 'the object'}`
          : what === 'statics'
            ? `the preparation of the static part of ${owner ?? 'the class'}`
            : what === 'items'
              ? 'the generation of the items'
              : name
                ? `the function ${name}`
                : 'the unnamed function',
  classBodyEntered: (name) =>
    `The program is building the class ${name}: its loose lines run now, and the code of each method only runs when it is called.`,
  classBodyEnded: (name) => `The class ${name} is ready.`,
  classSetupEntered: (what, owner) =>
    what === 'fields'
      ? `The program is creating the fields of ${owner ?? 'the object'} that the class already gives a value to.`
      : `The program is preparing the static part of ${owner ?? 'the class'}: it runs only once, before the class is used.`,
  classSetupEnded: (what, owner) => (what === 'fields' ? `The fields of ${owner ?? 'the object'} were created.` : `The static part of ${owner ?? 'the class'} is ready.`),
  itemsEntered: 'The program will generate the items of this line, one at a time.',
  itemsEnded: 'The items are all generated. The line continues where it stopped.',
  moduleEntered: (file) => `The program started running the file ${file}, which was imported.`,
  moduleRuns: (file) => `Now the file ${file} runs.`,
  modulePaused: (file) => `The file ${file} reached an await and paused: it continues from there when the wait is over, and meanwhile the rest of the program runs.`,
  moduleHeld: (file, line) => `The file ${file} is waiting for the task to finish, stopped at line ${line}.`,
  moduleResumed: (file) => `The file ${file} is running again from where it had paused.`,
  moduleEnded: (file, back) => `The file ${file} finished running.${back ? ' Whoever imported it continues where it stopped.' : ''}`,
  callReturning: (name, value, back) => `${name ?? 'The unnamed function'} reached the return: it will give ${value} back${back ? ' to the caller' : ''}.`,
  asyncEnding: (name) => `${name ?? 'The unnamed function'} reached its end. Whoever is waiting for it in an await can now continue.`,
  callEnding: (name, value) => `${name} reached its end. Without a return, Ruby gives back the value of the last line that ran: ${value}.`,
  callGaveBack: (name, value) => `The call of ${name} ran entirely in this step and returned ${value}.`,
  callPolymorphic: (method, owner, base) =>
    `The object is a ${owner}, so ${owner}'s ${method} ran, not ${base}'s: each class can have its own version of the same method (polymorphism).`,
  callInherited: (method, owner, from) =>
    `${owner} does not write ${method}, so ${from}'s ${method} ran: ${owner} inherits from ${from} whatever it does not rewrite (inheritance).`,

  objectLabel: (type, value) => `the ${type} object (${value})`,
  newObjectLabel: (type, value) => `a new ${type} object (${value})`,
  nodeLabel: (value) => `the node ${value}`,
  newNodeLabel: (value) => `a new node (${value})`,
  objectCreated: (type, name, value) =>
    `A new ${type} object was created${value !== undefined ? ` (${value})` : ''}, and ${name} points to it.`,
  objectHeld: (type, name, value) => `A new ${type} object was created${value !== undefined ? ` (${value})` : ''}, and it lives in the variable ${name} itself.`,
  refPointsTo: (name, label) => `${name} now points to ${label}.`,
  refAlias: (name, other) =>
    `${name} points to the same object as ${other}: it is not a copy. Changing the object through one changes it for the other.`,
  refOtherName: (name, other) => `${name} is another name for ${other}: it is not a copy. What changes in one changes in the other.`,
  refNull: (name) => `${name} no longer points to any object.`,
  fieldChanged: (path, from, to) => `${path} changed from ${from} to ${to}.`,
  fieldCreated: (path, as) => `The field ${path} was created ${as === null ? 'pointing to nothing' : 'label' in as ? `and points to ${as.label}` : `with the value ${as.value}`}.`,
  fieldRemoved: (path) => `The field ${path} was removed.`,
  fieldPointsTo: (path, label) => `${path} now points to ${label}.`,
  fieldNull: (path) => `${path} now points to nothing: the chain ends there.`,
  arrayAlias: (first, other) => `${other} is not a copy: ${first} and ${other} are the same array. Changing one changes the other.`,

  graphVisited: (node, n, total) => `${node} was marked as visited (${n} of ${total}): the search will not enter it again.`,
  graphCurrent: (node) => `The search is now at ${node} and will look at its connections.`,
  intDivision: (a, b, res, exact) =>
    `${a} / ${b} gave ${res}, not ${exact}: dividing two integers throws away the decimal part. To get ${exact}, one of them must be a decimal number (${a} / ${b}.0).`,
  floorDivision: (a, b, res, exact) => `${a} // ${b} is ${res}: // divides and throws away the decimal part (${a} / ${b} would be ${exact}).`,
  floatPrecision: (name, value) =>
    `${name} became ${value}, not a round number: the computer stores decimal numbers in binary, and some, like 0.1, do not fit exactly. That is why you do not compare decimal numbers with ==.`,
  overflow: (name, from, to) =>
    `${name} went past the largest value an int can hold (${from > 0 ? '2147483647' : '-2147483648'}) and wrapped around to ${to}. This is called overflow; for bigger numbers, use long.`,
  shadowStarted: (name, inner, outer) =>
    `Now there are two variables called ${name}: the one in this block (${inner}) hides the outer one (${outer}). Until the block ends, ${name} means the inner one.`,
  shadowEnded: (name, value) => `The block ended and the inner ${name} no longer exists: ${name} is the outer one again (${value}).`,
  shadowField: (name, owner) =>
    `${name} is the parameter, not the object's field: the field is ${owner}.${name}. They share a name, but they are different variables.`,
  rangeNarrowed: (arr, from, to, dropped) =>
    `The search discarded ${enPositions(dropped)} of ${arr}: now it only looks from ${from} to ${to}.`,
  rangeEmpty: (arr) => `No position of ${arr} is left to look at: the search ended without finding it.`,
  textCreated: (name, n) => `The text ${name} was created with ${count(n, 'letter', 'letters')}${n === 0 ? ' (empty)' : ''}.`,
  textAppend: (name, letter, middle) =>
    `${name} got ${letter} ${middle ? 'in the middle' : 'at the end'}. Actually, + created a new text joining the two: a text does not change after it is created, the variable just holds the new one.`,
  textChanged: (name, n) => `${name} now holds another text, with ${count(n, 'letter', 'letters')}.`,
  forAhead: (phase, code, vars) => {
    const values = enList(vars.map((v) => `${v.name} at ${v.value}`));
    if (phase === 'start') return `The loop starts ${values ? `with ${values}` : `by running ${code}`}; then the condition is tested.`;
    return `First ${code} runs${values ? `, which leaves ${values}` : ''}; only then is the condition tested.`;
  },
  conditionResult: (kw, line, result, first) => {
    const loop = (runs: boolean) => (runs ? (first ? 'the loop runs' : 'the loop runs once more') : first ? 'the loop never runs' : 'the loop ends');
    const gives = `The condition on line ${line} will be ${result ? 'true' : 'false'}`;
    if (kw === 'until') return `${gives}. The until repeats until it is true: ${loop(!result)}.`;
    if (kw === 'unless') return `${gives}. The unless is the opposite of the if: the program will ${result ? 'skip its block' : 'enter it'}.`;
    const then = kw === 'while' || kw === 'for' ? loop(result) : `the program will ${result ? `enter the ${kw}` : `skip the ${kw} block`}`;
    return `${gives}: ${then}.`;
  },
  shortCircuit: (part, value) =>
    `Since ${part} was ${value ? 'true' : 'false'}, the rest of the condition is not even tested: the result is already decided.`,
  storesInCondition: (name, value, equals) => `Careful: a single = stores ${value} in ${name} instead of comparing. To compare, write ${name} ${equals} ${value}.`,
  mapCreated: (name, n) => `The dictionary ${name} was created ${n === 0 ? 'empty' : `with ${count(n, 'key', 'keys')}`}.`,
  describeMap: (name, n) => `${name} is a dictionary ${n === 0 ? 'that is empty' : `with ${count(n, 'key', 'keys')}`}`,
  mapPutNew: (name, key, value) => `The key ${key} was added to ${name}, with the value ${value}.`,
  mapUpdated: (name, key, from, to) => `${name}[${key}] changed from ${from} to ${to}: the key already existed, only the value was replaced.`,
  mapRemoved: (name, key) => `The key ${key} was removed from ${name}.`,
  identityTrap: (expr, result, a, b, fix) =>
    `${expr} was ${result ? 'true' : 'false'} even though ${a} and ${b} are equal inside: this operator asks whether it is the same object, and they are two different objects. ${fix ? `To compare the contents, use ${fix}.` : 'To compare the contents, compare field by field.'}`,
  stringPool: (expr, a, b) =>
    `${expr} was true, but only because ${a} and ${b} are the same text written in the code, which Java keeps only once. With text read from input or built with +, it would be false: compare texts with ${a}.equals(${b}).`,
  identitySame: (expr, a, b) => `${expr}: ${a} and ${b} point to the same object, so of course they are equal.`,
  contentEqual: (expr, a, b, identityExpr) =>
    `${expr} was true: the contents are equal, even though they are two different objects in memory (${identityExpr} would be false).`,
  equalsNotWritten: (expr, cls, lang) =>
    `${expr} was false even with the same contents: class ${cls} did not write ${eqName(lang)}, so it uses the inherited one, which only asks whether it is the same object, like ${lang === 'python' ? 'is' : '=='}.`,
  arrayEqualsIsIdentity: (expr, a, b, lang) =>
    `${expr} was false even with the same positions: ${lang === 'csharp' ? 'Equals' : 'equals'} on an array only asks whether it is the same array. To compare position by position, use ${lang === 'csharp' ? `${a}.SequenceEqual(${b})` : `Arrays.equals(${a}, ${b})`}.`,
  discardedText: (name, call, value, fix) =>
    `${call} created a new text, but nobody kept it: ${name} is still ${value}. A text never changes after it is created; to keep the new one, write ${fix}`,
  discardedList: (name, call, fix) =>
    `${call} created a new list, but nobody kept it: ${name} is unchanged. To keep it, write ${fix}`,
  inPlace: (name, call, other) =>
    `${call} changed ${name} itself, without creating another list.${other ? ` That is why ${other}, which is the same list, changed too.` : ' Anything that points to it sees the change too.'}`,
  newCopy: (target, source, expr) =>
    `${expr} created a new list for ${target}: ${source} stays as it was, and changing one does not change the other.`,
  newText: (target, source, expr, value) =>
    `${expr} created a new text and stored it in ${target}. ${source} is still ${value}: a text never changes after it is created.`,
};

export const MESSAGES: Record<Language, Messages> = { pt, en };
