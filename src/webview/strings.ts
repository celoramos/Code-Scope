import type { Language } from '../model/messages';

/**
 * Textos do painel. Os do HTML entram direto no modelo da página; os do
 * script vão como JSON e usam {0}, {1}... no lugar dos valores.
 */
export interface PanelStrings {
  html: {
    lang: string;
    emptyIdle: string;
    /** O nome da variável no desenho da tela inicial. */
    artName: string;
    /** Passos da tela inicial; podem ter <kbd>. */
    emptySteps: [string, string, string];
    brokenFix: string;
    run: string;
    /** Entre o botão de rodar e os passos com breakpoint. */
    runOr: string;
    lessonEnd: string;
    lessonList: string;
    lessonRestore: string;
    controls: string;
    screen: string;
    askTitle: string;
    askSend: string;
    askTerminal: string;
    history: string;
    previous: string;
    previousTitle: string;
    gotoStep: string;
    next: string;
    nextTitle: string;
    live: string;
    sessionEnded: string;
    explanation: string;
    variables: string;
    arrays: string;
    objects: string;
    maps: string;
    callTree: string;
    predictMode: string;
    predictSave: string;
    yes: string;
    no: string;
    saveImage: string;
    saveGif: string;
    feedback: string;
    /** Nome do grupo de botões que troca o idioma, para o leitor de tela. */
    language: string;
    installDebugger: string;
    savePage: string;
    savePageTitle: string;
    saveSession: string;
    openSession: string;
    compareSession: string;
    closeCompare: string;
    detailsMode: string;
    more: string;
    find: string;
    findPrevious: string;
    findNext: string;
    exercise: string;
    notes: string;
    details: string;
  };
  script: Record<
    | 'idle'
    | 'running'
    | 'ended'
    | 'starting'
    | 'runFile'
    | 'runAgain'
    | 'trailStart'
    | 'trailContinue'
    | 'trailAbout'
    | 'trailProgress'
    | 'lessonTitle'
    | 'lessonDone'
    | 'lessonNext'
    | 'nextStep'
    | 'stepInto'
    | 'play'
    | 'pause'
    | 'screenHidden'
    | 'screenHidden1'
    | 'askAnswer'
    | 'kindInteger'
    | 'kindDecimal'
    | 'kindNumber'
    | 'kindText'
    | 'kindLetter'
    | 'kindBoolean'
    | 'kindNone'
    | 'kindFunction'
    | 'kindAddress'
    | 'lastLine'
    | 'step'
    | 'noArrays'
    | 'slow'
    | 'executed'
    | 'nextLine'
    | 'stackLabel'
    | 'stackRule'
    | 'queueLabel'
    | 'queueRule'
    | 'dequeLabel'
    | 'dequeRule'
    | 'deque'
    | 'heap'
    | 'heapRule'
    | 'heapLevels'
    | 'arrayLabel'
    | 'exit'
    | 'entry'
    | 'item'
    | 'items'
    | 'position'
    | 'positions'
    | 'partial'
    | 'list'
    | 'set'
    | 'emptySet'
    | 'setItemLabel'
    | 'stack'
    | 'queue'
    | 'emptyCollection'
    | 'collectionCount'
    | 'empty'
    | 'top'
    | 'front'
    | 'back'
    | 'frontAndBack'
    | 'and'
    | 'matrixLabel'
    | 'row'
    | 'rows'
    | 'column'
    | 'columns'
    | 'pointedBy'
    | 'traceTitle'
    | 'traceSteps'
    | 'traceSteps1'
    | 'traceStep'
    | 'traceLine'
    | 'traceGoto'
    | 'traceCall'
    | 'traceHidden'
    | 'traceHidden1'
    | 'missing'
    | 'missingLabel'
    | 'callsTitle'
    | 'callsCount'
    | 'callsCount1'
    | 'callsRule'
    | 'callsRuleBack'
    | 'callsRuleBroken'
    | 'callLine'
    | 'programFrame'
    | 'returned'
    | 'finished'
    | 'callRunning'
    | 'callsBelow'
    | 'callsBelowOne'
    | 'paused'
    | 'leftStack'
    | 'interrupted'
    | 'unnamedFunction'
    | 'itemsFrame'
    | 'classFrame'
    | 'fieldsFrame'
    | 'staticsFrame'
    | 'moduleFrame'
    | 'sameArray'
    | 'pointsToNull'
    | 'linkedTitle'
    | 'treeTitle'
    | 'oneNode'
    | 'nodes'
    | 'cycle'
    | 'noVariable'
    | 'objectLabel'
    | 'truncated'
    | 'emptyMap'
    | 'oneKey'
    | 'keys'
    | 'mapKey'
    | 'mapValue'
    | 'condTitle'
    | 'condTrue'
    | 'condFalse'
    | 'condUnknown'
    | 'condSkipped'
    | 'condAnd'
    | 'condOr'
    | 'condResult'
    | 'statsComparisons'
    | 'statsSwaps'
    | 'statsComparison1'
    | 'statsSwap1'
    | 'locale'
    | 'costTitle'
    | 'costCurve'
    | 'costAt'
    | 'costProgram'
    | 'costProgramRow'
    | 'comparing'
    | 'outside'
    | 'hides'
    | 'outOfScope'
    | 'callTreeTitle'
    | 'callTreeMeta'
    | 'callTreeRule'
    | 'callTreeRepeated'
    | 'graphMeta'
    | 'graphLabel'
    | 'legendVisited'
    | 'legendCurrent'
    | 'legendWaiting'
    | 'text'
    | 'letter'
    | 'letters'
    | 'emptyText'
    | 'predictQuestion'
    | 'predictSaved'
    | 'predictRight'
    | 'predictWrong'
    | 'predictScore'
    | 'predictOff'
    | 'predictEnter'
    | 'predictAgain'
    | 'predictWasTrue'
    | 'predictWasFalse'
    | 'predictRightChoice'
    | 'predictWrongChoice'
    | 'predictRounds'
    | 'predictRoundsSaved'
    | 'predictRoundsRight'
    | 'predictRoundsWrong'
    | 'round'
    | 'rounds'
    | 'exerciseTitle'
    | 'exerciseDone'
    | 'exercisePending'
    | 'exerciseCheck'
    | 'exerciseMissing'
    | 'notesTitle'
    | 'detailsTitle'
    | 'findMiss'
    | 'missingDebugger'
    | 'gifProgress'
    | 'gifSampled'
    | 'compareTitle'
    | 'compareCurrent'
    | 'compareSaved'
    | 'compareSteps'
    | 'compareComparisons'
    | 'compareSwaps'
    | 'compareFewer'
    | 'compareSame',
    string
  >;
}

const pt: PanelStrings = {
  html: {
    lang: 'pt-BR',
    emptyIdle: 'Pronto para visualizar',
    artName: 'idade',
    emptySteps: [
      'Coloque um breakpoint no seu programa.',
      'Inicie o debug com <kbd>F5</kbd>.',
      'Avance linha a linha com <kbd>F10</kbd>.',
    ],
    brokenFix: 'Corrija a linha no editor e rode de novo.',
    run: 'Ver rodando',
    runOr: 'Ou escolha em que linha parar:',
    lessonEnd: 'Você terminou os primeiros passos. Agora crie um arquivo seu e clique em Ver rodando.',
    lessonList: 'Todas as lições',
    lessonRestore: 'Voltar o arquivo como era',
    controls: 'Andar pelo programa',
    screen: 'Tela do programa',
    askTitle: 'O programa está esperando você digitar',
    askSend: 'Enviar',
    askTerminal: 'Clique no terminal, embaixo do código, escreva a resposta e aperte Enter.',
    history: 'Histórico de passos',
    previous: 'Passo anterior',
    previousTitle: 'Passo anterior (seta esquerda)',
    gotoStep: 'Ir para o passo',
    next: 'Próximo passo',
    nextTitle: 'Próximo passo (seta direita)',
    live: 'Voltar ao passo mais recente',
    sessionEnded: 'sessão encerrada',
    explanation: 'O que mudou',
    variables: 'Variáveis',
    arrays: 'Arrays',
    objects: 'Objetos',
    maps: 'Dicionários',
    callTree: 'Árvore de recursão',
    predictMode: 'Adivinhar antes',
    predictSave: 'Guardar palpite',
    yes: 'Sim',
    no: 'Não',
    saveImage: 'Salvar imagem',
    saveGif: 'Salvar GIF',
    feedback: 'Achou algo confuso? Conte para a gente',
    language: 'Idioma do Code Scope',
    installDebugger: 'Ver a extensão',
    savePage: 'Salvar página',
    savePageTitle: 'Um arquivo que abre em qualquer navegador, com o código e os passos',
    saveSession: 'Salvar sessão',
    openSession: 'Abrir sessão salva',
    compareSession: 'Comparar',
    closeCompare: 'Fechar comparação',
    detailsMode: 'Detalhes',
    more: 'Mais opções',
    find: 'Variável ou texto da linha',
    findPrevious: 'Passo anterior que combina',
    findNext: 'Próximo passo que combina',
    exercise: 'Exercício',
    notes: 'Notas do professor',
    details: 'Detalhes do passo',
  },
  script: {
    idle: 'Pronto para visualizar',
    running: 'Aguardando um breakpoint',
    ended: 'O programa terminou sem parar. Coloque um breakpoint e rode de novo.',
    starting: 'Abrindo o programa...',
    runFile: '{0} abre já parado na primeira linha.',
    runAgain: 'Rodar de novo',
    trailStart: 'Começar os primeiros passos',
    trailContinue: 'Continuar: {0}',
    trailAbout: 'Nunca programou? São {0} lições curtas.',
    trailProgress: '{0} de {1} desafios feitos.',
    lessonTitle: 'Lição {0} de {1}: {2}',
    lessonDone: '{0} (desafio feito)',
    lessonNext: 'Próxima lição: {0}',
    nextStep: 'Próxima linha',
    stepInto: 'Entrar em {0}()',
    play: 'Rodar devagar',
    pause: 'Pausar',
    screenHidden: 'As {0} linhas mais antigas não aparecem.',
    screenHidden1: 'A linha mais antiga não aparece.',
    askAnswer: 'Sua resposta',
    kindInteger: 'inteiro',
    kindDecimal: 'decimal',
    kindNumber: 'número',
    kindText: 'texto',
    kindLetter: 'letra',
    kindBoolean: 'verdadeiro ou falso',
    kindNone: 'vazio',
    kindFunction: 'função',
    kindAddress: 'endereço',
    lastLine: 'Última',
    step: 'Passo {0} de {1}',
    noArrays: 'Nenhuma variável para desenhar neste ponto.',
    slow: 'O debugger está demorando para responder. Se ele não voltar, pare o programa e rode de novo.',
    executed: 'Executou',
    nextLine: 'Próxima',
    stackLabel: 'Pilha {0}, do fundo para o topo',
    stackRule: 'Último a entrar, primeiro a sair.',
    queueLabel: 'Fila {0}, da frente para o fim',
    queueRule: 'Primeiro a entrar, primeiro a sair.',
    dequeLabel: 'Deque {0}, da frente para o fim',
    dequeRule: 'Entra e sai pelas duas pontas.',
    deque: 'deque',
    heap: 'fila de prioridade',
    heapRule: 'A raiz é a primeira a sair, e cada pai vem antes dos filhos.',
    heapLevels: 'Heap {0} como árvore, nível por nível',
    arrayLabel: 'Posições de {0}',
    exit: 'saída',
    entry: 'entrada',
    item: 'item',
    items: 'itens',
    position: 'posição',
    positions: 'posições',
    partial: '{0} de {1} {2}',
    list: 'lista',
    set: 'conjunto',
    emptySet: 'conjunto vazio',
    setItemLabel: '{0} contém {1}',
    stack: 'pilha',
    queue: 'fila',
    emptyCollection: '{0} vazia',
    collectionCount: '{0}, {1}',
    empty: 'vazia',
    top: 'topo',
    front: 'frente',
    back: 'fim',
    frontAndBack: 'frente e fim',
    and: ' e ',
    matrixLabel: 'Matriz {0}',
    row: 'linha',
    rows: 'linhas',
    column: 'coluna',
    columns: 'colunas',
    pointedBy: '{0}, apontada por {1}',
    traceTitle: 'Teste de mesa',
    traceSteps: '{0} passos',
    traceSteps1: '1 passo',
    traceStep: 'Passo',
    traceLine: 'Linha',
    traceGoto: 'Ir para o passo {0}',
    traceCall: 'Chamada',
    traceHidden: 'Os {0} passos mais antigos não aparecem.',
    traceHidden1: 'O passo mais antigo não aparece.',
    missing: 'não existe',
    missingLabel: '{0}[{1}] não existe',
    callsTitle: 'Pilha de chamadas',
    callsCount: '{0} chamadas',
    callsCount1: '1 chamada',
    callsRule: 'A chamada de cima é a que está rodando; as de baixo esperam ela terminar.',
    callsRuleBack: 'Quem saiu da pilha devolveu a vez a quem chamou, que continua de onde parou.',
    callsRuleBroken: 'Um erro tirou da pilha quem ainda não tinha chegado ao fim.',
    callLine: 'linha {0}',
    programFrame: 'código principal',
    returned: 'devolveu {0}',
    finished: 'terminou',
    callRunning: 'rodando',
    callsBelow: 'mais {0} chamadas esperando embaixo',
    callsBelowOne: 'mais 1 chamada esperando embaixo',
    paused: 'pausou',
    leftStack: 'saiu da pilha',
    interrupted: 'foi interrompida',
    unnamedFunction: 'função sem nome',
    itemsFrame: 'itens da linha',
    classFrame: 'classe {0}',
    fieldsFrame: 'campos {0}',
    staticsFrame: 'static {0}',
    moduleFrame: 'arquivo {0}',
    sameArray: 'o mesmo array',
    pointsToNull: 'não aponta para nenhum objeto (null)',
    linkedTitle: 'Lista ligada de {0}',
    treeTitle: 'Árvore de {0}',
    oneNode: '1 nó',
    nodes: '{0} nós',
    cycle: 'volta ao começo',
    noVariable: 'nenhuma variável aponta para ele',
    objectLabel: 'Objeto {0}, apontado por {1}',
    truncated: 'Campos não lidos: o painel lê no máximo 40 objetos por passo.',
    emptyMap: 'dicionário vazio',
    oneKey: '1 chave',
    keys: '{0} chaves',
    mapKey: 'chave',
    mapValue: 'valor',
    condTitle: 'A condição da linha {0}, antes de rodar',
    condTrue: 'verdadeiro',
    condFalse: 'falso',
    condUnknown: 'não dá para saber antes',
    condSkipped: 'nem é testada',
    condAnd: 'e',
    condOr: 'ou',
    condResult: 'resultado',
    statsComparisons: '{0} comparações entre posições',
    statsSwaps: '{0} trocas',
    statsComparison1: '1 comparação entre posições',
    statsSwap1: '1 troca',
    locale: 'pt-BR',
    costTitle: 'Quanto custa: n = {0} posições',
    costCurve: 'curva',
    costAt: 'n = {0}',
    costProgram: 'Cada curva mostra quantas comparações faz um algoritmo que cresce daquele jeito. Com {0} posições elas ficam perto; com 1000, um laço dentro de outro (n²) faz um milhão, e uma busca que descarta metade (log n) faz 10.',
    costProgramRow: 'este programa, até aqui',
    comparing: 'comparando',
    outside: 'fora da busca',
    hides: 'esconde a {0} de fora ({1})',
    outOfScope: 'saiu de escopo',
    callTreeTitle: 'Árvore de recursão',
    callTreeMeta: '{0} chamadas',
    callTreeRule: 'Cada chamada fica pendurada em quem a chamou. As de borda azul ainda estão rodando.',
    callTreeRepeated: '{0} foi calculada {1} vezes: a recursão refaz a mesma conta.',
    graphMeta: 'grafo, {0} nós e {1} ligações',
    graphLabel: 'Grafo {0} com os nós {1}; visitados: {2}',
    legendVisited: 'visitado',
    legendCurrent: 'atual',
    legendWaiting: 'esperando (ordem)',
    text: 'texto',
    letter: 'letra',
    letters: 'letras',
    emptyText: 'texto vazio',
    predictQuestion: 'Antes de ir para a próxima linha: quanto vai valer {0}?',
    predictSaved: 'Palpite guardado: {0} = {1}. Agora vá para a próxima linha.',
    predictEnter: 'Vai entrar no {0}? {1}',
    predictAgain: 'O laço vai dar mais uma volta? {0}',
    predictWasTrue: 'a condição é verdadeira',
    predictWasFalse: 'a condição é falsa',
    predictRightChoice: 'Acertou: {0}.',
    predictWrongChoice: 'Quase: {0}.',
    predictRounds: 'Quantas voltas este laço vai dar?',
    predictRoundsSaved: 'Palpite guardado: {0}. A resposta vem quando o laço acabar.',
    predictRoundsRight: 'Acertou! O laço da linha {0} deu {1}.',
    predictRoundsWrong: 'Quase: o laço da linha {0} deu {1}, e o seu palpite foi {2}.',
    round: '1 volta',
    rounds: '{0} voltas',
    predictRight: 'Acertou! {0} ficou {1}.',
    predictWrong: 'Quase: {0} ficou {1}, e o seu palpite foi {2}.',
    predictScore: '{0} de {1} palpites certos',
    predictOff: 'Modo de adivinhar desligado',
    exerciseTitle: 'Exercício',
    exerciseDone: 'Objetivo alcançado no passo {0}.',
    exercisePending: 'Ainda não: conserte o código e rode de novo, ou continue andando.',
    exerciseCheck: '{0} = {1}',
    exerciseMissing: '{0}: esperado {1}, ainda não existe',
    notesTitle: 'Nota do professor',
    detailsTitle: 'Detalhes',
    missingDebugger: 'Para debugar este arquivo, falta instalar a extensão {0}.',
    findMiss: 'Nenhum outro passo combina com "{0}".',
    gifProgress: 'Gerando o GIF: passo {0} de {1}',
    gifSampled: 'O GIF mostra {0} dos {1} passos.',
    compareTitle: 'Comparação',
    compareCurrent: 'Esta sessão',
    compareSaved: 'Salva',
    compareSteps: 'Passos',
    compareComparisons: 'Comparações',
    compareSwaps: 'Trocas',
    compareFewer: '{0} fez {1} comparações a menos.',
    compareSame: 'As duas fizeram o mesmo número de comparações.',
  },
};

const en: PanelStrings = {
  html: {
    lang: 'en',
    emptyIdle: 'Ready to visualize',
    artName: 'age',
    emptySteps: [
      'Set a breakpoint in your program.',
      'Start debugging with <kbd>F5</kbd>.',
      'Step line by line with <kbd>F10</kbd>.',
    ],
    brokenFix: 'Fix the line in the editor and run it again.',
    run: 'Watch it run',
    runOr: 'Or choose which line to stop at:',
    lessonEnd: 'You finished the first steps. Now create a file of your own and click Watch it run.',
    lessonList: 'All lessons',
    lessonRestore: 'Restore the original file',
    controls: 'Move through the program',
    screen: 'Program screen',
    askTitle: 'The program is waiting for you to type',
    askSend: 'Send',
    askTerminal: 'Click the terminal below the code, type your answer and press Enter.',
    history: 'Step history',
    previous: 'Previous step',
    previousTitle: 'Previous step (left arrow)',
    gotoStep: 'Go to step',
    next: 'Next step',
    nextTitle: 'Next step (right arrow)',
    live: 'Back to the latest step',
    sessionEnded: 'session ended',
    explanation: 'What changed',
    variables: 'Variables',
    arrays: 'Arrays',
    objects: 'Objects',
    maps: 'Dictionaries',
    callTree: 'Recursion tree',
    predictMode: 'Guess first',
    predictSave: 'Save guess',
    yes: 'Yes',
    no: 'No',
    saveImage: 'Save image',
    saveGif: 'Save GIF',
    feedback: 'Something confusing? Tell us',
    language: 'Code Scope language',
    installDebugger: 'See the extension',
    savePage: 'Save page',
    savePageTitle: 'A file that opens in any browser, with the code and the steps',
    saveSession: 'Save session',
    openSession: 'Open saved session',
    compareSession: 'Compare',
    closeCompare: 'Close comparison',
    detailsMode: 'Details',
    more: 'More options',
    find: 'Variable or line text',
    findPrevious: 'Previous matching step',
    findNext: 'Next matching step',
    exercise: 'Exercise',
    notes: 'Teacher notes',
    details: 'Step details',
  },
  script: {
    idle: 'Ready to visualize',
    running: 'Waiting for a breakpoint',
    ended: 'The program finished without stopping. Set a breakpoint and run it again.',
    starting: 'Opening the program...',
    runFile: '{0} opens already stopped at the first line.',
    runAgain: 'Run again',
    trailStart: 'Start the first steps',
    trailContinue: 'Continue: {0}',
    trailAbout: 'Never coded before? There are {0} short lessons.',
    trailProgress: '{0} of {1} challenges done.',
    lessonTitle: 'Lesson {0} of {1}: {2}',
    lessonDone: '{0} (challenge done)',
    lessonNext: 'Next lesson: {0}',
    nextStep: 'Next line',
    stepInto: 'Go into {0}()',
    play: 'Run slowly',
    pause: 'Pause',
    screenHidden: 'The {0} oldest lines are not shown.',
    screenHidden1: 'The oldest line is not shown.',
    askAnswer: 'Your answer',
    kindInteger: 'whole number',
    kindDecimal: 'decimal',
    kindNumber: 'number',
    kindText: 'text',
    kindLetter: 'letter',
    kindBoolean: 'true or false',
    kindNone: 'empty',
    kindFunction: 'function',
    kindAddress: 'address',
    lastLine: 'Last',
    step: 'Step {0} of {1}',
    noArrays: 'Nothing to draw at this point.',
    slow: 'The debugger is taking a while to answer. If it does not come back, stop the program and run it again.',
    executed: 'Ran',
    nextLine: 'Next',
    stackLabel: 'Stack {0}, from bottom to top',
    stackRule: 'Last in, first out.',
    queueLabel: 'Queue {0}, from front to back',
    queueRule: 'First in, first out.',
    dequeLabel: 'Deque {0}, from front to back',
    dequeRule: 'Items enter and leave at both ends.',
    deque: 'deque',
    heap: 'priority queue',
    heapRule: 'The root leaves first, and every parent comes before its children.',
    heapLevels: 'Heap {0} as a tree, level by level',
    arrayLabel: 'Positions of {0}',
    exit: 'exit',
    entry: 'entry',
    item: 'item',
    items: 'items',
    position: 'position',
    positions: 'positions',
    partial: '{0} of {1} {2}',
    list: 'list',
    set: 'set',
    emptySet: 'empty set',
    setItemLabel: '{0} contains {1}',
    stack: 'stack',
    queue: 'queue',
    emptyCollection: 'empty {0}',
    collectionCount: '{0}, {1}',
    empty: 'empty',
    top: 'top',
    front: 'front',
    back: 'back',
    frontAndBack: 'front and back',
    and: ' and ',
    matrixLabel: 'Matrix {0}',
    row: 'row',
    rows: 'rows',
    column: 'column',
    columns: 'columns',
    pointedBy: '{0}, pointed to by {1}',
    traceTitle: 'Trace table',
    traceSteps: '{0} steps',
    traceSteps1: '1 step',
    traceStep: 'Step',
    traceLine: 'Line',
    traceGoto: 'Go to step {0}',
    traceCall: 'Call',
    traceHidden: 'The {0} oldest steps are not shown.',
    traceHidden1: 'The oldest step is not shown.',
    missing: 'missing',
    missingLabel: '{0}[{1}] does not exist',
    callsTitle: 'Call stack',
    callsCount: '{0} calls',
    callsCount1: '1 call',
    callsRule: 'The top call is the one running; the ones below wait for it to finish.',
    callsRuleBack: 'The call that left the stack gave the turn back to its caller, which goes on from where it stopped.',
    callsRuleBroken: 'An error took off the stack the calls that had not reached their end.',
    callLine: 'line {0}',
    programFrame: 'main program',
    returned: 'returned {0}',
    finished: 'finished',
    callRunning: 'running',
    callsBelow: '{0} more calls waiting below',
    callsBelowOne: '1 more call waiting below',
    paused: 'paused',
    leftStack: 'left the stack',
    interrupted: 'was interrupted',
    unnamedFunction: 'unnamed function',
    itemsFrame: 'items of the line',
    classFrame: 'class {0}',
    fieldsFrame: '{0} fields',
    staticsFrame: '{0} static',
    moduleFrame: 'file {0}',
    sameArray: 'the same array',
    pointsToNull: 'points to no object (null)',
    linkedTitle: 'Linked list of {0}',
    treeTitle: 'Tree of {0}',
    oneNode: '1 node',
    nodes: '{0} nodes',
    cycle: 'back to the start',
    noVariable: 'no variable points to it',
    objectLabel: '{0} object, pointed to by {1}',
    truncated: 'Fields not read: the panel reads at most 40 objects per step.',
    emptyMap: 'empty dictionary',
    oneKey: '1 key',
    keys: '{0} keys',
    mapKey: 'key',
    mapValue: 'value',
    condTitle: 'The condition on line {0}, before it runs',
    condTrue: 'true',
    condFalse: 'false',
    condUnknown: 'cannot tell beforehand',
    condSkipped: 'not even tested',
    condAnd: 'and',
    condOr: 'or',
    condResult: 'result',
    statsComparisons: '{0} comparisons between positions',
    statsSwaps: '{0} swaps',
    statsComparison1: '1 comparison between positions',
    statsSwap1: '1 swap',
    locale: 'en',
    costTitle: 'How much it costs: n = {0} positions',
    costCurve: 'curve',
    costAt: 'n = {0}',
    costProgram: 'Each curve shows how many comparisons an algorithm that grows that way makes. With {0} positions they are close; with 1000, a loop inside a loop (n²) makes a million, and a search that discards half (log n) makes 10.',
    costProgramRow: 'this program, so far',
    comparing: 'being compared',
    outside: 'outside the search',
    hides: 'hides the outer {0} ({1})',
    outOfScope: 'out of scope',
    callTreeTitle: 'Recursion tree',
    callTreeMeta: '{0} calls',
    callTreeRule: 'Each call hangs from the one that made it. The ones with a blue border are still running.',
    callTreeRepeated: '{0} was computed {1} times: the recursion redoes the same work.',
    graphMeta: 'graph, {0} nodes and {1} edges',
    graphLabel: 'Graph {0} with nodes {1}; visited: {2}',
    legendVisited: 'visited',
    legendCurrent: 'current',
    legendWaiting: 'waiting (order)',
    text: 'text',
    letter: 'letter',
    letters: 'letters',
    emptyText: 'empty text',
    predictQuestion: 'Before you go to the next line: what will {0} be?',
    predictSaved: 'Guess saved: {0} = {1}. Now go to the next line.',
    predictEnter: 'Will it go into the {0}? {1}',
    predictAgain: 'Will the loop go around again? {0}',
    predictWasTrue: 'the condition is true',
    predictWasFalse: 'the condition is false',
    predictRightChoice: 'Right: {0}.',
    predictWrongChoice: 'Close: {0}.',
    predictRounds: 'How many rounds will this loop do?',
    predictRoundsSaved: 'Guess saved: {0}. The answer comes when the loop ends.',
    predictRoundsRight: 'Right! The loop on line {0} did {1}.',
    predictRoundsWrong: 'Close: the loop on line {0} did {1}, and your guess was {2}.',
    round: '1 round',
    rounds: '{0} rounds',
    predictRight: 'Right! {0} became {1}.',
    predictWrong: 'Close: {0} became {1}, and your guess was {2}.',
    predictScore: '{0} of {1} guesses right',
    predictOff: 'Guess mode off',
    exerciseTitle: 'Exercise',
    exerciseDone: 'Goal reached at step {0}.',
    exercisePending: 'Not yet: fix the code and run again, or keep stepping.',
    exerciseCheck: '{0} = {1}',
    exerciseMissing: '{0}: expected {1}, does not exist yet',
    notesTitle: 'Teacher note',
    detailsTitle: 'Details',
    missingDebugger: 'To debug this file, install the {0} extension.',
    findMiss: 'No other step matches "{0}".',
    gifProgress: 'Building the GIF: step {0} of {1}',
    gifSampled: 'The GIF shows {0} of the {1} steps.',
    compareTitle: 'Comparison',
    compareCurrent: 'This session',
    compareSaved: 'Saved',
    compareSteps: 'Steps',
    compareComparisons: 'Comparisons',
    compareSwaps: 'Swaps',
    compareFewer: '{0} made {1} fewer comparisons.',
    compareSame: 'Both made the same number of comparisons.',
  },
};

/** Onde a pessoa conta o que achou. O painel nunca envia nada sozinho. */
export const FEEDBACK_URL = 'https://github.com/celoramos/Code-Scope/issues/new/choose';

export const PANEL_STRINGS: Record<Language, PanelStrings> = { pt, en };

/** Aviso depois de salvar a imagem, o GIF ou a sessão. */
export function fileSaved(language: Language, path: string): string {
  return language === 'pt' ? `Arquivo salvo: ${path}` : `File saved: ${path}`;
}

/** Aviso quando o arquivo escolhido não é uma sessão do Code Scope. */
export function invalidSession(language: Language): string {
  return language === 'pt' ? 'Esse arquivo não é uma sessão salva do Code Scope.' : 'That file is not a saved Code Scope session.';
}

/** Título da janela de escolher a sessão. */
export function pickSession(language: Language, compare: boolean): string {
  if (language === 'pt') return compare ? 'Escolha a sessão para comparar' : 'Escolha a sessão salva';
  return compare ? 'Pick the session to compare' : 'Pick the saved session';
}

/** Aviso quando o debugger não responde às perguntas sobre as variáveis. */
export function readError(language: Language, err: unknown): string {
  return language === 'pt'
    ? `Não consegui ler as variáveis deste passo: ${String(err)}`
    : `Could not read the variables for this step: ${String(err)}`;
}

/** Textos da trilha fora do painel. */
export function trailStrings(language: Language) {
  return language === 'pt'
    ? {
        pickLanguage: 'Em que linguagem você quer começar?',
        lessons: 'Primeiros passos',
        change: 'Mudar de linguagem',
        done: 'desafio feito',
        restore: 'Voltar esta lição como era? O que você mudou nela será perdido.',
        restoreYes: 'Voltar como era',
      }
    : {
        pickLanguage: 'Which language do you want to start with?',
        lessons: 'First steps',
        change: 'Change the language',
        done: 'challenge done',
        restore: 'Restore this lesson? What you changed in it will be lost.',
        restoreYes: 'Restore',
      };
}

/** A execução aberta no navegador, fora do editor. */
export const VIEWER_STRINGS = {
  pt: {
    pageTitle: 'Code Scope: execução gravada',
    title: (file: string) => `${file}, passo a passo`,
    description: 'Uma execução gravada no Code Scope: o código rodando linha a linha, com as variáveis e a explicação de cada passo.',
    idle: 'Abra uma execução salva',
    note: 'O arquivo abre aqui, no seu navegador, e não é enviado para lugar nenhum.',
    brokenLink: 'Este link chegou incompleto. Peça para enviarem de novo, ou abra o arquivo da sessão.',
    madeWith: 'Feito com o Code Scope',
    projectUrl: 'https://github.com/celoramos/Code-Scope/blob/main/README.pt-br.md',
  },
  en: {
    pageTitle: 'Code Scope: recorded run',
    title: (file: string) => `${file}, step by step`,
    description: 'A run recorded in Code Scope: the code running line by line, with the variables and an explanation of each step.',
    idle: 'Open a saved run',
    note: 'The file opens here, in your browser, and is not sent anywhere.',
    brokenLink: 'This link arrived incomplete. Ask for it again, or open the session file.',
    madeWith: 'Made with Code Scope',
    projectUrl: 'https://github.com/celoramos/Code-Scope#readme',
  },
} satisfies Record<Language, unknown>;

/** Avisos do botão "Ver rodando". */
export function runStrings(language: Language) {
  return language === 'pt'
    ? {
        cannotRun: 'O "Ver rodando" funciona com um arquivo Python, JavaScript, Java, PHP, Ruby, Rust, Dart ou Lua aberto no editor. Nas outras linguagens, coloque um breakpoint e aperte F5.',
        needsDebugger: (label: string) => `Para rodar este arquivo, falta instalar a extensão ${label}.`,
        seeExtension: 'Ver a extensão',
      }
    : {
        cannotRun: '"Watch it run" works with a Python, JavaScript, Java, PHP, Ruby, Rust, Dart or Lua file open in the editor. For other languages, set a breakpoint and press F5.',
        needsDebugger: (label: string) => `To run this file, install the ${label} extension.`,
        seeExtension: 'See the extension',
      };
}

/** Textos do comando "Abrir um exemplo". */
export function sampleStrings(language: Language) {
  return language === 'pt'
    ? {
        pickLanguage: 'Escolha a linguagem do exemplo',
        pickFolder: 'Onde salvar os exemplos? Uma pasta code-scope-<linguagem> é criada aqui.',
        saveHere: 'Salvar aqui',
        debugger: {
          java: 'precisa do Extension Pack for Java e de um JDK',
          javascript: 'precisa do Node.js 22 ou mais novo',
          python: 'precisa da extensão Python e do Python instalado',
        } as Record<string, string>,
      }
    : {
        pickLanguage: 'Pick the language of the sample',
        pickFolder: 'Where should the samples go? A code-scope-<language> folder is created here.',
        saveHere: 'Save here',
        debugger: {
          java: 'needs the Extension Pack for Java and a JDK',
          javascript: 'needs Node.js 22 or newer',
          python: 'needs the Python extension and Python installed',
        } as Record<string, string>,
      };
}
