# Changelog

## 0.9.5

### Novo

- **Português ou inglês, você escolhe:** no fim do painel, os botões **Português** e **English** trocam o idioma na hora, até no meio de uma execução. A escolha fica guardada na configuração `codeScope.language`. Vale também no plugin do IntelliJ e do Android Studio, em Settings > Tools > Code Scope.
- Com o VS Code em inglês num computador em português, o painel agora começa em português. Antes, só falava português com quem tinha instalado o pacote de idioma do VS Code.
- **Ver rodando em PHP, Ruby, Rust, Dart e Lua:** o botão abre o arquivo já parado na primeira linha, sem breakpoint e sem `launch.json`, mesmo sem uma pasta aberta. **Próxima linha**, **Entrar na função** e **Rodar devagar** funcionam como em Python, a resposta digitada no painel chega ao programa, e o erro no meio dele para na linha certa, com a explicação. Em Rust, o painel compila antes, tanto o arquivo solto quanto o projeto do Cargo.
- Nessas cinco linguagens, o erro de digitação aparece antes de rodar: a linha e o que falta, como o `;` no fim, a chave que não fechou ou o `then` do Lua. Quem escreve `else if` em Ruby ou em Lua vê a palavra certa (`elsif`, `elseif`), e o bloco sem `end` é apontado na linha que o abriu, do Ruby 3.3 ao 4.0.
- Quando falta instalar a linguagem ou a parte dela que para o programa em cada linha (o Xdebug do PHP, a gem `debug` do Ruby, as ferramentas de C que o Rust usa), o painel diz o que é e onde baixar.
- **Ponteiros em C e C++:** o painel diz para onde cada ponteiro aponta (`&x`, `&v[2]`, `&p->topo`) e o valor que está lá. Quando a linha escreve por ele, a frase conta qual variável mudou e por quê: "x mudou de 3 para 10, porque *p é x". Dentro de `troca(int *a, int *b)`, a troca aparece na linha em que acontece; antes, essas linhas ficavam com "Nada mudou neste passo". A referência do C++ (`int &r`) aparece como outro nome da mesma variável.
- **Memória dinâmica em C e C++:** o vetor, a matriz (`int **m`) e a lista de nomes (`char **nomes`) que vêm de `malloc`, `calloc`, `realloc` e `new[]` aparecem item por item, também dentro de um `struct` (`int *itens`) e quando é outra função que pede a memória. Depois do `free` ou do `delete`, o painel avisa que a memória foi liberada: o ponteiro ainda guarda o endereço, mas o que estava lá não vale mais.
- **Go, do erro ao ponteiro:** o `err` aparece com a mensagem (`error: strconv.Atoi: parsing "12x": invalid syntax`), e o painel também mostra o valor dentro de um `any` ou de uma interface, os tipos com nome (`Segunda (1)`, `36.5`), a data, a duração (`1.5s`) e o que espera num canal (`["a", "b"]`). O ponteiro diz para onde aponta: "p mudou de nil para &n" e, depois, "n mudou de 12 para 40, porque *p é n". Antes, quase tudo isso ficava em "Nada mudou neste passo".
- **O que mora dentro de um objeto:** a lista, o array, a matriz, o conjunto, o dicionário, a pilha e a fila de um campo (`this.itens`, `self.notas`) são contados item por item, como os das variáveis, em toda linguagem: "6 foi empilhado no topo de this.pilha", "4 já estava em this.vistos, então nada mudou".

### Corrigido

- A pergunta escrita numa linha e lida na seguinte (`System.out.print("Nome? ")` e depois `sc.nextLine()`) aparece em cima do campo de resposta. Antes, o campo vinha sem ela.
- Numa máquina lenta, a pergunta do `input()` podia chegar depois do campo de resposta e não aparecia mais.
- PHP: o erro que o programa não tratou para na linha dele. Antes, o programa só acabava.
- Rust: o `panic!` aparece como erro, na linha do programa em que ele aconteceu.
- PHP: o exemplo pronto não mostra mais a variável `$__RETURN_VALUE`, que é do Xdebug.
- Lua: `local function` conta que a função foi criada. Antes, a frase era "Nada mudou neste passo".
- Lua: com o programa numa pasta de caminho curto, a mensagem do erro aparecia cortada.
- Lua: às vezes o programa acabava e o painel não dizia que ele tinha chegado ao fim.
- Lua: às vezes o debugger demorava até meio minuto para responder, e o painel ficava parado na mesma linha. Agora ele espera um segundo.
- Rust no Windows, com o compilador da Microsoft: o `panic!` para na linha dele. Antes, o programa só acabava.
- Rust no Windows, com o compilador da Microsoft: às vezes o debugger caía quando o programa chegava ao fim.
- Rust: numa linha como `numeros.swap(0, 1)`, **Entrar na função** entrava no código do próprio Rust e, no Windows, às vezes mostrava um erro que o programa não tem. Agora só entra no que você escreveu.
- Numa execução com mais de 1000 passos, a conta de comparações e trocas parava de subir: 1225 comparações apareciam como 1000. Agora ela conta todas.
- Programa que abre outro processo (`multiprocessing` no Python, `child_process` ou um worker no Node): os passos sumiam quando o outro processo começava, e o painel dizia que o programa tinha acabado quando ele terminava. Agora os passos ficam, e o painel só acaba com o programa.
- Python: o que esse outro processo escrevia aparecia duas vezes na tela do programa.
- Programa com threads, goroutines, workers ou outro processo, com o debugger parando em mais de um lado: o painel comparava um lado com o outro e contava uma história falsa, como "o arquivo terminou de rodar" e "quem chamou fica esperando ela terminar". Agora cada passo se compara só com os da mesma thread, e uma frase avisa quando a parada é de outra. No IntelliJ também.
- Função sua que a biblioteca chama (a do `forEach`, a comparação do `sort` ou do `qsort`, a do `emit`, o arquivo do `require`): o painel dizia que quem chamou tinha terminado e que depois começava de novo, ou enchia a pilha com funções da biblioteca. Agora quem chamou fica na pilha, esperando. Vale para JavaScript, Java, C#, Go, C, C++, Dart e Lua, e no IntelliJ também.
- Função sem nome (lambda, arrow, closure, `func` do Go): em Lua, Dart, PHP e Rust, uma variável dela que mudava de valor era contada como outra chamada; em Java no IntelliJ e em C#, a chamada seguinte de verdade não era contada. O F5 entre duas chamadas da mesma função também é contado. Em C#, a lambda, a função local e o programa sem `Main` aparecem com o nome certo.
- **Entrar na função** num `new`, em Java e C#: o construtor para também nas linhas dos campos, e cada parada era contada como outra chamada: "new Animal terminou… O programa entrou na função new Animal", até três vezes para um `new` só. Agora é uma chamada só, dos campos ao corpo, também com `super(...)`, `base(...)` e `this(...)`. No Dart, o parâmetro do construtor "saía de escopo" no meio dele e depois "era criado" de novo.
- `await`, gerador, `setTimeout` e `then`: a função que só tinha pausado aparecia como terminada, o painel dizia que o arquivo tinha acabado no meio do programa, e a que rodava quando chegava a vez dela deixava alguém "esperando". Agora ele conta quem pausou, quem esperava junto, quem voltou a rodar e quem estava marcada para depois, também com o F5 e na árvore de recursão. Quando não dá para saber, ele diz "terminou ou pausou num await". Vale para JavaScript, Python, C# e Dart. Em C#, quem chamou com `.Result` ou `.Wait()` aparece parado na linha, esperando, e não terminado.
- C#: a variável aparecia desde a primeira linha do bloco, valendo 0 ou `null` e, no laço, com o valor da volta anterior. "Foi criada" vinha antes da hora, e a linha que dava o valor ficava com "Nada mudou neste passo". Agora ela aparece quando recebe o valor.
- C#: `enum`, `int?`, tupla, data, `object`, classe com `ToString` e objeto guardado numa variável da classe mãe ou da interface sumiam do painel, sem aviso. Agora aparecem, e o que o painel ainda não sabe desenhar é dito pelo nome.
- C#: no `} while (…);`, o painel dizia que o laço tinha terminado no meio das voltas, e no `} else if (…) {`, que o programa tinha entrado num `if` que nem foi testado. Agora a parada na chave conta só a chave.
- Erro que sai de uma função e é tratado em outra, em Python, JavaScript, TypeScript, Java e C#: o painel dizia que a função tinha terminado e que quem chamou continuava de onde parou, e culpava a linha do próprio `except`. Agora diz qual linha deu erro, quem ela interrompeu e aonde o erro chegou: "A linha 2 deu erro e interrompeu a função ler antes do fim. somar esperava por ela e foi interrompida junto". O `finally` que roda no caminho também é contado.
- C#: o erro tratado era contado duas vezes, a segunda culpando a linha do próprio `catch`. Agora é uma vez, com a linha que falhou, também no `catch` sem nome. E `$exception` e os valores devolvidos, que são do debugger, não aparecem mais como variáveis suas.
- C#: depois do **Entrar na função**, a chamada que acabava só era contada como terminada. Agora o painel diz o que ela devolveu: "Fat terminou e devolveu 6", também nas lambdas, nas funções locais e na árvore de recursão. E o `yield break` não é mais contado como uma pausa.
- C#: a função e a classe com `<T>` aparecem com o nome que está no código: `Maior`, e não `Maior<int>`.
- C# e Rust: o aviso de que o painel ainda não sabe desenhar uma variável se repetia a cada volta de uma função, às vezes duas vezes no mesmo passo. Agora ele sai uma vez.
- JavaScript, Python, C#, Go, Dart e Lua: depois de `b = a`, o aviso "b não é uma cópia: a e b são o mesmo array" se repetia nos passos seguintes. Agora ele aparece uma vez, na linha em que acontece. Quando a função recebe o mesmo array em dois parâmetros, ele aparece na entrada dela, também em Java.
- "A chamada já tinha voltado, e o resto da linha…" aparecia em linhas que não tinham chamado ninguém. Agora essas linhas são contadas como as outras.
- Go: passar do fim do `main` não mostra mais o código do próprio Go.
- Go: depois de um `fmt.Println`, o painel podia dizer "Um objeto Pessoa novo foi criado, e q aponta para ele", sem objeto novo nenhum. Era a pilha do Go que tinha crescido e mudado de lugar na memória. Agora o ponteiro continua no mesmo objeto.
- Go: do campo que recebia um ponteiro, um `any` ou um `error`, o painel dizia "O campo conta.erro foi apagado" ou "agora não aponta para nada". Agora diz o que ele recebeu.
- C, C++ e Go: a tela do programa, no painel, mostrava linhas do próprio debugger ("Thread 1 hit Breakpoint 1, main () at soma.c:5", "DAP server listening at: …") como se o programa as tivesse escrito.
- F10 logo na primeira parada, com o painel ainda abrindo: aparecia que um passo tinha ficado de fora, sem ter ficado.
- Apertando F10 depressa, o painel não pede mais ao debugger as variáveis dos passos que já passaram.
- Quando o debugger demora mais de dez segundos para responder, o painel avisa. Antes, ficava parado sem dizer nada.
- Nas frases, o destaque do código pega o nome inteiro, como em `lista.add(...)`. Antes, ele parava no meio.
- Teste de mesa: na volta de uma função, a tabela marcava como mudadas todas as variáveis de quem chamou. Agora marca só as que mudaram enquanto a função rodava.
- Pilha de chamadas: quando a função termina e sobra só quem chamou, o painel dizia "1 chamadas" e que a de cima, que já tinha acabado, era a que estava rodando.
- Sessão salva com um passo estragado: o painel mostra a linha dele e avisa. Antes, ficava no passo de antes, sem explicar.
- Java no Windows e no macOS: depois do **Entrar na função**, o que ela devolveu aparecia como uma variável chamada `⎯►fat()`, que "saía de escopo" no passo seguinte. Agora a frase é "fat terminou e devolveu 6".
- Java: a linha que criava ou mudava um `Integer`, `Double`, `Character` ou `Boolean` ficava com "Nada mudou neste passo". A entrada de um `Map`, o `Random` e o `BufferedReader` não apareciam, e o `Scanner` vinha com o texto interno inteiro ("java.util.Scanner[delimiters=…"). Agora aparecem, no IntelliJ também.
- Variável que passa por `null` (`None`, `nil`, `nullptr`) ou que troca de tipo: no meio da função, o painel dizia que ela tinha saído de escopo ou que tinha sido criada de novo, e do campo que recebia um texto dizia "agora não aponta para nada". Agora diz o que havia ali e o que passou a haver: "inicio.dono mudou de null para "Ana"".
- "Nada mudou neste passo" também aparecia quando a mudança caía fora do que cabe no painel, como na posição 80 de uma lista. Agora a frase diz até onde ele mostra.
- Condição com um campo ou uma posição no caminho (`alunos[i].nota > maior`): o painel mostra o valor que está no fim dele, `9.0 > 7.5`. Antes, aparecia `Aluno (Bia).nota > 7.5`.
- C: o texto numa memória que ainda não foi escrita aparecia com o lixo que havia nela (`"oi\xad\xba\xab\xab"`). Agora ele vai até onde é texto mesmo: `"oi…"`. Depois do `strcpy`, a frase conta o que mudou, e não que o texto "foi criado"; uma letra muito repetida (`"----------"`) aparece como no código; e o acento num `char nome[20]` de um `struct` aparece como acento.
- C e C++: `struct` com nome dado por `typedef`, `struct` declarado num `.h`, classe com herança, `namespace` ou template: vários desses não eram desenhados. `Aluno a;` era contado como se `a` fosse um ponteiro. E, pelo ponteiro da classe mãe, o painel agora mostra a classe do objeto de verdade.
- C e C++: `unsigned char` e `uint8_t` são números, e não letras.
- C: o vetor de `malloc(n * sizeof(int))` mudava de tamanho no painel quando `n` mudava. Agora vale o tamanho pedido na hora.
- C++: no fim de um bloco com objetos, o debugger passa pela `}` antes de terminar a linha, e o painel dizia que a função tinha acabado. No CodeLLDB, a segunda parada na `}` ainda mostrava lixo nas variáveis.
- **IntelliJ:** às vezes, logo depois de abrir a IDE, o painel mostrava uma página de erro do navegador e não saía dela, nem com o programa parado. Agora ele se carrega de novo sozinho e recebe o que tinha perdido.

## 0.9.4

### Novo

- **PHP, Ruby, Rust, Dart e Lua:** cada uma ganhou um adaptador próprio. Listas, dicionários, matrizes, pilhas, filas, objetos, listas ligadas e árvores aparecem desenhados, e as frases explicam `elsif`, `unless`, `until`, `repeat`, `rescue` e o `for` de cada linguagem. Em Lua, as posições começam em 1, como no programa. O mesmo programa roda no debugger real das cinco a cada mudança no código, no Windows, no Linux e no macOS, e está em `samples/` com o `launch.json` pronto.
- Nessas linguagens e nas que não têm adaptador, quando o painel não sabe desenhar uma variável, ele diz o nome dela e onde ver o valor. Antes, ela sumia e a frase era "Nada mudou neste passo".

- **C e C++ no macOS:** funcionam pelo CodeLLDB, com arrays, ponteiros, listas ligadas, `std::vector`, `std::map`, `std::set`, `std::stack`, `std::queue` e `std::string`. Quem usa o CodeLLDB no Windows também vê tudo isso. Sem debugger instalado no Mac, o painel sugere ele.
- Os testes no debugger real rodam em todas as linguagens nos três sistemas, e o plugin do IntelliJ também.

### Mudou

- O README lista as linguagens testadas. Antes, dizia que qualquer linguagem com debugger no VS Code funcionava, e várias mostravam o painel vazio ou frases erradas.

### Corrigido

- Andando linha por linha, o passo que caía num breakpoint virava "O programa correu até o breakpoint". Com um breakpoint dentro de um laço, isso acontecia em toda volta. Agora ele é um passo como os outros, no VS Code e no IntelliJ.
- Variável que troca de tipo (`x = None` e depois `x = 5`): a frase diz que `x` mudou de None para 5. Antes, dizia que `x` tinha sido criada e que tinha saído de escopo.
- Quando duas chamadas terminavam no mesmo passo, a frase dizia que continuava uma que já tinha acabado.
- Go: o objeto que já existia não é mais contado como novo quando uma chamada volta.
- Lua: às vezes uma parada se perdia, porque o debugger jogava fora o que o painel estava lendo. Agora ele lê de novo.
- Dart: às vezes o painel mostrava um erro ao começar o programa ("Thread 1 is not paused").
- Com outro programa parado no debugger, **Próxima linha**, **Entrar na função** e **Rodar devagar** andavam no outro. Agora andam no que o painel mostra.
- C++: `int &a`, o parâmetro por referência, aparece no painel. Antes sumia, e `troca(int &a, int &b)` não mostrava nada.
- C e C++: a matriz que não é quadrada mostra as linhas certas (`int m[2][3]` ganhava uma terceira linha, vazia), e o `int m[][3]` que a função recebe é desenhado como matriz.
- C++: a constante de `enum class` e a `std::string` dentro de um struct aparecem.
- Ver rodando com a aba Saída aberta: o painel não reconhecia o arquivo clicado no Explorador e não abria nada, ou abria o programa anterior.
- JavaScript no macOS com o Node 22: depois da última linha, o painel entrava no código do próprio Node e não chegava ao fim. Agora ele sai dali e termina, sem pular o que ainda falta de um `setTimeout` ou de um `await`.
- JavaScript com erro de sintaxe, aberto com o F5 numa máquina lenta: às vezes o painel não mostrava o cartão do erro. O aviso de que o programa começou chegava depois do próprio erro, e o painel o apagava. O mesmo atraso podia apagar o começo da saída do programa.
- C no macOS, pela extensão C/C++: o array que a função recebe por ponteiro mostrava `?` no lugar dos itens, e o campo `char nome[10]` mostrava `"ana\0\0\0"` em vez de `"ana"`.
- **IntelliJ:** às vezes o painel ficava sem as variáveis de uma parada, com a mensagem "Couldn't evaluate expression after 'Pause Program'". Acontecia quando a leitura caía no meio de um `toString` que a própria IDE estava executando; agora ela espera.
- **IntelliJ:** quando o arquivo mudava fora da IDE (git, outro editor), o **Ver rodando** compilava o código novo e o painel mostrava o antigo. Agora ele relê o arquivo antes de compilar.

## 0.9.3

### Novo

- **Ver rodando:** um botão abre o arquivo Python, JavaScript ou Java já parado na primeira linha, sem breakpoint e sem `launch.json`. No fim, ele vira **Rodar de novo**.
- **Próxima linha**, **Entrar na função** e **Rodar devagar:** o programa anda pelo painel, um passo por clique ou sozinho, com tempo para ler.
- **Primeiros passos:** dez lições curtas em Python, JavaScript ou Java, de escrever na tela até a primeira função, cada uma com um desafio conferido pelo painel. O progresso fica guardado.
- Variáveis simples aparecem como caixas, com o nome, o valor e o tipo em palavras simples.
- **Tela do programa:** o que o programa escreveu aparece no painel, com a parte nova marcada, e o painel avisa quando o programa está esperando você digitar.
- **Erros antes de rodar:** em Python, JavaScript e Java, o erro de sintaxe aparece com a linha, o que falta e a mensagem original embaixo. O `=` no lugar de `==` numa condição também é avisado. Num projeto Java com Maven ou Gradle, um erro em outra classe faz o editor perguntar antes de rodar: o painel diz qual classe é, a linha e o que escolher. Com um `Main.java` em cada pasta, a extensão de Java às vezes abre o da outra: o painel não mostra o programa errado, diz em que pasta ele está e como resolver.
- **No IntelliJ também:** o plugin JetBrains ganhou o **Ver rodando**, os botões de andar, os primeiros passos, a tela do programa com o campo para digitar, a explicação dos erros de compilação e o **Salvar página**, em Java. Funciona num arquivo solto, sem projeto e sem JDK configurados. O painel dele também passou a citar as teclas do IntelliJ (F8 e Shift+F9) no lugar das do VS Code.
- **Palavras clicáveis:** 31 termos das explicações (variável, laço, condição, índice...) abrem uma definição curta.
- **Adivinhar antes** também pergunta se o programa vai entrar no `if`, se o laço dá mais uma volta e quantas voltas ele vai dar.
- **Salvar página:** a execução vira um arquivo `.html` que abre em qualquer navegador, com o código de um lado e os passos do outro, sem instalar nada e sem enviar nada para a internet. A sessão salva também passou a levar o código.
- Salvar imagem, GIF, página e sessão, comparar e buscar ficam em **Mais opções**, para o painel começar mais limpo.
- **Painel redesenhado:** o código fica no topo, num cartão com a seta na próxima linha, e as linhas compridas quebram em vez de sumir na borda. O nome da variável vira uma faixa grudada na caixa, e **Detalhes** e **Mais opções** descem para o fim do painel.
- **Cada tipo tem a sua cor:** texto, número e verdadeiro ou falso têm a mesma cor no código, nas caixas, nas listas e na página salva. São as cores que o seu tema já usa para debugar, misturadas à cor do texto para continuarem legíveis.
- A trilha mostra as dez lições como dez quadradinhos, que ficam cheios conforme os desafios são feitos.
- Ícone novo, e um GIF para cada passo do tour, em português e em inglês, no lugar dos dois que se repetiam.
- Dentro de uma função, aparecem as variáveis de fora que ela usa: as globais do Python, os escopos de closure e de módulo do JavaScript, os campos `static` do Java e do C#, as globais do C e do C++ e as variáveis de pacote do Go. Uma local com o mesmo nome esconde a de fora, como no código; no máximo 12 por passo.
- Objetos de classes declaradas em outros arquivos do projeto aparecem (`No.java` ao lado do `Main.java`, `from no import No`). A extensão lê os outros arquivos da mesma linguagem uma vez por sessão, até 300, sem dependências nem ambientes virtuais; no IntelliJ, a IDE manda os arquivos do projeto.
- C: o array que a função recebe como ponteiro (`int v[], int n`) e o vetor de `malloc`, `calloc`, `realloc` e `new[]` aparecem com os itens. O tamanho vem do código: o inteiro ao lado nos parâmetros, ou a conta do `malloc`.
- C e C++: struct e objeto guardados direto na variável (`Aluno a;`) aparecem com os campos; um campo `char nome[20]` mostra o texto, e a constante de enum mostra o nome.
- Java: `BigInteger`, `BigDecimal`, `StringBuilder`, `StringBuffer`, `Optional`, `LocalDate` e outros objetos do JDK com `toString` aparecem com o valor, como variável, item de coleção e campo.
- Python: `Decimal`, `datetime`, `range`, `bytes` e outros objetos com `repr` legível aparecem com o valor; `namedtuple` e `NamedTuple` contam como classe.
- Programas reais: um corpus próprio de 39 programas (16 em Python, 12 em Java e 11 em JavaScript), do script sem função até classes em vários arquivos, roda no debugger real no Windows, no Linux e no macOS. O teste lista as variáveis que o debugger mostrou e o painel não desenhou.

### Corrigido

- Salvar imagem e GIF: saem sem o botão "Voltar ao passo mais recente" e sem o vão que ficava no lugar dos botões.
- O teste de mesa diz "1 passo", e não "1 passos".
- Nomes com acento funcionam em todo o painel: `posição` e `início` viram seta embaixo do array, `números[i]` marca as posições comparadas, `class Nó` mantém a identidade no Java, no Python, no C e no Go, a condição `números[j] > números[j + 1]` mostra os valores, o modo de adivinhar pergunta por `posição++` e `int média = ...`, e `índices.push()`, `lição.trim()`, `avô == avó`, `soma / número`, `ônibus.peek()`, `cães.add(rex)` e `def média` ganham a explicação. No Go, `for posição := 0; ...` continua no painel na linha do `for`, e um erro de `class ErroDeValidação` separa o tipo da mensagem. Antes, `posição` era lido como `posi`.
- Condição com o tamanho de uma linha da matriz (`j < grade[i].length`, `len(grade[i])`) mostra o número: `0 < 3`, e não `0 < [1, 2, 3].length`.
- Inteiro acima de 2^53 aparece com os dígitos certos: `fib(80)` terminava em ...684 em vez de ...685, e `25!` aparecia como `1.55e+25`.
- O painel não mostra mais texto interno do debugger: campo que aponta para outro nó, o `repr` padrão do Python dentro de listas e chaves de dicionário, e as linhas de uma lista de listas do Java (`ArrayList@1452 size=3`).
- Função com a chave `{` sozinha na linha de baixo (o jeito de muito livro de C, e o padrão do C#) é reconhecida, para as regras de pilha, fila e variáveis de fora.
- O painel não muda mais o programa ao ler uma condição. Antes de um `if` ou de um laço rodar, cada parte é avaliada dentro do programa, e o filtro que barra o que tem efeito deixava passar `n >>= 1`, `lê()` e `há(x)` (nome terminado em letra acentuada), `acoes[i]()`, a chamada dentro de um template ou de uma f-string e o `get()` da `queue.Queue` do Python: com o painel aberto, `while (n >>= 1)` a partir de 16 dava 2 voltas em vez de 4. Essas partes agora mostram "não dá para saber antes".
- A frase do caminho não erra mais quando o corpo do `if` ou do laço está na mesma linha (`if (x) return;`, `if i == 3: raise ...`), quando a chave está sozinha na linha de baixo e quando a condição ocupa várias linhas. Antes, qualquer parada na linha seguinte virava "a condição foi verdadeira: o programa entrou no if", mesmo com ela falsa. A condição de uma linha só do Python também passa a aparecer com os valores.
- Recursão com mais de 12 níveis: cada chamada nova é contada como chamada. Antes, a pilha lida era cortada em 12, a comparação não via diferença e `fat(20)` chamando `fat(19)` virava "n recuou de 20 para 19". O painel também mostra o total de chamadas e quantas esperam embaixo.
- Só é recursão quando a função chama a si mesma: construtores de classes diferentes, `super().__init__()`, a versão com mais parâmetros no Java e as funções sem nome (arrow, lambda) deixam de contar como "chamou de novo". Quando a volta passa por outra função (`par` chama `impar`, que chama `par`), a frase diz por onde passou.
- O callback do `map`, do `forEach` e da `key` do `sort` é contado chamada por chamada. Antes, passar de um item para o outro aparecia como o parâmetro mudando de valor.
- `yield` e `await`: a função pausa e volta de onde parou, em vez de "terminou" e "entrou na função". Quando outra chamada da mesma função anda durante a espera, o painel avisa, em vez de dizer que o parâmetro mudou.
- Python: o corpo de uma `class`, os itens de `(x for x in v)` e o arquivo de um `import` ganham frases próprias. Antes eram "entrou na função No", "entrou na função <genexpr>" e "entrou na função <module>".
- O `undefined` e o `None` de uma função sem `return` não aparecem mais como valor devolvido; o endereço de memória some do texto de funções, classes e geradores no Python, e as funções internas da biblioteca não são contadas.
- Muitas chamadas que terminam juntas, como num erro que sobe por 30 níveis, viram uma frase só.
- Python: o `heapify` que o próprio aluno escreve no heap sort não transforma mais o array em "fila de prioridade", o que escondia todas as trocas. E um heap que muda sem ganhar nem perder itens (`heapq.heapify(h)`) mostra o que mudou.
- JavaScript e Python: o campo que nasce no construtor (`this.prox = null`, `self.valor = v`) ganha frase ("O campo self.valor foi criado valendo 3"), e o campo apagado também. Antes o passo dizia "Nada mudou".
- JavaScript: os valores que sumiam do painel aparecem. Array tipado (`Uint8Array`, `Float64Array`), `Buffer`, `arguments` e a classe que estende `Array`, `Map` ou `Set` são desenhados como coleção; `new Nodo()` de uma função construtora e `const No = class { }`, como objeto; data, expressão regular, `Symbol`, `Promise`, gerador, `Proxy` e `URL`, como um valor curto (`Promise <pending>`).
- JavaScript: o `Map` de listas (o grafo por lista de adjacência) e o `Set` de arrays ou objetos mostram o conteúdo. Antes apareciam como `Array(2)` e `Object`. Uma função dentro de um array ou objeto mostra o começo dela, e não o código inteiro, e o módulo de `const fs = require('fs')` não ocupa mais o painel com as funções do Node.
- "Nada mudou neste passo" virou exceção: quando nenhuma variável muda, o painel diz o que a linha fez. Vale para função e classe criadas, `import`, decorador, `pass`, `try`, `yield`, escrita na tela, chamada que não mexe em nada daqui, valor igual ao que já estava lá, troca de uma posição com ela mesma e `for...of` antes do primeiro item.
- `switch`, `match` e `break`: o painel diz para que linha o `switch` foi, se cada `case` do `match` combinou, e que o `break` de um `switch` encerrou o `switch`. Antes, a frase era "O break interrompeu o laço" até sem laço nenhum.
- O nome que passa a apontar para outra lista (`for linha in m`, `vizinhos = grafo[u]`, `n = n[letra]`) é contado assim: "linha agora é outra lista: [4, 5, 6]". Antes, as duas listas eram comparadas posição por posição, e o painel dizia que a primeira tinha mudado, às vezes com uma troca que ninguém fez, que entrava até no contador de trocas.
- Grafo: o nó atual da busca é o que o código usa para pegar as vizinhas (`grafo[cidade]`, `g.get(u)`), com qualquer nome de variável. Antes valia qualquer variável chamada `v`, `u` ou `no`, e o painel dizia que a busca estava num nó que o programa só estava contando.
- `for (int i = 0; i < 4; i++)`: a condição mostrada já conta com o começo e com o `i++`, que rodam antes dela. Antes, com `i` em 3 e o `i++` por rodar, o painel dizia "3 < 4, o laço roda mais uma vez" num laço que terminava ali. A frase agora diz a ordem ("Primeiro roda o i++, que deixa i valendo 4; só depois a condição é testada"). Quando o passo muda o programa (`c = le()`) ou não dá para saber em que pedaço o programa está, nada é afirmado.
- A primeira volta de um laço não é mais "mais uma vez", e um laço que já começa falso diz que não roda nenhuma vez.
- Laços encaixados na mesma linha (`for (...) for (...)`), `while` dentro de uma arrow e `do ... while` têm a condição e o caminho certos.
- C: o tamanho de `malloc(leTamanho() * sizeof(int))` não é mais perguntado ao programa, porque isso chamava `leTamanho()` de novo a cada passo. O vetor aparece como ponteiro.
- IntelliJ: o plugin deixa de usar APIs que a plataforma marcou para remoção (`SimpleListCellRenderer.create`, `ReadAction.compute`), para continuar abrindo nas próximas versões da IDE.
- Python: os valores que sumiam do painel aparecem. `Queue`, `LifoQueue` e `PriorityQueue` mostram os itens, como fila, pilha e fila de prioridade; `array.array` mostra as posições; iterador, gerador, `Match`, `Thread`, `Lock` e arquivo aparecem pelo nome, sem endereço de memória nem caminho. A função ou a classe guardada com outro nome (`op = soma`, `c = contador()`) e a que está dentro de uma lista também aparecem.
- Erro guardado numa variável (`erro = ValueError("ruim")`, `new Error(...)`, o parâmetro de `.catch((e) => ...)`) é um valor, e não mais "Erro tratado". No erro que foi mesmo tratado, o painel não diz mais que "o programa parou por causa de um erro que ninguém tratou", e no Python a frase fala em `except`.
- Lista de listas de tamanhos diferentes, como a lista de adjacência, não é mais chamada de matriz com linhas e colunas, e a fila de prioridade de tuplas continua fila de prioridade. Dois itens que entram nela na mesma linha não "foram para o fim". No Python, a classe que acabou de ficar pronta não é mais contada como "o corpo começa agora".
- JavaScript: a função guardada com outro nome (`const op = soma`, `const c = contador()`) e a que a função recebe (o callback) aparecem no painel, com um texto curto. A função devolvida também não aparece mais com o código inteiro.
- JavaScript: no laço, a variável criada com `let` ou `const` dentro do bloco só aparece quando a declaração roda. O debugger mostra até lá o valor que sobrou da volta anterior, e o painel dizia que ela tinha sido criada com esse valor, antes da hora, e até que duas listas eram a mesma.
- Em C, as condições agora dizem o que vão dar: o gdb responde `0` e `1`, e o painel só entendia `true` e `false`. Valem também ponteiro, resto e caractere (`while (l)`, `if (n % 2)`), `NULL` e as constantes do `#define`. Em Python e JavaScript, a condição que é um valor (`while fila:`, `while (atual)`) também ganha resposta.
- Em C e C++, a variável só aparece no painel quando já tem valor: antes, o lixo da memória entrava como "total foi criada valendo 32761" e "j mudou de 7818768 para 4". Vale para vários nomes na mesma declaração, tipos do C++, a variável do `for`, `int temp;` sem valor e as variáveis de quem chamou, na pilha.
- Em C, quando uma função termina, o painel também conta o que a linha da chamada fez com o resultado (`total = soma(v)`, `lista = insere(lista, 3)`, `if (busca(v, x))`). A mesma função chamada de novo em seguida aparece como outra chamada, e não como variáveis mudando de valor.
- "O laço recomeçou" só aparece quando quem rodou foi o cabeçalho do `for` daquela variável, em todas as linguagens: `while (k > 0) k -= 3;` dizia isso ao chegar em 0.
- JavaScript no navegador: a configuração "Navegador (Chrome)" do exemplo dá 30 s para o Chrome abrir. Com os 10 s padrão do debugger, num computador lento, a primeira abertura falhava com "Could not attach to main target".
- C no Linux: o F11 numa linha com `malloc` entra na glibc, e os blocos de memória dela, ligados em círculo por `fd`, `bk`, `fd_nextsize` e `bk_nextsize`, viravam uma árvore com cada caminho possível. O VS Code travava e a extensão caía. Agora, num grafo que não é árvore, cada nó se abre uma vez só.

## 0.9.2

### Novo

- Exemplos novos em Java, Python e JavaScript: ordenação por seleção, ordenação por inserção, soma de matriz e calculadora com pilha (notação pós-fixa), com teste de integração em cada linguagem.
- JavaScript no navegador: exemplo `samples/javascript/navegador`, com a configuração "Navegador (Chrome)", e teste de integração no Chrome.
- IntelliJ: autoteste dos comandos de Tools > Code Scope (modo apresentação e "Open a Sample") no IntelliJ de verdade do CI.
- Programas reais: o workflow `reais.yml` roda 33 programas do TheAlgorithms (11 em Python, 11 em Java e 11 em JavaScript) no debugger real, do começo ao fim, e falha quando o programa não termina, quando um passo sai sem arquivo ou quando o painel mostra texto interno do debugger no lugar de um valor.

### Corrigido

- Coleção nunca aparece como o tamanho entre colchetes: `[2]` era lido como um array com o 2 dentro, e `{3}` como um conjunto. Campo de objeto que guarda um array mostra os itens (`stack: [1, 2]`), com o tipo no lugar de cada objeto (`filhos: [No, No]`); nas chamadas de baixo, coleção não aberta vira `[…]` ou `{…}`; no teste de mesa, array e dicionário grandes mostram os primeiros itens e `…`. Vazios aparecem como `[]` e `{}`.
- Java: um F11 depois do fim do `main` não desenha mais os objetos internos da JVM (`Thread`, `ClassLoader`...); erro lançado em código nativo aparece na linha do aluno.
- Java: `Stack` recebido como parâmetro não aparece mais de cabeça para baixo dentro da função.
- Java: o valor devolvido (`->fatorial()` no debugger) entra na frase da chamada que terminou, em vez de aparecer como uma variável do aluno.
- Valor devolvido que é coleção ou objeto aparece como o aluno lê: os itens (`[3, 9, 27, 38, 43]`), ou o tipo e os campos (`No {valor: 5, prox: null}`), no lugar do texto interno do debugger (`MergeSortRecursive$2@3085 size=5`, `<__main__.No object at 0x...>`, `Array(5)`).
- JavaScript: as variáveis de fora das funções aparecem num módulo ES (`.mjs`, `"type": "module"`) e num script do navegador; antes, o painel ficava vazio fora das funções.
- JavaScript: posição de array esparso que nunca recebeu valor (`sieve[j] = true` num array vazio) aparece como `undefined`, não como `?`.
- C++: o teste de integração de `std::stack`, `std::queue`, `std::set` e `std::map` agora roda também no Linux. O gdb do CI perdia os pretty-printers por causa do `LD_LIBRARY_PATH` do `setup-python`.
- Limites conhecidos: no Linux, o gdb perde os pretty-printers quando o `LD_LIBRARY_PATH` aponta para outro Python (`No module named 'math'`); o texto diz como contornar.

## 0.9.1

A 0.9.0 só saiu no Marketplace da JetBrains. No VS Code, a 0.9.1 vem logo depois da 0.8.0 e traz também tudo o que está na 0.9.0.

### Novo

- Pilha de chamadas: objetos e `null` aparecem nas chamadas de baixo (`No {valor: 5, esq: No, dir: null}`). Na recursão sobre uma árvore, dá para ver o nó de cada chamada.
- F10 mais rápido que a leitura: o painel diz quantos passos ficaram de fora, em vez de comparar dois passos distantes como se fossem vizinhos.
- C#: o erro tratado no `catch` é explicado, e a herança (`class Cachorro : Animal`) entra na explicação de polimorfismo, como no C++. Exemplos novos: `Turma`, `Heranca`, `TrataErro` e `Fatorial`.
- C++ com os pretty-printers: `std::stack` e `std::queue` viram pilha e fila, `std::set` vira conjunto, e `std::deque`, `std::list` e `std::priority_queue` também aparecem. `std::map` foi validado no gdb real.
- Go nos testes de integração do CI, nos três sistemas.

### Corrigido

- Java: enum declarado no arquivo aparece como a constante (`Cor.VERMELHO`), na variável, no array e no campo de um objeto; `record` e classes com `toString` próprio mostram os campos.
- C#: `Stack` e `Queue` vazias continuam pilha e fila; lista dentro de `Dictionary` mostra os itens; `int[,]` com mais de 25 colunas mostra a linha inteira.
- C++: `std::vector<bool>` mostra o tamanho e os itens; sem pretty-printers, `std::string` e `vector<vector<int>>` também aparecem.
- JavaScript: `Map` e `Set` grandes são lidos só nas primeiras posições.

## 0.9.0

### Novo

- Exercícios guiados: `@exercise` e `@expect` em comentários, conferidos com os valores reais do programa. Exemplos `Exercicio` em Java, JavaScript e Python.
- Notas do professor: `@note` em comentário aparece quando o programa para na linha.
- Detalhes: botão que mostra a visão técnica de cada passo.
- Salvar GIF: a execução inteira, com até 80 passos.
- Sessão salva: botão "Salvar sessão" e comando "Abrir uma sessão salva", sem debugger.
- Comparar: esta execução ao lado de uma sessão salva, com passos, comparações e trocas.
- Busca no histórico: passos em que uma variável mudou, ou linhas com um texto.
- Fila de prioridade (`PriorityQueue`, `heapq`) com o array e a árvore, e deque usado pelas duas pontas.
- Arrays de três dimensões: uma matriz por camada.
- Objetos dentro de matrizes mostram o valor principal na célula.
- `std::vector` com ou sem pretty-printers, validado no VS Code com gdb sem eles. `std::map` com pretty-printers, ainda não validado.
- Exemplos param sozinhos na primeira linha, sem breakpoint, e o painel explica quando o programa termina sem parar.
- Tela inicial avisa quando falta o debugger da linguagem do arquivo aberto.
- F5 entre breakpoints é avisado, e pilha e fila são reconhecidas pelo uso na função parada.
- IntelliJ: modo apresentação e "Open a Sample" em Tools > Code Scope.
- Adaptador de Go: arrays, slices, matrizes, mapas, pilha, fila, structs, ponteiros, listas ligadas e condições, validados no VS Code com a extensão Go.

### Corrigido

Achados com programas difíceis nos debuggers reais (branch `estresse`):

- Python: listas e dicionários com mais de 100 itens mostram o tamanho real; `Counter` não mostra métodos como entradas; `dataclass` e classes com `__repr__` são desenhadas como objeto, e `enum` como valor.
- C#: posições depois da 25 não viram mais `?`; `int[,]` é desenhado como matriz; `HashSet` como conjunto; o valor devolvido e o nome da função aparecem como o aluno escreveu.
- Go: valores aparecem como o aluno escreve, sem o texto interno do Delve.
- Matriz com linha vazia ou nula continua sendo matriz, e struct dentro de array mostra os campos.
- Texto muito longo é cortado na coleta.

## 0.8.0

### Novo

- Setas pelo código: só vira seta embaixo do array a variável que o código usa como posição (colchetes, `get(i)`, comparação com o tamanho, conta de outra posição). `soma = 2` não aponta mais para a posição 2.
- Lista que ganha ou perde vários itens num passo (`addAll`, `extend`, `splice`, `del lista[1:3]`) anima o bloco inteiro e diz quais itens entraram ou saíram, em vez de só "redimensionada".
- Pilha de chamadas: arrays e listas das chamadas de baixo mostram os itens (`[38, 27, 43, 3]`), não só o tamanho. Na recursão sobre arrays dá para ver o pedaço que cada chamada recebeu. Exemplos novos de merge sort e quick sort em Java, Python e JavaScript.
- Plugin JetBrains: sem o navegador embutido (JCEF), o painel explica como ligar em vez de ficar vazio.
- Conjuntos: `HashSet` (Java), `set` (Python) e `Set` (JavaScript) aparecem como conjunto, sem índice nas caixas. As frases dizem o que entrou e o que saiu, e um `add` de um valor que já estava explica que nada mudou porque conjunto não guarda repetidos. Exemplos novos: `Conjunto.java`, `conjunto.py`, `conjunto.js`.
- Plugin JetBrains: configurações em Settings > Tools > Code Scope (velocidade das animações, modo iniciante, posições lidas, abrir o painel e parar em erros).
- Tour de primeiro uso no VS Code (Help > Get Started): abrir um exemplo, pôr o breakpoint e apertar F10, e os modos de adivinhar e de apresentação.
- Comando "Code Scope: Abrir um exemplo": copia os exemplos de Java, JavaScript ou Python, com o launch.json, para uma pasta que você escolhe e abre essa pasta. Os exemplos agora vão dentro da extensão.
- Cursor, Windsurf, VSCodium, Antigravity e outros editores feitos a partir do VS Code: o CI roda os testes de Java, JavaScript e Python no VSCodium, com os debuggers baixados do Open VSX, e cada tag `v*` publica o `.vsix` no Open VSX.
- IntelliJ IDEA e Android Studio (beta): plugin JetBrains para Java em `jetbrains/`. O painel e o coletor são os mesmos da extensão, rodando no navegador embutido da IDE; o depurador de Java da IDE responde as requisições do DAP. Como no VS Code, o programa para no erro que ninguém tratou e o painel explica o erro. Testado no IntelliJ IDEA 2026.2 com os exemplos de Java, comparando passo a passo com o VS Code (`jetbrains/self-test.ts`).
- Release: uma tag `v*` anexa o `.vsix` e o `.zip` do plugin JetBrains à release do GitHub e publica no Open VSX (quando o segredo `OVSX_PAT` existe).

## 0.7.0 (beta)

### Mudou

- `codeScope.animationSpeed` agora usa `slow`, `normal`, `fast` e `off` no `settings.json`. Os valores antigos (`lenta`, `rapida`, `desligada`) continuam funcionando.
- Pede VS Code 1.95 ou mais novo (antes, 1.90). No 1.90 até o 1.94, o debugger de JavaScript que vem com o VS Code não mostrava os objetos ao dar F10 por cima de um `new`; o teste de integração agora roda no 1.95 para garantir.

### Corrigido

- Temas de alto contraste: as bordas dos cartões, caixas e tabelas usam a borda do tema (antes quase sumiam sobre o preto ou o branco), e a próxima linha ganha um contorno, já que esses temas não pintam o fundo dela.
- A árvore de recursão encostava nas variáveis logo abaixo dela.
- Leitor de tela: a matriz agora é lida como tabela, linha por linha (as células estavam fora de qualquer linha).
- Contraste: texto cinza sobre o fundo amarelo de "mudou" e sobre a próxima linha, a variável que saiu de escopo e as posições fora do intervalo da busca ficavam abaixo de 4,5:1. As posições fora do intervalo agora ficam com borda tracejada e número cinza, em vez de transparentes.
- Setas com nome comprido em posições vizinhas se cobriam ("inicio" e "encontradoEm" na busca binária). Agora a etiqueta que encostaria na outra desce uma linha.
- Árvore de recursão: as chamadas que ficam no meio de duas outras (`fib(3)`, `fib(4)`) se amontoavam numa coluna, longe das linhas que as ligam. Agora cada uma fica na ponta da sua linha.
- Alto contraste claro: o trecho de código na caixa da condição ficava branco sobre fundo claro. O VS Code dá cor própria ao `<code>` dos painéis; o painel agora usa as cores dele.
- Seta na posição 0 com nome mais largo que a caixa ("inicio") saía pela borda esquerda.

## 0.6.0 (beta)

### Novo

- Árvore de recursão: quando a recursão se divide (`fib(n - 1) + fib(n - 2)`), todas as chamadas aparecem com o que devolveram, e o painel diz quantas vezes a mesma conta foi refeita.
- Modo de adivinhar ("Adivinhar antes"): antes de uma linha rodar, o painel pergunta quanto a variável vai valer e, depois do F10, diz se o palpite acertou, com placar.
- Modo apresentação (comando "Code Scope: Modo apresentação"): o painel grande ao lado do código, com letra maior e animações mais lentas, para projetar ou gravar a tela.
- Salvar imagem: o passo atual vira PNG, para slides e listas de exercício.
- Lista de objetos: cada objeto aparece dentro da sua posição, com a classe quando o array mistura classes.
- Grafo: dicionário de listas que apontam para as próprias chaves vira grafo, com visitados, nó atual e fila.
- try/catch: o passo que entra no catch explica a linha que deu erro e o pulo.
- Herança e polimorfismo: a explicação diz quando rodou a versão da subclasse ou a herdada.
- Texto lido letra por letra vira uma fileira de letras com a seta do índice.
- Pegadinhas de número: divisão de inteiros, `//` do Python, `0.1 + 0.2` e overflow.
- Identidade e igualdade: quando a condição compara dois objetos, a explicação diz se a pergunta foi "é o mesmo objeto?" ou "tem o mesmo conteúdo?", com as pegadinhas do `==` entre textos no Java, do `equals` (ou `__eq__`) que a classe não escreveu e do `equals` de array.
- Mudar no lugar ou criar outro: `sort` e `reverse` mudam a própria lista (e o outro nome dela também), `sorted`, `slice`, `[:]` e `Arrays.copyOf` criam outra, e o texto novo de `s.trim();` que ninguém guardou é explicado com a linha que guardaria.
- Quanto custa: embaixo do contador de comparações, a contagem do programa ao lado das curvas log n, n, n log n e n², para o n dele e para 1000. O painel não afirma qual curva o programa segue: passos pulados com F5 não são contados.
- C#: adaptador próprio para o debugger da extensão C# (arrays, `List`, `Stack`, `Queue`, `Dictionary`, objetos e listas ligadas), validado com o debugger real, e exemplos em `samples/csharp`.
- C: adaptador próprio para a extensão C/C++ com gdb (arrays, ponteiros para struct e listas ligadas), validado com o debugger real, e exemplos em `samples/c`. Variável declarada abaixo da linha parada ainda guarda lixo de memória, então só aparece depois que a declaração roda; um ponteiro com lixo não vira nó.
- Para quem quer contribuir: guia em inglês (`CONTRIBUTING.md`) e português, lista de tarefas para começar (`docs/good-first-issues.md`), formulários de issue e de pull request nos dois idiomas.

## 0.5.0

### Novo

- Teste de mesa: uma linha por passo e uma coluna por variável, com a célula que mudou marcada e uma coluna de chamada quando há recursão. Clicar no passo leva até ele.
- Erros explicados: o programa para nas exceções que ninguém trata (configuração `codeScope.pauseOnErrors`) e o painel diz o que aconteceu em palavras simples. Índice fora do limite desenha a posição que não existe; também há explicação para null/undefined/None, divisão por zero, chave inexistente, recursão sem fim e outros.
- Pilha de chamadas e recursão: um cartão por chamada, cada um com as próprias variáveis, e o valor devolvido quando a chamada termina.
- Objetos e referências: um cartão por objeto, com as variáveis que apontam para ele. Duas variáveis no mesmo objeto (ou no mesmo array) aparecem como uma coisa só, com a explicação de que não é cópia.
- Listas ligadas desenhadas como nós e setas e árvores binárias como árvores, reconhecidas pela classe que aponta para ela mesma.
- Dicionários: `HashMap` e outros `Map` do Java, `dict` do Python, objeto literal e `Map` do JavaScript, numa tabela de chave e valor.
- Condições quebradas em partes antes de rodar, cada uma verdadeira ou falsa com os valores no lugar dos nomes, respeitando o curto-circuito.
- Buscas e ordenações: posições comparadas contornadas, intervalo da busca (inicio e fim, lo e hi...) com o resto apagado, e contadores de comparações e trocas.
- Escopo: a variável que sai de escopo fica um passo, riscada; a variável de um bloco que esconde outra de mesmo nome e o parâmetro com o nome de um campo do objeto são explicados.
- O painel fala inglês e português e segue o idioma do VS Code: português quando o VS Code está em português, inglês nos outros casos. Valem as explicações, os rótulos do painel, os textos para leitores de tela, os comandos e as configurações.
- README em inglês (`README.md`) e em português (`README.pt-br.md`).
- Exemplos novos nas três linguagens: fatorial, erro de índice, referências, lista ligada, árvore binária, dicionário, busca binária e escopo.

### Corrigido

- `HashMap` aparecia como lista, com valores como `HashMap$Node@44 "sol":"1"`.
- As variáveis "Return value" (JavaScript) e "(return) f" (Python) apareciam no painel como se fossem do aluno.
- `double` no Java aparecia com a vírgula e as casas do sistema ("150,000000"); agora sai como no código ("150.0").
- A tela inicial do painel pedia um breakpoint "num programa Java"; agora vale para qualquer linguagem.
- CI: os testes de JavaScript falhavam com o Node 20, que o js-debug do VS Code 1.143 não consegue debugar; o CI passa a usar o Node 24, e a documentação pede o Node 22 ou mais novo.

## 0.4.0

### Novo

- Funciona com qualquer linguagem que tenha debugger no VS Code. Cada linguagem tem um adaptador que traduz o formato do seu debugger; as que não têm usam o modo genérico.
- JavaScript e TypeScript: arrays, matrizes, pilha (`push`/`pop`) e fila (`push`/`shift`), validados com o debugger real do Node que vem no VS Code. Variáveis de `let` e `const` dentro de laços aparecem, e as que o Node põe em todo módulo (`__dirname`, `require`...) ficam de fora.
- Python: `list`, `tuple`, `deque`, matrizes, pilha (`append`/`pop()`) e fila (`pop(0)`/`popleft()`), validados com o debugpy real. A troca `a, b = b, a` é reconhecida num passo só.
- Modo genérico para C#, C/C++, Go, Rust e outras: coleções indexadas, inteiros e valores simples.
- A explicação de fluxo entende `elif` e a sintaxe do Python.
- Exemplos em JavaScript e Python, e um workspace que abre os exemplos das três linguagens no F5.
- Testes de integração com os debuggers reais de JavaScript e Python, também no CI.

## 0.3.0

### Novo

- Pilha desenhada como uma torre aberta em cima: `push` faz o item cair no topo, `pop` faz ele subir e sumir, e a etiqueta "topo" acompanha. A torre fica presa pela base, então empilhar não empurra os itens de baixo.
- Fila desenhada como uma esteira com saída e entrada: `offer` entra pela direita, `poll` sai pela frente, com as etiquetas "frente" e "fim".
- O papel da coleção vem do código: `Stack` e `Queue` pelo tipo, e `ArrayDeque`/`LinkedList` pelos métodos usados (`push`/`pop` ou `offer`/`poll`). A ordem do `ArrayDeque` usado como pilha é corrigida para o topo ficar em cima.
- Explicações com a regra de cada estrutura ("na pilha, sai sempre o último que entrou") e uma nota para `peek()`, que só olha a ponta sem tirar nada.
- Item removido de lista, pilha ou fila sai animado, e os vizinhos fecham o espaço no mesmo movimento.
- Exemplos novos: Pilha, Fila e Parenteses.

### Corrigido

- Elementos de coleções com tipos embrulhados (`Character`, `Integer`...) apareciam como `'Character'`; agora o valor de verdade é lido.

## 0.2.0

### Corrigido

- O painel mostrava `?` em todas as posições com o Java Debugger real: os elementos se chamam `0`, `1`... e não `[0]`, e objetos vêm como `int[5]@10`. Encontrado pelo novo teste de integração.

### Novo

- Matrizes (`int[][]`) desenhadas como grade, com a linha e a coluna lidas do código (`grade[i][j]`).
- Listas (`ArrayList`, `LinkedList`...): inserção e remoção animadas, lista vazia visível desde a criação.
- `char` com aspas simples; boolean, char, double e String entre as variáveis.
- Linha que executou e próxima linha, com o texto do código.
- Explicação do caminho do programa: if verdadeiro ou falso, laço que continua ou termina, volta ao início do laço, break.
- Frases de ponteiro mais naturais: "avançou", "recuou", "voltou para 0".
- Linha do tempo com controle deslizante, Home/End e "voltar ao passo mais recente".
- Configurações: modo iniciante, velocidade da animação, limite de elementos, nomes que não viram seta, abrir o painel ao iniciar o debug.
- Comandos "Mostrar painel" e "Limpar histórico".
- Teste de integração com o Java Debugger real e CI no GitHub Actions, que também gera o `.vsix`.

## 0.0.1

- Primeira versão: arrays Java como caixas, ponteiros `i`/`j`, animação de troca, histórico de passos e texto explicativo.
