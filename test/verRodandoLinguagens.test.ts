import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { cargoProgram, dartMainLine, rustFailure, rustProblem } from '../src/core/compiled';
import { findProblem } from '../src/core/brokenProgram';
import { nextOutside, outsideProgram } from '../src/core/programPhase';
import { canRun, RUBY_SCREEN, rubyConfig, runConfig, rustConfig, withoutFolder } from '../src/core/runConfig';
import { rustWrote } from '../src/core/compiled';
import { dartWrote } from '../src/core/dartScreen';
import { ScreenFile } from '../src/core/screenFile';
import { findTool, runTool } from '../src/core/tools';
import { missingDebugger } from '../src/debuggers';
import { readsInput } from '../src/model/input';
import { explainSyntax, placed, type SyntaxProblem } from '../src/model/syntaxErrors';
import { dartProblem, luaProblem, phpProblem, rubyProblem } from '../src/model/compilerErrors';
import { explainFailed, explainMissingTool } from '../src/model/missingTools';

/*
 * O "Ver rodando" em PHP, Ruby, Rust, Dart e Lua. As mensagens são as que as ferramentas escreveram de verdade:
 * PHP 8.4, Ruby 4.0, Rust 1.100, Dart 3.14 e Lua 5.4.
 */

const noNode = async () => '';

describe('ver rodando nas outras linguagens: a configuração', () => {
  it('PHP para na entrada e só usa o terminal quando o programa lê do teclado', () => {
    const quiet = runConfig('/p/ola.php', '<?php\necho "oi";\n');
    assert.deepEqual([quiet?.type, quiet?.program, quiet?.cwd, quiet?.port, quiet?.stopOnEntry], ['php', '/p/ola.php', '/p', 0, true]);
    assert.deepEqual(quiet?.runtimeArgs, ['-dxdebug.start_with_request=yes']);
    assert.equal(quiet?.console, 'internalConsole');
    const asks = runConfig('/p/ola.php', '<?php\n$nome = trim(fgets(STDIN));\n');
    assert.equal(asks?.console, 'integratedTerminal');
    // No terminal, o Xdebug ainda conta ao painel o que o programa escreve.
    assert.deepEqual(asks?.stream, { stdout: 1 });
  });

  it('Lua para na entrada, e o programa espera o debugger mandar a última linha antes de sair', () => {
    const quiet = runConfig('C:\\p\\ola.lua', 'print(1)');
    assert.deepEqual([quiet?.type, quiet?.program, quiet?.cwd, quiet?.stopOnEntry, quiet?.console], ['lua', 'C:\\p\\ola.lua', 'C:\\p', true, 'internalConsole']);
    assert.match(String((quiet?.env as Record<string, string>).LUA_INIT), /__gc/);
    const asks = runConfig('/p/ola.lua', 'local n = io.read("n")');
    assert.deepEqual([asks?.console, asks?.outputCapture], ['integratedTerminal', ['print', 'io.write']]);
  });

  it('Dart não tem parada na entrada: o breakpoint vai para a primeira linha do main', () => {
    assert.deepEqual(runConfig('/p/ola.dart', 'void main() {\n  print(1);\n}\n'), {
      type: 'dart',
      request: 'launch',
      name: 'Code Scope: ola.dart',
      program: '/p/ola.dart',
      cwd: '/p',
      console: 'debugConsole',
    });
    assert.equal(runConfig('/p/ola.dart', 'void main() {\n  var n = stdin.readLineSync();\n}\n')?.console, 'terminal');
    assert.equal(dartMainLine('int dobro(int n) {\n  return n * 2;\n}\n\nvoid main() {\n  // começo\n\n  var x = 1;\n}\n'), 8);
    assert.equal(dartMainLine('main() => print(1);\n'), 1);
    assert.equal(dartMainLine('Future<void> main(List<String> args) async {\n  /* a\n  b */ print(1);\n}\n'), 3);
    assert.equal(dartMainLine('void main() {\r\n  print(1);\r\n}\r\n'), 2);
    assert.equal(dartMainLine('void main()\n{\n  print(1);\n}\n'), 3);
    assert.equal(dartMainLine('int f() => 1;\n'), undefined);
  });

  it('Rust abre o programa compilado, parado no main, e escreve num arquivo que o painel lê', () => {
    const config = rustConfig('/p/ola.rs', { program: '/t/programa', crate: 'code_scope', cwd: '/p' }, '/t/tela.txt', '/t/erros.txt');
    assert.deepEqual([config.type, config.program, config.cwd, config.name], ['lldb', '/t/programa', '/p', 'Code Scope: ola.rs']);
    assert.deepEqual(config.preRunCommands, ['breakpoint set --one-shot true --name code_scope::main']);
    // Sem o terminal, no Windows, o que o programa escreve some.
    assert.deepEqual([config.terminal, config.stdio], ['integrated', [null, '/t/tela.txt', '/t/erros.txt']]);
  });

  it('Rust: o eprintln vai para a tela do painel, e a mensagem do panic, só para o cartão do erro', () => {
    assert.equal(rustWrote('olhando\n'), 'olhando\n');
    assert.equal(rustWrote("olhando\n\nthread 'main' (42) panicked at src/main.rs:4:20:\nindex out of bounds\nnote: run with `RUST_BACKTRACE=1`\n"), 'olhando\n');
    // A leitura pode cair no meio da mensagem.
    assert.equal(rustWrote('note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace\n'), '');
    assert.equal(rustWrote("thread 'main' panicked at 'x', a.rs:1:1\n"), '');
  });

  it('Ruby conecta no programa que o painel abriu num terminal', () => {
    const config = rubyConfig('/p/ola.rb', 4321);
    assert.deepEqual([config.type, config.request, config.debugPort, config.name], ['rdbg', 'attach', '127.0.0.1:4321', 'Code Scope: ola.rb']);
    // O código que copia a saída não pode virar um passo do programa.
    assert.match(RUBY_SCREEN, /<internal:/);
  });

  it('o botão vale para as cinco, e C, C++, C# e Go continuam no F5', () => {
    for (const file of ['/p/a.php', '/p/a.rb', '/p/a.rs', '/p/a.dart', '/p/a.lua', '/p/A.PHP']) assert.equal(canRun(file), true, file);
    for (const file of ['/p/a.c', '/p/a.cs', '/p/a.go', '/p/a.rbs', '/p/a.phpt']) assert.equal(canRun(file), false, file);
  });

  it('sem pasta aberta, ${workspaceFolder} vira a pasta do arquivo: a extensão do Lua põe isso sozinha', () => {
    const config = { type: 'lua', name: 'x', request: 'launch', cwd: 'C:\\p', path: ['${cwd}/?.lua', '${workspaceFolder}/?.lua'], stopOnEntry: true };
    assert.deepEqual(withoutFolder(config).path, ['${cwd}/?.lua', 'C:\\p/?.lua']);
    assert.equal(withoutFolder(config).stopOnEntry, true);
  });

  it('diz qual extensão falta para cada uma', () => {
    const need = (file: string) => missingDebugger(file, () => false)?.install.toLowerCase();
    assert.deepEqual(['/a.php', '/a.rb', '/a.rs', '/a.dart', '/a.lua'].map(need), ['xdebug.php-debug', 'koichisasada.vscode-rdbg', 'vadimcn.vscode-lldb', 'dart-code.dart-code', 'actboy168.lua-debug']);
  });
});

describe('ver rodando nas outras linguagens: as paradas', () => {
  it('Ruby para antes do programa, sem linha nenhuma: o painel anda até a primeira', () => {
    assert.equal(outsideProgram([]), false, 'nas outras, pilha vazia não quer dizer nada');
    assert.equal(outsideProgram([], 'rdbg'), true);
    assert.equal(outsideProgram([{ source: { path: '/p/ola.rb' } }], 'rdbg'), false);
    assert.equal(nextOutside('rdbg', 0), 'stepOver');
  });

  it('Rust depois do main: o código da biblioteca não é do aluno, mesmo com caminho no disco', () => {
    assert.equal(outsideProgram([{ source: { path: '/rustc/20ddd0171/library/core/src/ops/function.rs' } }, {}], 'lldb'), true);
    assert.equal(outsideProgram([{ source: { path: '/home/a/.rustup/toolchains/stable/lib/rustlib/src/rust/library/std/src/rt.rs' } }], 'lldb'), true);
    assert.equal(outsideProgram([{ source: { path: '/rustc/20ddd0171/library/std/src/io.rs' } }, { source: { path: '/p/ola.rs' } }], 'lldb'), false);
    assert.equal(nextOutside('lldb', 0), 'continue');
  });
});

describe('ver rodando nas outras linguagens: a saída em arquivo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-scope-tela-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('entrega só o que é novo, sem partir uma letra com acento ao meio', () => {
    const file = path.join(dir, 'tela.txt');
    const screen = new ScreenFile(file);
    assert.equal(screen.read(), '', 'o arquivo ainda não existe');
    const bytes = Buffer.from('Olá\n');
    fs.writeFileSync(file, bytes.subarray(0, 3));
    assert.equal(screen.read(), 'Ol');
    fs.appendFileSync(file, bytes.subarray(3));
    assert.equal(screen.read(), 'á\n');
    assert.equal(screen.read(), '');
  });

  it('Dart no terminal: a máquina virtual conta o que o programa escreveu', () => {
    const event = JSON.stringify({ jsonrpc: '2.0', method: 'streamNotify', params: { streamId: 'Stdout', event: { kind: 'WriteEvent', bytes: Buffer.from('Olá\n').toString('base64') } } });
    assert.equal(dartWrote(event), 'Olá\n');
    assert.equal(dartWrote('{"jsonrpc":"2.0","result":{"type":"Success"},"id":"1"}'), '');
  });

  it('um laço que escreve sem parar não enche a memória: vale o fim', () => {
    const file = path.join(dir, 'cheia.txt');
    fs.writeFileSync(file, `${'a'.repeat(3_000_000)}\nfim\n`);
    const text = new ScreenFile(file).read();
    assert.ok(text.length < 100_000 && text.endsWith('\nfim\n'), String(text.length));
  });
});

describe('ver rodando nas outras linguagens: achar as ferramentas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-scope-ferramentas-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('procura só no PATH, nunca na pasta do programa', () => {
    const exe = path.join(dir, process.platform === 'win32' ? 'rustc.exe' : 'rustc');
    fs.writeFileSync(exe, '', { mode: 0o755 });
    assert.equal(findTool('rustc', dir)?.toLowerCase(), exe.toLowerCase());
    assert.equal(findTool('rustc', ''), undefined);
    assert.equal(findTool('rustc', ['.', path.join(dir, 'nada')].join(path.delimiter)), undefined, 'pasta relativa não vale');
    fs.mkdirSync(path.join(dir, 'php'));
    fs.mkdirSync(path.join(dir, 'php.exe'));
    assert.equal(findTool('php', dir), undefined, 'uma pasta com o nome não é a ferramenta');
  });

  it('roda a ferramenta e conta se deu certo; no Windows, um .bat também', async () => {
    assert.deepEqual(await runTool(process.execPath, ['-e', 'console.log(1)']), { ok: true, out: '1\n', errors: '' });
    assert.equal((await runTool(process.execPath, ['-e', 'process.exit(3)'])).ok, false);
    assert.equal((await runTool(path.join(dir, 'nada'), [])).ok, false);
    if (process.platform !== 'win32') return;
    const bat = path.join(dir, 'com espaço.bat');
    fs.writeFileSync(bat, `@"${process.execPath}" -e "console.log(process.argv[1])" %*\r\n`);
    assert.equal((await runTool(bat, ['C:\\a b\\ola.php'])).out, 'C:\\a b\\ola.php\n');
  });
});

describe('ver rodando nas outras linguagens: input', () => {
  it('reconhece a linha que lê do teclado', () => {
    const reads: [string, string][] = [
      ['a.php', '$nome = trim(fgets(STDIN));'],
      ['a.php', '$nome = readline("Nome? ");'],
      ['a.rb', 'nome = gets.chomp'],
      ['a.rb', 'n = $stdin.gets.to_i'],
      ['a.rs', 'io::stdin().read_line(&mut nome).unwrap();'],
      ['a.dart', 'var nome = stdin.readLineSync();'],
      ['a.lua', 'local nome = io.read()'],
      ['a.lua', 'local n = io.read "n"'],
    ];
    for (const [file, line] of reads) assert.equal(readsInput(line, file), true, line);
    const quiet: [string, string][] = [
      ['a.php', '$linha = fgets($arquivo);'],
      ['a.php', 'echo "fgets(STDIN)";'],
      ['a.php', '# fgets(STDIN)'],
      ['a.rb', 'budgets = 3 # gets'],
      ['a.rb', 'arquivo.gets'],
      ['a.rs', '// stdin().read_line(&mut nome)'],
      ['a.lua', '-- io.read()'],
      ['a.lua', 'io.write("oi")'],
    ];
    for (const [file, line] of quiet) assert.equal(readsInput(line, file), false, line);
  });
});

describe('ver rodando nas outras linguagens: o programa que não começa', () => {
  const explain = (problem: SyntaxProblem | undefined, source: string) => {
    assert.ok(problem);
    const lines = source.split('\n');
    const view = explainSyntax(placed(problem, lines), lines, 'pt');
    return { line: view.line, text: view.sentences.join(' '), raw: view.raw };
  };

  it('PHP: o ; que faltou é da linha de cima, e não da que o PHP aponta', () => {
    const source = '<?php\n$nome = "Ana"\necho $nome;';
    const problem = phpProblem('\nParse error: syntax error, unexpected token "echo" in /p a/ponto.php on line 3\n\nErrors parsing /p a/ponto.php\n');
    assert.equal(problem?.file, '/p a/ponto.php');
    const seen = explain(problem, source);
    assert.equal(seen.line, 2);
    assert.match(seen.text, /Falta o ; no fim da linha/);
    assert.equal(seen.raw, 'Parse error: syntax error, unexpected token "echo"');
  });

  it('PHP: chave e parêntese que não fecharam, e texto sem aspas no fim', () => {
    const open = explain(phpProblem("PHP Parse error:  Unclosed '{' on line 2 in C:\\p\\chave.php on line 4"), '<?php\nif (true) {\n  echo "oi";\n');
    assert.deepEqual([open.line, /linha 2 abriu um \{/.test(open.text)], [2, true]);
    const paren = explain(phpProblem('Parse error: syntax error, unexpected token "{" in paren.php on line 3'), '<?php\n$x = 1;\nif ($x == 1 {\n  echo "a";\n}');
    assert.deepEqual([paren.line, /abriu um \( e não fechou/.test(paren.text)], [3, true]);
    assert.equal(phpProblem('No syntax errors detected in ola.php'), undefined);
  });

  it('Ruby: aponta a linha marcada, e não a do fim do arquivo', () => {
    const end = rubyProblem('C:\\Ruby\\bin\\ruby.exe: fim.rb:3: syntax errors found (SyntaxError)\n  1 | nome = "Ana"\n> 2 | if nome == "Ana"\n    | ^~ expected an `end` to close the conditional clause\n> 3 |   puts nome\n    |            ^ unexpected end-of-input\n', '/p/fim.rb');
    assert.deepEqual([end?.file, end?.line, end?.message], ['/p/fim.rb', 2, 'expected an `end` to close the conditional clause']);
    assert.match(explain(end, 'nome = "Ana"\nif nome == "Ana"\n  puts nome').text, /linha 2.*end/);
    const paren = rubyProblem('ruby: paren.rb:2: syntax errors found (SyntaxError)\n  1 | x = (1 + 2\n> 2 | puts x\n    |       ^ unexpected end-of-input, assuming it is closing the parent top level context\n> 3 | \n    | ^ expected a matching `)`\n', '/p/paren.rb');
    const seen = explain(paren, 'x = (1 + 2\nputs x\n');
    assert.deepEqual([seen.line, /abriu um \(/.test(seen.text)], [1, true]);
    // Até o Ruby 3.3, a mensagem é de uma linha só.
    const old = rubyProblem("ola.rb:4: syntax error, unexpected end-of-input, expecting `end'\n", '/p/ola.rb');
    assert.deepEqual([old?.line, old?.message], [4, "syntax error, unexpected end-of-input, expecting `end'"]);
    assert.equal(rubyProblem('Syntax OK', '/p/ola.rb'), undefined);
  });

  it('Rust: o primeiro erro, com a linha e a dica do próprio compilador', () => {
    const line = (message: string, at: number, extra: object = {}) => JSON.stringify({ level: 'error', message, spans: [{ file_name: 'src/main.rs', line_start: at, is_primary: true }], children: [], ...extra });
    const problem = rustProblem(['nada de JSON aqui', JSON.stringify({ level: 'warning', message: 'unused', spans: [] }), line('expected `;`, found `println`', 2)].join('\n'), '/p');
    assert.deepEqual([problem?.file, problem?.line], [path.resolve('/p', 'src/main.rs'), 2]);
    assert.match(explain(problem, 'fn main() {\n    let x = 5').text, /Falta o ; no fim da linha/);
    // O Cargo embrulha a mesma mensagem.
    const cargo = JSON.stringify({ reason: 'compiler-message', message: JSON.parse(line('cannot assign twice to immutable variable `x`', 3, { code: { code: 'E0384' } })) });
    assert.match(explain(rustProblem(cargo, '/p'), 'fn main() {\n    let x = 5;\n    x = 6;').text, /let mut x/);
    const none = explain(rustProblem(line('`main` function not found in crate `code_scope`', 1, { code: { code: 'E0601' } }), '/p'), 'fn dobro() {}');
    assert.match(none.text, /função main/);
    const other = rustProblem(line('borrow of moved value: `a`', 7, { children: [{ level: 'help', message: 'consider cloning the value' }] }), '/p');
    const seen = explain(other, '');
    assert.match(seen.text, /mensagem/);
    assert.match(seen.raw, /borrow of moved value.*consider cloning/s);
    assert.equal(rustProblem('', '/p'), undefined);
  });

  it('Rust num projeto: o programa que o Cargo gerou para o arquivo aberto', () => {
    const made = (name: string, src: string, executable: string | null) => JSON.stringify({ reason: 'compiler-artifact', target: { name, src_path: src }, executable });
    const out = [made('util', '/p/src/lib.rs', null), made('meu-app', '/p/src/main.rs', '/p/target/debug/meu-app'), made('outro', '/p/src/bin/outro.rs', '/p/target/debug/outro')].join('\n');
    assert.deepEqual(cargoProgram(out, '/p/src/main.rs'), { program: '/p/target/debug/meu-app', crate: 'meu_app' });
    assert.deepEqual(cargoProgram(out, '/p/src/bin/outro.rs')?.crate, 'outro');
    assert.equal(cargoProgram(out, '/p/src/conta.rs'), undefined, 'com dois programas, não dá para saber qual');
    assert.equal(cargoProgram(made('meu-app', '/p/src/main.rs', '/p/target/debug/meu-app'), '/p/src/conta.rs')?.crate, 'meu_app');
  });

  it('Dart e Lua contam o erro quando começam', async () => {
    const dart = await findProblem("ponto.dart:2:11: Error: Expected ';' after this.\n  var x = 1\n          ^\n", '/p/ponto.dart', noNode);
    assert.deepEqual([dart?.file, dart?.line], ['/p/ponto.dart', 2]);
    assert.match(explain(dart, 'void main() {\n  var x = 1').text, /Falta o ;/);
    // A mesma falta, como o editor a sublinha.
    assert.match(explain(dartProblem('/p/ponto.dart', 2, "Expected to find ';'."), 'void main() {\n  var x = 1').text, /Falta o ;/);
    assert.match(explain(dartProblem('/p/a.dart', 3, "Undefined name 'y'."), 'a\nb\n  print(y);').text, /y não existe aqui/);
    assert.match(explain(await findProblem("Invoked Dart programs must have a 'main' function defined:\nhttps://dart.dev/to/main-function\n", '/p/a.dart', noNode), 'int f() => 1;').text, /função main/);

    const long = "C:/ext/runtime/win32-x64/lua54/lua.exe: ...scratchpad/prog a\ufffd\ufffdo/erro.lua:2: 'then' expected near 'the'\n";
    const lua = await findProblem(long, '/p/erro.lua', noNode);
    assert.deepEqual([lua?.file, lua?.line, lua?.message], ['/p/erro.lua', 2, "'then' expected near 'the'"]);
    assert.match(explain(lua, 'x\nif nome == "Ana" the').text, /Falta a palavra then/);
    const end = explain(luaProblem("lua: fim.lua:4: 'end' expected (to close 'if' at line 2) near <eof>", '/p/fim.lua'), 'local x = 1\nif x == 1 then\n  print(x)\n');
    assert.deepEqual([end.line, /linha 2/.test(end.text)], [2, true]);
    assert.match(explain(luaProblem("lua: paren.lua:2: ')' expected (to close '(' at line 1) near 'print'", '/p/paren.lua'), 'local x = (1 + 2\nprint(x)').text, /linha 1 abriu um \(/);
    assert.match(explain(luaProblem("lua: a.lua:1: unfinished string near '\"oi)'", '/p/a.lua'), 'print("oi)').text, /aspas/);
    assert.equal(luaProblem('lua: outro.lua:1: unexpected symbol', '/p/a.lua'), undefined);
  });

  it('cada ferramenta que falta diz o que instalar, nos dois idiomas', () => {
    for (const tool of ['php', 'xdebug', 'ruby', 'rdbg', 'rustc', 'cargo', 'dart'] as const)
      for (const language of ['pt', 'en'] as const) {
        const view = explainMissingTool(tool, '/p/a.x', language);
        assert.ok(view.title && view.sentences.length > 0 && view.fix, `${tool} ${language}`);
      }
    assert.match(explainMissingTool('rdbg', '/p/a.rb', 'pt').fix ?? '', /gem install debug/);
  });

  it('Rust sem o programa que junta as partes: o mais comum em quem acabou de instalar no Windows', () => {
    const text = JSON.stringify({ level: 'error', message: 'linker `link.exe` not found', spans: [], children: [] });
    assert.equal(rustProblem(text, '/p'), undefined, 'não é um erro do código');
    assert.deepEqual(rustFailure(text), { missing: 'linker' });
    assert.match(explainMissingTool('linker', '/p/a.rs', 'pt', 'win32').fix ?? '', /Build Tools/);
    assert.match(explainMissingTool('linker', '/p/a.rs', 'pt', 'darwin').fix ?? '', /xcode-select --install/);
    assert.match(explainMissingTool('linker', '/p/a.rs', 'en', 'linux').fix ?? '', /build-essential/);
  });

  it('quando a ferramenta falha por outro motivo, o painel mostra o que ela disse', () => {
    const text = JSON.stringify({ level: 'error', message: 'linking with `cc` failed: exit status: 1', spans: [], children: [] });
    assert.deepEqual(rustFailure(text), { failed: 'linking with `cc` failed: exit status: 1' });
    assert.deepEqual(rustFailure('error: no matching package named `serda` found\n'), { failed: 'error: no matching package named `serda` found' });
    const view = explainFailed('error: x', '/p/a.rs', 'pt');
    assert.equal(view.raw, 'error: x');
    assert.match(view.sentences.join(' '), /mensagem/);
    assert.equal(explainFailed('', '/p/a.rb', 'en').raw, '');
  });
});
