# Code Scope

**English** | [Português](README.pt-br.md)

Code Scope shows your code running, for people learning to program. While you debug, a side panel draws your program and, on every F10, animates what changed and explains it in plain words. Think of it as someone drawing your program on a whiteboard.

It works with Java, JavaScript, TypeScript, Python, C#, C, C++, Go, PHP, Ruby, Rust, Dart and Lua. It runs in VS Code, Cursor, Windsurf, VSCodium and Antigravity, and in IntelliJ IDEA and Android Studio (beta, Java only). The panel sits next to your code and uses your theme's colors. It opens no browser, needs no account and sends nothing to the internet. Free and open source ([MIT](LICENSE)).

> **Beta.** Code Scope is on the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=code-scope.code-scope) and is still a beta for people to try and help shape. If something looks wrong or confusing, [open an issue](https://github.com/celoramos/Code-Scope/issues/new/choose): that is the most useful help right now.

<p align="center">
  <img src="docs/video-en.gif" alt="Code Scope explaining an index out of range bug in 60 seconds" width="320">
</p>

<p align="center"><a href="docs/video-en.mp4">Watch with sound</a></p>

## What the panel shows

<p align="center">
  <img src="docs/demo.gif" alt="Code Scope stepping through BubbleSort" width="320">
</p>

### First day of programming

If you have never programmed, start here, with nothing to set up:

- **Watch it run:** opens your Python, JavaScript, Java, PHP, Ruby, Rust, Dart or Lua file already stopped at the first line. No breakpoint and no `launch.json` needed.
- **Next line and Run slowly:** the program moves from the panel itself, one line per click, or on its own, with time to read each step.
- **First steps:** ten short lessons, from writing on the screen to your first function. Each one has a challenge that the panel checks, and your progress is saved.
- **Variables as boxes:** the name on top, the value inside and the type below (whole number, text, true or false).
- **Program screen:** what `print` wrote shows up in the panel, with the new part marked. When the program is waiting for you to type, the panel says so.
- **Errors before running:** missing a parenthesis, a quote or a colon? The panel shows the line and says what is missing, instead of the raw message. It also warns about `=` in place of `==`.
- **Clickable words:** variable, loop, condition, index and other terms in the explanations open a short definition.

### Arrays, lists and matrices

An array is a row of boxes. The box that changed flashes and stays highlighted, and a swap shows the two boxes crossing over, even when the code uses a `temp` variable and takes two steps. Variables the code uses as a position, like `i`, `j`, `inicio` and `fim`, become colored arrows that slide under the boxes. `soma = 2` does not point at position 2.

In a list, a new item appears and the ones after it make room; an item that leaves goes away and its neighbors close the gap. In a matrix, the row and column the code reads are highlighted and the cell where they cross gets an outline; a three-dimensional array shows one matrix per layer. In a set (`HashSet`, Python `set`, JavaScript `Set`), boxes have no index, and adding a value that is already there is explained: a set keeps no duplicates.

| Matrix | List |
|:---:|:---:|
| <img src="docs/matriz.gif" alt="Matrix with row i and column j highlighted" width="320"> | <img src="docs/lista.gif" alt="ArrayList receiving an item in the middle" width="320"> |

### Stacks and queues

The panel recognizes the role of a collection by how the code uses it. A stack is a tower: a pushed item drops onto the top and a popped one rises and fades, with the "top" label following along. A queue is a conveyor belt: items enter from the right and the one in front leaves on the left. A deque (`addFirst` with `pollLast`, `appendleft` with `pop`) enters and leaves at both ends. A priority queue (`PriorityQueue`, `heapq`) shows the array and the same values as a tree, level by level, and the text says who entered and who is at the root now.

| Stack | Queue |
|:---:|:---:|
| <img src="docs/pilha.gif" alt="Stack of plates: push and pop at the top" width="320"> | <img src="docs/fila.gif" alt="Bank line: enter at the back, leave at the front" width="320"> |

### Conditions, searches and errors

Before an `if` or a loop runs, its condition is split into parts. Each part is marked true or false, with the values in place of the names (`ordenado[meio] == alvo (17 == 25)`), and parts that short-circuit skips are greyed out. After the line runs, the text says which path the program took: "the condition on line 8 was false: the program skipped the if block".

In searches and sorts, the positions being compared get an outline, the part of the array a search has already discarded fades out, and the panel counts comparisons and swaps. Under the counter, a table puts the program's count next to log n, n, n log n and n², for its own size and for 1000 positions, where a loop inside a loop already makes a million comparisons.

When the program crashes, the panel stops at the error and explains it in plain words, with a hint of where to look and the original message below. An index out of range shows the position that does not exist, dashed, next to the array. Inside a `catch`, the panel explains which line raised the error and that the rest of the `try` did not run. When the error leaves one function and is handled in another, it also says which calls were interrupted on the way, in Python, JavaScript, TypeScript, Java and C#.

| Binary search | Error explained |
|:---:|:---:|
| <img src="docs/busca.gif" alt="The condition with its values, the compared position and the discarded half" width="320"> | <img src="docs/erro.gif" alt="Index out of range: the position that does not exist" width="320"> |

### Functions, recursion and objects

When a function calls another one, or itself, the call stack shows one card per call, each with its own variables. In Python, JavaScript, TypeScript, Java, C# and Ruby, the call that finishes leaves saying what it returned. When recursion splits in two, like `fib(n - 1) + fib(n - 2)`, a recursion tree shows every call, the value each one returned and how many times the same work was redone.

Objects of the classes you wrote become cards labeled with the variables that point to them. Two names on one card are two variables on the same object, not a copy. A list of objects shows each object inside its position (`turma[1]` with its name and grade). When a subclass method runs, the panel says why it was that version (polymorphism). A list, stack or dictionary kept inside the object is told item by item: "6 was pushed onto the top of this.pilha".

In C and C++, the panel says where each pointer points, the value stored there and which variable changed when the line writes through it: "x changed from 3 to 10, because *p is x". Arrays and matrices from `malloc` show their items, and after `free` it warns that the memory is no longer valid.

| Recursion tree | List of objects |
|:---:|:---:|
| <img src="docs/recursao.gif" alt="fib(4): every call with what it returned" width="320"> | <img src="docs/objetos.gif" alt="Each student inside its position, with melhor pointing to one" width="320"> |

### Dictionaries, trees and graphs

Dictionaries (`HashMap`, `dict`, JavaScript objects and `Map`) become a key and value table: a new key slides in and a replaced value flashes. A dictionary of lists that point to its own keys becomes a graph, with the visited nodes, the current one and the queue of a breadth-first search.

Linked lists are drawn as nodes and arrows, binary trees as trees.

| Binary tree | Graph |
|:---:|:---:|
| <img src="docs/arvore.gif" alt="A binary search tree growing one insertion at a time" width="320"> | <img src="docs/grafo.gif" alt="Breadth-first search: visited, current and waiting nodes" width="320"> |

### Exercises and teacher notes

Exercises and notes live in comments in the code, so anyone teaching needs only a text editor. They work in every language with `//` or `#` comments.

```java
// @exercise This loop has a bug: the sum should be 15.
// @expect soma = 15
int soma = 0;
// @note Look at how far i goes.
for (int i = 0; i < numeros.length - 1; i++) {
```

The panel shows the goal, checks each `@expect` against the program's real values and says at which step the goal was reached. An `@expect` can name a variable, a position (`numeros[2]`) or a whole array (`numeros = [1, 2, 3]`). A `@note` appears when the program stops on the line below it, or on its own line when it comes after the code. In Portuguese, `@exercicio`, `@espera` and `@nota` work too. The `Exercicio` samples are ready to try.

### Classic traps

The panel explains these when they happen in your program:

- **Numbers:** integer division, `0.1 + 0.2` and overflow.
- **`==` versus `equals`** (and `is` versus `==` in Python): the text says whether the condition asked "same object?" or "same contents?", as in `==` between two equal Java strings, or `equals` in a class that never wrote one.
- **Changing in place or creating a new one:** `x.sort()` changes the list itself, `sorted(x)`, `slice()` or `Arrays.copyOf` make a new one, and `s.trim();` alone on a line creates a text nobody keeps.
- **Scope:** a variable that leaves scope stays one step, crossed out, and a block variable that hides another one with the same name is marked.
- **Text:** a string read letter by letter becomes a row of letters with the index arrow.

### History and extra tools

The timeline shows "Step 7 of 13", with a slider to jump to any step; reviewing the history does not rewind the program. A trace table fills in as you go, one row per step and one column per variable, like the desk check done on paper.

- **Guess first:** before a line runs, the panel asks what the variable will be, whether the program will enter the `if`, whether the loop goes around again or how many times it will. Then it says if the guess was right and keeps the score.
- **Presentation mode:** the panel opens large next to the code, with bigger text and slower animations, ready to project or record.
- **Save image:** the current step becomes a PNG, for slides, notes or to share.
- **Save GIF:** the whole run becomes an animated GIF, up to 80 steps.
- **Save page:** the run becomes an `.html` file that opens in any browser, nothing to install, with the code on one side and the steps on the other. Good for sending to a class or to whoever is helping you.
- **Save session:** the run becomes a file anyone can reopen with **Code Scope: Open a saved session**, no debugger needed. The page and the session carry the program's code and values, and keep the source file's name, not its folders.
- **Compare:** this run next to a saved session, with steps, comparisons and swaps. Save a bubble sort, run a quick sort and see the difference.
- **Details:** adds the technical view of each step, like `v[1]: 5 → 3`, under the plain sentences.
- **Find:** type a variable to jump to the steps where it changed, or any text to jump to the lines that contain it.

Saving, comparing and finding are under **More options**.

The panel, the explanations and the lessons are in English and Brazilian Portuguese. To switch, click **Português** or **English** at the bottom of the panel, at any moment, even in the middle of a run. Until you choose, it follows your editor. If the editor is in English and the computer is set to Portuguese, it starts in Portuguese.

*Panel captures made with data from real debugger sessions (Java, JavaScript and Python), saved with the panel's own "Save image" button.*

## Languages

Each language has an adapter that translates its debugger's values for the panel. In PHP, Ruby, Rust, Dart, Lua and debuggers with no adapter, the panel names the variable it cannot draw.

| Language | What you need | Structures | Status |
|---|---|---|---|
| Java | [Extension Pack for Java](https://marketplace.visualstudio.com/items?itemName=vscjava.vscode-java-pack) and a JDK | arrays, matrices, `ArrayList`, `Stack`, `Queue`, `ArrayDeque`, `HashMap`, objects, linked lists, trees | validated with the real debugger |
| JavaScript and TypeScript | Node.js 22 or newer; the debugger ships with VS Code | arrays, matrices, stack, queue, objects as dictionaries, `Map`, class instances, linked lists, trees | validated on Node and in Chrome |
| Python | [Python extension](https://marketplace.visualstudio.com/items?itemName=ms-python.python) and Python | `list`, `tuple`, `deque`, `dict`, matrices, stack, queue, objects, linked lists, trees | validated with the real debugger |
| C# | [C# extension](https://marketplace.visualstudio.com/items?itemName=ms-dotnettools.csharp) and the .NET SDK | arrays, `List`, `Stack`, `Queue`, `Dictionary`, objects, linked lists | validated with the real debugger |
| C and C++ | Windows and Linux: [C/C++ extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools), a compiler and gdb. macOS: [CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb) and Apple's command line tools | arrays, matrices, pointers, memory from `malloc` and `new`, `struct` and classes, linked lists, trees, `std::vector`, `std::string`, `std::map`, `std::set`, `std::stack`, `std::queue` | tested with the real debugger: gdb on Windows and Linux, CodeLLDB on macOS. In gdb, `std::vector` and `std::string` work with or without pretty-printers; `std::map`, `std::set`, `std::stack` and `std::queue` need them (`-enable-pretty-printing`). CodeLLDB shows them all |
| Go | [Go extension](https://marketplace.visualstudio.com/items?itemName=golang.go) and Go | arrays, slices, matrices, maps, stack, queue, structs, pointers, errors, interfaces, channels, linked lists | validated with the real debugger |
| PHP | [PHP Debug](https://marketplace.visualstudio.com/items?itemName=xdebug.php-debug), PHP and Xdebug | lists and dictionaries (`array`), matrices, stack, queue, objects, linked lists, trees | tested with the real debugger |
| Ruby | [VSCode rdbg](https://marketplace.visualstudio.com/items?itemName=KoichiSasada.vscode-rdbg) and Ruby | `Array`, `Hash`, `Set`, matrices, stack, queue, objects, linked lists, trees | tested with the real debugger. After a breakpoint inside a function, rdbg skips lines on F10: use F11. In a folder with a space in its name, put only the file name in the `script` of `launch.json` |
| Rust | [CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb) and Rust | arrays, `Vec`, `VecDeque`, `HashMap`, `HashSet`, `String`, `struct`, `enum`, `Option`, linked lists with `Box` | tested with the real debugger. `BTreeMap` is not drawn yet. On Windows, use the GNU toolchain: with MSVC some values are missing ([limits](docs/known-limits.md)) |
| Dart | [Dart extension](https://marketplace.visualstudio.com/items?itemName=Dart-Code.dart-code) and Dart or Flutter | `List`, `Map`, `Set`, matrices, stack, queue, objects, linked lists, trees | tested with the real debugger |
| Lua | [Lua Debug](https://marketplace.visualstudio.com/items?itemName=actboy168.lua-debug) | tables as a list, a dictionary or an object, matrices, stack, queue, linked lists, trees | tested with the real debugger (Lua 5.4) |

The **Watch it run** button works in Python, JavaScript, Java, PHP, Ruby, Rust, Dart and Lua. In the others, set a breakpoint and press F5. For PHP, Ruby, Rust, Dart and Lua there is also a ready program, with its `launch.json`, in [`samples/`](samples).

With any other VS Code debugger the panel still opens and shows numbers, text and simple lists, with no guarantee: nobody has tested it.

The flow explanations (if, loops, break) work for every language in the table.

## Install

**VS Code** (1.95 or newer): install from the [Marketplace](https://marketplace.visualstudio.com/items?itemName=code-scope.code-scope), or run:

```bash
code --install-extension code-scope.code-scope
```

**Cursor, Windsurf, VSCodium, Antigravity:** Code Scope is not on Open VSX yet. Download `code-scope.vsix` from the [latest release](https://github.com/celoramos/Code-Scope/releases/latest) and use **Install from VSIX...** in the Extensions view. Java, JavaScript and Python work as in VS Code. Microsoft's C# and C/C++ debuggers do not run in these editors; use the open ones, **C#** by muhammad-sammy (netcoredbg) and **CodeLLDB**, which the tests do not cover yet.

**IntelliJ IDEA 2026.2 or newer, or an Android Studio built on it** (beta, Java only): download `code-scope-jetbrains-*.zip` from the [latest release](https://github.com/celoramos/Code-Scope/releases/latest), then go to **Settings > Plugins > gear icon > Install Plugin from Disk...**. Settings are in **Settings > Tools > Code Scope**.

## Get started

**Never programmed?** Click the Code Scope icon in the sidebar, then **Start the first steps**. The first lesson opens ready to run. Python and Java must be installed along with the language's extension (see [Languages](#languages)); JavaScript only needs Node.js.

**Already have a file?** Open it in the editor and click **Watch it run** in the panel. It works with Python, JavaScript, Java, PHP, Ruby, Rust, Dart and Lua.

**Another language, a project or a bigger program:**

1. Run **Code Scope: Open a sample** from the command palette and pick Java, JavaScript or Python. The **Get started with Code Scope** walkthrough in **Help > Get Started** does the same.
2. Open a sample and press F5. Samples stop by themselves on the first line, and the panel opens. In your own programs, set a breakpoint first: without one, the program runs to the end and there is nothing to draw.
3. Pick the debugger for your language if the editor asks. The ▷ button of extensions like Code Runner only runs the code, without the debugger.
4. Step with F10, or F11 to enter a call, and watch the panel.

In IntelliJ, open the panel from the Code Scope icon on the right: **Watch it run**, the first steps and **Save page** work as in VS Code, for Java. **Watch it run** compiles only the open file and the classes it uses, so no project setup is needed. You can also debug as usual: the panel opens when the debugger stops, and F8 or F7 steps.

With the panel focused, the left and right arrows move one step, and Home and End jump to the first and last. Samples cover sorting, searches, recursion, linked lists, trees, graphs, inheritance, `try/catch` and the traps above, each in the folders under [`samples`](samples).

If the panel does not show what you expected, open **Output**, pick **Code Scope** and set the level to *Debug*: the channel logs which adapter was used and what the debugger returned. Then check the [known limits](docs/known-limits.md) or [open an issue](https://github.com/celoramos/Code-Scope/issues/new/choose) with the log.

## How it works in VS Code

Code Scope adds an icon to the Activity Bar, with the panel inside it. It starts when you start debugging and opens the panel on the first stop of each session. You keep using VS Code's own debugger: breakpoints, F5, F10 and F11 work as usual.

On every stop, four things happen:

1. The language's debugger tells VS Code the program stopped, and Code Scope hears it.
2. Code Scope asks that debugger for the call stack, scopes and variables through the Debug Adapter Protocol, the protocol VS Code uses with every debugger.
3. Each debugger writes values its own way (`int[5]@10`, `(5) [5, 1, 4]`, `[5, 1, 4]`), so the language's adapter translates them into a snapshot with the line, the code, the arrays, the pointers and the simple values.
4. Code Scope compares the snapshot with the previous step, works out the arrows and the explanation, and sends the result to the panel, which animates the change.

The panel is a webview in plain HTML, CSS and JS, and its colors, fonts and borders come from your VS Code theme. Steps are saved in a history, so moving through the timeline only redraws what was saved and does not touch the running program. The [contributing guide](CONTRIBUTING.md) shows where each part lives in the code.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `codeScope.language` | `auto` | Language of the panel, the explanations and the lessons: `auto`, `pt-br` or `en`. The panel has a button for it, at the bottom |
| `codeScope.beginnerMode` | `true` | Shows the sentence explaining each step |
| `codeScope.animationSpeed` | `normal` | `slow`, `normal`, `fast` or `off`. If the system asks for reduced motion, animations are off regardless |
| `codeScope.maxElements` | `50` | How many positions of each array, list or matrix row are read |
| `codeScope.valueNames` | `temp`, `aux`, `alvo`, `soma`... | Integers with these names hold a value, not a position, and do not become arrows |
| `codeScope.revealOnDebug` | `true` | Opens the panel on the first stop of each debug session |
| `codeScope.pauseOnErrors` | `true` | Pauses the program on errors nobody handles, so the panel can show where and why it broke |

Commands in the palette: **Code Scope: Show panel**, **Code Scope: Clear history**, **Code Scope: Presentation mode**, **Code Scope: Open a sample**, **Code Scope: Open a saved session** and **Code Scope: Compare with a saved session**.

## Roadmap

1. PyCharm and WebStorm: Python and JavaScript in the JetBrains plugin
2. Open VSX
3. The newer concepts in C#

## Contributing

Code Scope is open source to help as many people as possible get into programming, and to help those already in it understand their own code better. You can help even if you are just starting: report what confused you, write a sample, improve an explanation or write the adapter for your favorite language.

The [good first issues](docs/good-first-issues.md) say what to do, where to look and how to know you are done. The [contributing guide](CONTRIBUTING.md) covers setup, tests and where each part of the code lives. All participation follows the [code of conduct](CODE_OF_CONDUCT.md). What changed in each version is in the [changelog](CHANGELOG.md) (in Portuguese).

## License

[MIT](LICENSE). You may use, study, modify and distribute it, including in classes and courses. Created and maintained by [@celoramos](https://github.com/celoramos); everyone who helped is on the [contributors page](https://github.com/celoramos/Code-Scope/graphs/contributors).
