# Como contribuir com o Code Scope

[English](CONTRIBUTING.md) | **Português**

O Code Scope existe para ajudar quem está entrando na programação a enxergar o que o código faz. Toda contribuição que deixa isso mais claro é bem-vinda: código, um exemplo novo em `samples/`, uma frase de explicação melhor, uma correção no README, um relato de bug.

Você não precisa ser experiente para ajudar. Se está aprendendo e alguma coisa no painel te confundiu, abrir uma issue contando isso já é uma contribuição valiosa: é exatamente o tipo de retorno que o projeto precisa.

## Antes de começar

- Procure nas [issues](https://github.com/celoramos/Code-Scope/issues) se o assunto já está sendo discutido.
- Para mudanças grandes (uma estrutura de dados nova, outra linguagem), abra uma issue antes para combinar o caminho.
- Bons pontos de partida: a lista de [tarefas para começar](docs/tarefas-para-comecar.md), com o que fazer, onde mexer e como saber que terminou.

## Preparando o ambiente

Você precisa de Node.js 22 ou mais novo e VS Code. Para os testes de integração do Java, também de um JDK (os testes usam o 21).

```bash
git clone https://github.com/celoramos/Code-Scope.git
cd Code-Scope
npm install
```

Abra a pasta no VS Code e aperte **F5**. Uma segunda janela do VS Code abre com a extensão carregada e os exemplos de Java, JavaScript e Python abertos. Para debugar Java, instale o Extension Pack for Java (`vscjava.vscode-java-pack`); para Python, a extensão Python (`ms-python.python`).

Durante o desenvolvimento, `npm run watch` recompila a cada alteração; recarregue a janela de teste com `Ctrl+R`.

## Verificando sua mudança

Rode antes de abrir o pull request:

```bash
npm run compile            # checa os tipos (extensão e painel) e gera dist/
npm test                   # testes unitários, rápidos
npm run test:integration   # debuga os exemplos de Java, JavaScript e Python com os debuggers reais
```

Para rodar só parte dos testes de integração, use `CODE_SCOPE_GREP` com um pedaço do nome ou uma expressão regular (`CODE_SCOPE_GREP=JavaScript npm run test:integration`, `CODE_SCOPE_GREP="JavaScript|Python"`). `CODE_SCOPE_EXTENSIONS` troca a lista de extensões instaladas no VS Code de teste (separadas por vírgula; vazia não instala nenhuma), e `CODE_SCOPE_VSCODE` escolhe a versão dele (padrão `stable`).

O teste de integração baixa um VS Code isolado em `.vscode-test/` na primeira vez e leva alguns minutos. Ele não mexe no seu VS Code. O CI roda os três a cada pull request.

Os testes de Python precisam de um interpretador. Aponte um com a variável `CODE_SCOPE_PYTHON` ou, sem instalar nada, descompacte o *Windows embeddable package* do python.org em `.vscode-test/python` e renomeie o arquivo `python3XX._pth` que vem nele. Sem interpretador, eles são pulados com um aviso.

Os testes de C# e de C precisam do .NET SDK, do gcc e do gdb no `PATH`. Sem instalar nada, eles também podem ficar em `.vscode-test/dotnet` (o script oficial `dotnet-install` com `-InstallDir`) e em `.vscode-test/w64devkit` (o pacote do w64devkit descompactado ali): o teste acrescenta os dois ao `PATH` do VS Code de teste. Sem eles, esses testes são pulados.

Para conferir o plugin JetBrains, `./gradlew runIde -PselfTest=<Exemplo>:<linha>:<passos>` em `jetbrains/` abre um IntelliJ de verdade, debuga `samples/java/<Exemplo>.java` e grava o que o painel desenhou. Depois, `npx tsx jetbrains/self-test.ts <Exemplo>` compara, passo a passo, com o que o VS Code desenhou no mesmo exemplo.

Se mudou algo visual, teste no VS Code com um tema claro e um escuro, e com animações desligadas (`codeScope.animationSpeed: desligada`).

## Onde fica cada coisa

| Pasta | O que tem |
|---|---|
| `src/debug` | Conversa com o debugger pelo Debug Adapter Protocol. Em `adapters/` fica um arquivo por linguagem (`java.ts`, `python.ts`, `rust.ts`...), o modo genérico (`generic.ts`), a interface comum (`adapter.ts`) e o registro que escolhe o adaptador (`index.ts`). `dapCollector.ts` monta o passo; `heapCollector.ts` lê os objetos; `conditionEval.ts` pergunta ao programa o valor de cada parte de uma condição; `pauseOnErrors.ts` liga a pausa nas exceções não tratadas. |
| `src/model` | O modelo neutro de linguagem: `Snapshot`, diff entre passos, histórico, setas, textos explicativos, e um módulo por conceito: `calls.ts` e `callTree.ts` (pilha e árvore de chamadas), `heap.ts` e `heapIdentity.ts` (objetos, listas ligadas, árvores), `graph.ts`, `classes.ts` (herança), `errors.ts` (erros e try/catch), `condition.ts`, `focus.ts` (comparações e intervalo de busca), `scope.ts`, `text.ts`, `numbers.ts`, `predict.ts` (modo de adivinhar), `trace.ts` (teste de mesa). Não importa nada do VS Code. |
| `src/model` (novidades) | `annotations.ts` lê os comentários `@exercise`, `@expect` e `@note`; `details.ts` é a visão técnica de um passo; `session.ts` salva, reabre, compara e busca execuções; `priority.ts` explica as filas de prioridade. |
| `src/core` | `collectStep.ts`: uma parada do debugger virando `Snapshot`, usado pela extensão do VS Code e pelo plugin JetBrains. |
| `src/host` | `standalone.ts`: o painel, o modelo e o coletor empacotados para o plugin JetBrains, falando com a IDE por `bridge.ts`. |
| `src/webview` | O provider do painel e o protocolo de mensagens entre extensão e painel. |
| `jetbrains` | O plugin do IntelliJ em Kotlin. `JavaDap.kt` lê a JVM pela JDI e responde `threads`, `stackTrace`, `scopes`, `variables`, `evaluate` e `exceptionInfo` no formato do Java Debugger do VS Code, então `src/debug/adapters/java.ts` funciona sem mudar. `bundle-panel.ts` gera o HTML do painel que o plugin carrega. Gere com `./gradlew buildPlugin`; teste com `./gradlew runIde`. |
| `media` | O painel, sem framework: scripts em `media/src`, CSS em `media/css`, um arquivo por componente. `npm run compile` junta o CSS em `dist/main.css`. |
| `samples` | Exemplos por linguagem, cada pasta com o seu `launch.json`, e `exemplos.code-workspace` que abre todas juntas. |
| `test` | Testes unitários (`*.test.ts`) e de integração (`test/integration`). |

A regra mais importante da arquitetura: **nada do formato do debugger sai de `src/debug`**. O resto do projeto só conhece o `Snapshot`. É isso que permite suportar outras linguagens sem reescrever o painel.

## Receitas

### Adicionar um exercício

Escreva o erro num exemplo e coloque `@exercicio`, `@espera` e `@nota` em comentários. Não precisa de mais nada: não existe lista de exercícios.

### Adicionar um exemplo

1. Crie o arquivo na pasta da linguagem em `samples/`, com um comentário indicando onde pôr o breakpoint.
2. No Java, adicione uma configuração com o mesmo nome em `samples/java/.vscode/launch.json`. Em JavaScript e Python a configuração "Arquivo aberto" já serve.

### Melhorar um texto explicativo

As frases ficam em `src/model/messages.ts`, em português e em inglês lado a lado; `src/model/explain.ts` (o que mudou) e `src/model/flow.ts` (o caminho do programa) escolhem qual usar. Os textos do painel ficam em `src/webview/strings.ts`, e os de comandos e configurações em `package.nls.json` (inglês) e `package.nls.pt-br.json`. Mudou uma frase? Mude nos dois idiomas. Cada frase tem teste em `test/explain.test.ts`, `test/flow.test.ts` ou `test/i18n.test.ts`; atualize o teste junto. Escreva para quem está vendo código pela primeira vez: frases curtas, sem jargão que o aluno ainda não conhece.

### Suportar uma estrutura de dados nova

1. Rode o teste de integração com um exemplo que use a estrutura e veja em `out-test/<Exemplo>.json` o que o debugger devolve (a parte `probe`). Para ver tudo, inclusive a pilha de chamadas inteira e objetos abertos em três níveis, acrescente o exemplo em `test/integration/discover.itest.ts` e rode com `CODE_SCOPE_DISCOVER=1 CODE_SCOPE_GREP=Descoberta`: o resultado fica em `out-test/discover-*.json`.
2. Ensine o adaptador da linguagem (`src/debug/adapters/`) a reconhecer o formato no `shape()`; o `dapCollector.ts` converte para o `Snapshot`.
3. Se o `Snapshot` não comportar a estrutura, estenda o modelo em `src/model/snapshot.ts` sem colocar nada específico de uma linguagem nele.
4. Cubra o diff e o texto em `test/`, e adicione um caso no teste de integração.

### Suportar outra linguagem

Sem fazer nada, a linguagem já usa o modo genérico, que mostra pouco e não entra no README. Para ela ganhar um adaptador próprio:

1. Debugue um programa curto na linguagem com o painel aberto e o canal **Output > Code Scope** no nível *Debug*: as linhas `scopes` e `locals` mostram o formato que o debugger usa.
2. Crie `src/debug/adapters/<linguagem>.ts` implementando `LanguageAdapter` (veja `adapter.ts`). O comentário no topo deve listar os formatos observados, como em `java.ts` e `javascript.ts`.
3. Registre o adaptador em `ADAPTERS`, no `src/debug/adapters/index.ts`, com os tipos de sessão (`session.type`) e as extensões de arquivo.
4. Se a linguagem tiver pilha e fila próprias, implemente `collectionRole` olhando os métodos usados no código (`methodsCalledOn` ajuda).
   Quando o debugger escreve os valores de um jeito muito diferente, como em PHP, Ruby, Rust, Dart e Lua, traduza-os antes: `translated.ts` tem a parte comum.
5. Cubra o adaptador num teste próprio (`test/php.test.ts` é um exemplo) com valores reais do debugger, e acrescente a linguagem em `test/integration/linguagens.itest.ts`, com o mesmo programa em `samples/<linguagem>`. Só então ela entra na tabela do README.

O modelo, o histórico e o painel não mudam. A explicação de fluxo (`flow.ts`) entende `if`, `for` e `while` no começo da linha, então serve para a maioria das linguagens.

## Estilo

- Comentários e mensagens de commit em português ou inglês. Textos do painel e explicações sempre nos dois idiomas.
- Comentários explicam o porquê, não o que a linha faz.
- No painel, nenhuma cor escrita direto no CSS fora do bloco `:root`: tudo vem do tema do VS Code, para funcionar em qualquer tema e em alto contraste.
- Todo movimento respeita `prefers-reduced-motion` e a configuração de velocidade.
- Sem emojis na interface, na documentação e nos commits.
- Mensagens de commit no formato `tipo: descrição` (`feat`, `fix`, `docs`, `style`, `test`, `chore`).

## Seu primeiro pull request

Se você nunca mandou um, o caminho inteiro é este:

1. Escolha uma das [tarefas para começar](docs/tarefas-para-comecar.md) e comente na issue dela, para ninguém mais pegar a mesma.
2. Clique em **Fork** na [página do projeto](https://github.com/celoramos/Code-Scope). O GitHub faz uma cópia que é sua. Baixe essa cópia e crie uma branch:

   ```bash
   git clone https://github.com/SEU-USUARIO/Code-Scope.git
   cd Code-Scope
   npm install
   git switch -c minha-tarefa
   ```

3. Faça a mudança e confira com `npm run compile`, `npm run lint` e `npm test`.
4. Salve e envie para a sua cópia, com os arquivos que você mudou no lugar dos do exemplo:

   ```bash
   git add src/model/errors.ts test/errors.test.ts
   git commit -m "fix: explica o InputMismatchException"
   git push -u origin minha-tarefa
   ```

5. Abra a sua cópia no GitHub e clique em **Compare & pull request**. Escreva `Closes #38` na descrição, com o número da sua issue, e ela se fecha sozinha quando a mudança entrar.

No primeiro pull request, as verificações automáticas esperam alguém do projeto liberar. É normal, e você não precisa fazer nada. Travou no meio? Abra como **rascunho** (draft) e pergunte ali mesmo, em português ou inglês.

## Pull requests

- Um assunto por pull request.
- Descreva o que mudou e como testou. Se mudou algo visual, uma captura do painel ajuda muito (o botão "Salvar imagem" do painel faz uma).
- Testes novos para comportamento novo.

Ao contribuir, você concorda que sua contribuição é licenciada sob a [licença MIT](LICENSE) do projeto, e se compromete a seguir o [código de conduta](CODE_OF_CONDUCT.md).
