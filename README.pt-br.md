# Code Scope

[English](README.md) | **Português**

O Code Scope mostra o código rodando, para quem está aprendendo a programar. Enquanto você debuga, um painel lateral desenha o seu programa e, a cada F10, anima o que mudou e explica em palavras simples. É o "quer que eu desenhe?" da programação.

Funciona com Java, JavaScript, TypeScript, Python, C#, C, C++, Go, PHP, Ruby, Rust, Dart e Lua. Roda no VS Code, no Cursor, no Windsurf, no VSCodium e no Antigravity, e no IntelliJ IDEA e no Android Studio (beta, só Java). O painel fica ao lado do seu código e usa as cores do seu tema. Não abre navegador, não precisa de conta e não envia nada para a internet. Gratuito e de código aberto ([MIT](LICENSE)).

> **Beta.** O Code Scope está no [Marketplace do VS Code](https://marketplace.visualstudio.com/items?itemName=code-scope.code-scope) e ainda é uma beta para as pessoas testarem e ajudarem a melhorar. Se algo parecer errado ou confuso, [abra uma issue](https://github.com/celoramos/Code-Scope/issues/new/choose): é a ajuda mais útil agora.

<p align="center">
  <img src="docs/video-pt.gif" alt="Code Scope explicando um erro de índice em 60 segundos" width="320">
</p>

<p align="center"><a href="docs/video-pt.mp4">Ver com som</a></p>

## O que aparece no painel

<p align="center">
  <img src="docs/demo-pt.gif" alt="Code Scope rodando o BubbleSort passo a passo" width="320">
</p>

### Primeiro dia de programação

Quem nunca programou começa por aqui, sem configurar nada:

- **Ver rodando:** abre o arquivo Python, JavaScript, Java, PHP, Ruby, Rust, Dart ou Lua já parado na primeira linha. Não precisa de breakpoint nem de `launch.json`.
- **Próxima linha e Rodar devagar:** o programa anda pelo próprio painel, uma linha por clique, ou sozinho, com tempo para ler cada passo.
- **Primeiros passos:** dez lições curtas, de escrever na tela até a primeira função. Cada uma tem um desafio que o painel confere, e o progresso fica guardado.
- **Variáveis como caixas:** nome em cima, valor dentro e o tipo embaixo (inteiro, texto, verdadeiro ou falso).
- **Tela do programa:** o que o `print` escreveu aparece no painel, com a parte nova marcada. Quando o programa espera você digitar, o painel avisa.
- **Erro antes de rodar:** faltou um parêntese, uma aspa ou os dois-pontos? O painel mostra a linha e diz o que falta, em vez da mensagem crua. Também avisa do `=` no lugar de `==`.
- **Palavras clicáveis:** variável, laço, condição, índice e outros termos das explicações abrem uma definição curta.

### Arrays, listas e matrizes

Um array é uma fileira de caixas. A caixa alterada pisca e fica marcada, e uma troca aparece como as duas caixas se cruzando, mesmo quando o código usa uma variável `temp` e leva dois passos. As variáveis que o código usa como posição, como `i`, `j`, `inicio` e `fim`, viram setas coloridas que deslizam embaixo das caixas. `soma = 2` não aponta para a posição 2.

Numa lista, o item novo surge e os seguintes abrem espaço; o que sai vai embora e os vizinhos fecham o buraco. Numa matriz, a linha e a coluna lidas pelo código ficam marcadas e a célula onde elas se cruzam ganha contorno; um array de três dimensões mostra uma matriz por camada. Num conjunto (`HashSet`, `set` do Python, `Set` do JavaScript), as caixas não têm índice, e adicionar um valor que já estava é explicado: conjunto não guarda repetidos.

| Matriz | Lista |
|:---:|:---:|
| <img src="docs/matriz-pt.gif" alt="Matriz com a linha i e a coluna j marcadas" width="320"> | <img src="docs/lista-pt.gif" alt="ArrayList recebendo um item no meio" width="320"> |

### Pilhas e filas

O painel reconhece o papel de uma coleção pelo jeito como o código usa ela. A pilha é uma torre: o item empilhado cai no topo e o desempilhado sobe e some, com a etiqueta "topo" acompanhando. A fila é uma esteira: o item entra pela direita e quem está na frente sai pela esquerda. Um deque (`addFirst` com `pollLast`, `appendleft` com `pop`) entra e sai pelas duas pontas. Uma fila de prioridade (`PriorityQueue`, `heapq`) mostra o array e os mesmos valores como árvore, nível por nível, e o texto diz quem entrou e quem está na raiz agora.

| Pilha | Fila |
|:---:|:---:|
| <img src="docs/pilha-pt.gif" alt="Pilha de pratos: push e pop pelo topo" width="320"> | <img src="docs/fila-pt.gif" alt="Fila do banco: entra pelo fim, sai pela frente" width="320"> |

### Condições, buscas e erros

Antes de um `if` ou de um laço rodar, a condição é quebrada em partes. Cada parte é marcada como verdadeira ou falsa, com os valores no lugar dos nomes (`ordenado[meio] == alvo (17 == 25)`), e as partes que o curto-circuito pula ficam apagadas. Depois que a linha roda, o texto diz por qual caminho o programa foi: "a condição da linha 8 foi falsa: o programa pulou o bloco do if".

Em buscas e ordenações, as posições comparadas ganham contorno, o pedaço do array que a busca já descartou fica apagado, e o painel conta comparações e trocas. Embaixo do contador, uma tabela põe a contagem do programa ao lado de log n, n, n log n e n², para o tamanho dele e para 1000 posições, onde um laço dentro de outro já faz um milhão de comparações.

Quando o programa quebra, o painel para no erro e explica em palavras simples, com uma dica de onde olhar e a mensagem original embaixo. Um índice fora do limite aparece como a posição que não existe, tracejada, depois do array. Dentro de um `catch`, o painel explica qual linha deu erro e que o resto do `try` não rodou. Quando o erro sai de uma função e é tratado em outra, ele também diz quais chamadas foram interrompidas no caminho, em Python, JavaScript, TypeScript, Java e C#.

| Busca binária | Erro explicado |
|:---:|:---:|
| <img src="docs/busca-pt.gif" alt="A condição com os valores, a posição comparada e a metade descartada" width="320"> | <img src="docs/erro-pt.gif" alt="Índice fora do limite: a posição que não existe" width="320"> |

### Funções, recursão e objetos

Quando uma função chama outra, ou a si mesma, a pilha de chamadas mostra um cartão por chamada, cada um com as próprias variáveis. Em Python, JavaScript, TypeScript, Java, C# e Ruby, a chamada que termina sai dizendo o que devolveu. Quando a recursão se divide em duas, como `fib(n - 1) + fib(n - 2)`, uma árvore de recursão mostra todas as chamadas, o valor que cada uma devolveu e quantas vezes a mesma conta foi refeita.

Objetos das classes que você escreveu viram cartões com as variáveis que apontam para eles. Dois nomes no mesmo cartão são duas variáveis no mesmo objeto, não uma cópia. Uma lista de objetos mostra cada objeto dentro da sua posição (`turma[1]` com nome e nota). Quando roda o método de uma subclasse, o painel diz por que foi aquela versão (polimorfismo). A lista, a pilha ou o dicionário que mora dentro do objeto é contada item por item: "6 foi empilhado no topo de this.pilha".

Em C e C++, o painel diz para onde cada ponteiro aponta, o valor que está lá e qual variável mudou quando a linha escreve por ele: "x mudou de 3 para 10, porque *p é x". O vetor e a matriz de `malloc` aparecem com os itens, e depois do `free` ele avisa que aquela memória não vale mais.

| Árvore de recursão | Lista de objetos |
|:---:|:---:|
| <img src="docs/recursao-pt.gif" alt="fib(4): todas as chamadas com o que devolveram" width="320"> | <img src="docs/objetos-pt.gif" alt="Cada aluno dentro da sua posição, com melhor apontando para um deles" width="320"> |

### Dicionários, árvores e grafos

Dicionários (`HashMap`, `dict`, objetos e `Map` do JavaScript) viram uma tabela de chave e valor: a chave nova entra deslizando e o valor trocado pisca. Um dicionário de listas que apontam para as próprias chaves vira grafo, com os visitados, o nó atual e a fila de uma busca em largura.

Lista ligada aparece como nós e setas, árvore binária como árvore.

| Árvore binária | Grafo |
|:---:|:---:|
| <img src="docs/arvore-pt.gif" alt="Uma árvore binária de busca crescendo uma inserção por vez" width="320"> | <img src="docs/grafo-pt.gif" alt="Busca em largura: visitados, atual e esperando" width="320"> |

### Exercícios e notas do professor

Exercícios e notas ficam em comentários no código, então quem ensina só precisa de um editor de texto. Funcionam em toda linguagem com comentários `//` ou `#`.

```java
// @exercicio Este laço tem um erro: a soma deveria dar 15.
// @espera soma = 15
int soma = 0;
// @nota Repare até onde o i vai.
for (int i = 0; i < numeros.length - 1; i++) {
```

O painel mostra o objetivo, confere cada `@espera` com os valores reais do programa e diz em que passo o objetivo foi alcançado. Um `@espera` pode citar uma variável, uma posição (`numeros[2]`) ou um array inteiro (`numeros = [1, 2, 3]`). Uma `@nota` aparece quando o programa para na linha abaixo dela, ou na própria linha quando vem depois do código. Em inglês, também valem `@exercise`, `@expect` e `@note`. Os exemplos `Exercicio` estão prontos para testar.

### Pegadinhas clássicas

O painel explica estas quando elas acontecem no seu programa:

- **Números:** divisão de inteiros, `0.1 + 0.2` e overflow.
- **`==` ou `equals`** (e `is` ou `==` no Python): o texto diz se a condição perguntou "é o mesmo objeto?" ou "tem o mesmo conteúdo?", como em `==` entre dois textos iguais no Java ou `equals` numa classe que não escreveu o seu.
- **Mudar no lugar ou criar outro:** `x.sort()` muda a própria lista, `sorted(x)`, `slice()` ou `Arrays.copyOf` criam outra, e `s.trim();` sozinho na linha cria um texto que ninguém guarda.
- **Escopo:** a variável que sai de escopo fica um passo, riscada, e a variável de um bloco que esconde outra de mesmo nome é marcada.
- **Texto:** um texto lido letra por letra vira uma fileira de letras com a seta do índice.

### Histórico e ferramentas extras

A linha do tempo mostra "Passo 7 de 13", com um controle deslizante para pular para qualquer passo; rever o histórico não volta a execução do programa. Um teste de mesa vai sendo preenchido, uma linha por passo e uma coluna por variável, como o feito no papel.

- **Adivinhar antes:** antes de uma linha rodar, o painel pergunta quanto a variável vai valer, se o programa vai entrar no `if`, se o laço dá mais uma volta ou quantas voltas ele vai dar. Depois diz se o palpite acertou e guarda o placar.
- **Modo apresentação:** o painel abre grande ao lado do código, com letra maior e animações mais lentas, pronto para projetar ou gravar.
- **Salvar imagem:** o passo atual vira um PNG, para slides, anotações ou para compartilhar.
- **Salvar GIF:** a execução inteira vira um GIF animado, com até 80 passos.
- **Salvar página:** a execução vira um arquivo `.html` que abre em qualquer navegador, sem instalar nada, com o código de um lado e os passos do outro. Bom para mandar para a turma ou para quem está ajudando você.
- **Salvar sessão:** a execução vira um arquivo que qualquer pessoa reabre com **Code Scope: Abrir uma sessão salva**, sem debugger. A página e a sessão levam o código e os valores do programa, e guardam o nome do arquivo-fonte, não as pastas.
- **Comparar:** esta execução ao lado de uma sessão salva, com passos, comparações e trocas. Salve um bubble sort, rode um quick sort e veja a diferença.
- **Detalhes:** acrescenta a visão técnica de cada passo, como `v[1]: 5 → 3`, embaixo das frases simples.
- **Buscar:** digite uma variável para ir aos passos em que ela mudou, ou qualquer texto para ir às linhas que o contêm.

Salvar, comparar e buscar ficam em **Mais opções**.

O painel, as explicações e as lições estão em português do Brasil e em inglês. Para trocar, clique em **Português** ou **English** no fim do painel, a qualquer momento, até no meio de uma execução. Enquanto você não escolhe, ele segue o seu editor. Com o editor em inglês num computador em português, ele começa em português.

*Capturas do painel feitas com dados de sessões reais dos debuggers (Java, JavaScript e Python), salvas com o próprio botão "Salvar imagem" do painel. As novas estão com o painel em inglês; em português, o painel mostra os mesmos textos traduzidos.*

## Linguagens

Cada linguagem tem um adaptador que traduz os valores do debugger para o painel. Em PHP, Ruby, Rust, Dart, Lua e nos debuggers sem adaptador, o painel diz o nome da variável que não sabe desenhar.

| Linguagem | O que você precisa | Estruturas | Situação |
|---|---|---|---|
| Java | [Extension Pack for Java](https://marketplace.visualstudio.com/items?itemName=vscjava.vscode-java-pack) e um JDK | arrays, matrizes, `ArrayList`, `Stack`, `Queue`, `ArrayDeque`, `HashMap`, objetos, listas ligadas, árvores | validada com o debugger real |
| JavaScript e TypeScript | Node.js 22 ou mais novo; o debugger vem no VS Code | arrays, matrizes, pilha, fila, objetos como dicionário, `Map`, instâncias de classe, listas ligadas, árvores | validada no Node e no Chrome |
| Python | [Extensão Python](https://marketplace.visualstudio.com/items?itemName=ms-python.python) e o Python | `list`, `tuple`, `deque`, `dict`, matrizes, pilha, fila, objetos, listas ligadas, árvores | validada com o debugger real |
| C# | [Extensão C#](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) e o .NET SDK | arrays, `List`, `Stack`, `Queue`, `Dictionary`, objetos, listas ligadas | validada com o debugger real |
| C e C++ | Windows e Linux: [extensão C/C++](https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools), um compilador e o gdb. macOS: [CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb) e as ferramentas de linha de comando da Apple | arrays, matrizes, ponteiros, memória de `malloc` e `new`, `struct` e classes, listas ligadas, árvores, `std::vector`, `std::string`, `std::map`, `std::set`, `std::stack`, `std::queue` | testadas com o debugger real: gdb no Windows e no Linux, CodeLLDB no macOS. No gdb, `std::vector` e `std::string` funcionam com ou sem pretty-printers; `std::map`, `std::set`, `std::stack` e `std::queue` precisam deles (`-enable-pretty-printing`). O CodeLLDB mostra todas |
| Go | [Extensão Go](https://marketplace.visualstudio.com/items?itemName=golang.go) e o Go | arrays, slices, matrizes, mapas, pilha, fila, structs, ponteiros, erros, interfaces, canais, listas ligadas | validada com o debugger real |
| PHP | [PHP Debug](https://marketplace.visualstudio.com/items?itemName=xdebug.php-debug), o PHP e o Xdebug | listas e dicionários (`array`), matrizes, pilha, fila, objetos, listas ligadas, árvores | testada com o debugger real |
| Ruby | [VSCode rdbg](https://marketplace.visualstudio.com/items?itemName=KoichiSasada.vscode-rdbg) e o Ruby | `Array`, `Hash`, `Set`, matrizes, pilha, fila, objetos, listas ligadas, árvores | testada com o debugger real. Depois de um breakpoint dentro de uma função, o rdbg pula linhas no F10: use o F11. Numa pasta com espaço no nome, ponha só o nome do arquivo no `script` do `launch.json` |
| Rust | [CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb) e o Rust | arrays, `Vec`, `VecDeque`, `HashMap`, `HashSet`, `String`, `struct`, `enum`, `Option`, listas ligadas com `Box` | testada com o debugger real. `BTreeMap` ainda não é desenhado. No Windows, use o toolchain GNU: com o MSVC faltam alguns valores ([limites](docs/limites-conhecidos.md)) |
| Dart | [Extensão Dart](https://marketplace.visualstudio.com/items?itemName=Dart-Code.dart-code) e o Dart ou o Flutter | `List`, `Map`, `Set`, matrizes, pilha, fila, objetos, listas ligadas, árvores | testada com o debugger real |
| Lua | [Lua Debug](https://marketplace.visualstudio.com/items?itemName=actboy168.lua-debug) | tabelas como lista, dicionário ou objeto, matrizes, pilha, fila, listas ligadas, árvores | testada com o debugger real (Lua 5.4) |

O botão **Ver rodando** funciona em Python, JavaScript, Java, PHP, Ruby, Rust, Dart e Lua. Nas outras, ponha um breakpoint e aperte F5. De PHP, Ruby, Rust, Dart e Lua há também um programa pronto, com o `launch.json`, em [`samples/`](samples).

Com outro debugger do VS Code, o painel ainda abre e mostra números, textos e listas simples, sem garantia: ninguém testou.

As explicações de fluxo (if, laços, break) valem para todas as linguagens da tabela.

## Instalar

**VS Code** (1.95 ou mais novo): instale pelo [Marketplace](https://marketplace.visualstudio.com/items?itemName=code-scope.code-scope) ou rode:

```bash
code --install-extension code-scope.code-scope
```

**Cursor, Windsurf, VSCodium, Antigravity:** o Code Scope ainda não está no Open VSX. Baixe o `code-scope.vsix` da [última release](https://github.com/celoramos/Code-Scope/releases/latest) e use **Install from VSIX...** na aba Extensões. Java, JavaScript e Python funcionam como no VS Code. Os debuggers de C# e C/C++ da Microsoft não rodam nesses editores; use os abertos, **C#** de muhammad-sammy (netcoredbg) e **CodeLLDB**, que os testes ainda não cobrem.

**IntelliJ IDEA 2026.2 ou mais novo, ou um Android Studio feito sobre ele** (beta, só Java): baixe o `code-scope-jetbrains-*.zip` da [última release](https://github.com/celoramos/Code-Scope/releases/latest) e vá em **Settings > Plugins > engrenagem > Install Plugin from Disk...**. As configurações ficam em **Settings > Tools > Code Scope**.

## Começar

**Nunca programou?** Clique no ícone do Code Scope na barra lateral e em **Começar os primeiros passos**. A primeira lição abre pronta para rodar. Python e Java precisam estar instalados com a extensão da linguagem (veja [Linguagens](#linguagens)); JavaScript só precisa do Node.js.

**Já tem um arquivo?** Abra ele no editor e clique em **Ver rodando** no painel. Funciona com Python, JavaScript, Java, PHP, Ruby, Rust, Dart e Lua.

**Outra linguagem, um projeto ou um programa grande:**

1. Rode **Code Scope: Abrir um exemplo** na paleta de comandos e escolha Java, JavaScript ou Python. O tour **Começando com o Code Scope**, em **Help > Get Started**, faz o mesmo.
2. Abra um exemplo e aperte F5. Os exemplos param sozinhos na primeira linha, e o painel abre. Nos seus programas, coloque um breakpoint antes: sem ele, o programa roda até o fim e não há o que desenhar.
3. Escolha o debugger da sua linguagem se o editor perguntar. O botão ▷ de extensões como o Code Runner só executa o código, sem o debugger.
4. Avance com F10, ou F11 para entrar numa chamada, e acompanhe o painel.

No IntelliJ, abra o painel no ícone do Code Scope, à direita: **Ver rodando**, os primeiros passos e o **Salvar página** funcionam como no VS Code, em Java. O **Ver rodando** compila só o arquivo aberto e as classes que ele usa, então não precisa de projeto configurado. Se preferir, debugue como sempre: o painel abre quando o debugger para, e F8 ou F7 andam.

Com o painel em foco, as setas esquerda e direita andam um passo, e Home e End vão para o primeiro e para o último. Os exemplos cobrem ordenação, buscas, recursão, listas ligadas, árvores, grafos, herança, `try/catch` e as pegadinhas acima, nas pastas de [`samples`](samples).

Se o painel não mostrar o que você esperava, abra **Output**, escolha **Code Scope** e mude o nível para *Debug*: o canal registra qual adaptador foi usado e o que o debugger devolveu. Depois veja os [limites conhecidos](docs/limites-conhecidos.md) ou [abra uma issue](https://github.com/celoramos/Code-Scope/issues/new/choose) com o log.

## Como funciona no VS Code

O Code Scope coloca um ícone na barra de atividades, com o painel dentro dele. Ele começa junto com o debug e abre o painel na primeira parada de cada sessão. Você continua usando o debugger do próprio VS Code: breakpoints, F5, F10 e F11 funcionam como sempre.

A cada parada, quatro coisas acontecem:

1. O debugger da linguagem avisa o VS Code que o programa parou, e o Code Scope escuta esse aviso.
2. O Code Scope pede a esse debugger a pilha de chamadas, os escopos e as variáveis pelo Debug Adapter Protocol, o protocolo que o VS Code usa com todos os debuggers.
3. Cada debugger escreve os valores do seu jeito (`int[5]@10`, `(5) [5, 1, 4]`, `[5, 1, 4]`), então o adaptador da linguagem traduz tudo para um snapshot com a linha, o código, os arrays, os ponteiros e os valores simples.
4. O Code Scope compara o snapshot com o passo anterior, calcula as setas e a explicação e manda o resultado para o painel, que anima a mudança.

O painel é um webview em HTML, CSS e JS puros, e as cores, as fontes e as bordas vêm do seu tema do VS Code. Os passos ficam guardados num histórico, então andar pela linha do tempo só redesenha o que foi guardado e não mexe no programa rodando. O [guia de contribuição](CONTRIBUTING.pt-br.md) mostra onde cada parte fica no código.

## Configurações

| Configuração | Padrão | O que faz |
|---|---|---|
| `codeScope.language` | `auto` | Idioma do painel, das explicações e das lições: `auto`, `pt-br` ou `en`. O painel tem um botão para isso, no fim dele |
| `codeScope.beginnerMode` | `true` | Mostra a frase explicando cada passo |
| `codeScope.animationSpeed` | `normal` | `slow`, `normal`, `fast` ou `off`. Se o sistema pedir menos movimento, as animações ficam desligadas de qualquer forma |
| `codeScope.maxElements` | `50` | Quantas posições de cada array, lista ou linha de matriz são lidas |
| `codeScope.valueNames` | `temp`, `aux`, `alvo`, `soma`... | Inteiros com esses nomes guardam valor, não posição, e não viram seta |
| `codeScope.revealOnDebug` | `true` | Abre o painel na primeira parada de cada sessão de debug |
| `codeScope.pauseOnErrors` | `true` | Pausa o programa nos erros que ninguém trata, para o painel mostrar onde e por que ele quebrou |

Comandos na paleta: **Code Scope: Mostrar painel**, **Code Scope: Limpar histórico**, **Code Scope: Modo apresentação**, **Code Scope: Abrir um exemplo**, **Code Scope: Abrir uma sessão salva** e **Code Scope: Comparar com uma sessão salva**.

## Roadmap

1. PyCharm e WebStorm: Python e JavaScript no plugin JetBrains
2. Open VSX
3. Os conceitos novos em C#

## Contribuindo

O Code Scope é open source para ajudar o máximo de pessoas a entrar na programação, e quem já está nela a entender melhor o próprio código. Você pode ajudar mesmo começando agora: conte o que te confundiu, escreva um exemplo, melhore uma explicação ou escreva o adaptador da sua linguagem favorita.

As [tarefas para começar](docs/tarefas-para-comecar.md) dizem o que fazer, onde mexer e como saber que terminou. O [guia de contribuição](CONTRIBUTING.pt-br.md) explica o ambiente, os testes e onde fica cada parte do código. Toda participação segue o [código de conduta](CODE_OF_CONDUCT.md). O que mudou em cada versão está no [CHANGELOG](CHANGELOG.md).

## Licença

[MIT](LICENSE). Pode usar, estudar, modificar e distribuir, inclusive em aulas e cursos. Criado e mantido por [@celoramos](https://github.com/celoramos); todo mundo que ajudou está na [página de contribuidores](https://github.com/celoramos/Code-Scope/graphs/contributors).
