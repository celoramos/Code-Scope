import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ErrorKind } from '../../src/model/errors';
import { explainError } from '../../src/model/errors';
import type { BrokenView } from '../../src/model/syntaxErrors';
import { openProgram, waitFor, walk } from './buttons';
import { api } from './helpers';
import { recordTraffic } from './traffic';

/*
 * O "Ver rodando" em PHP, Ruby, Rust, Dart e Lua, nos debuggers reais: um arquivo solto, sem breakpoint nem
 * launch.json, numa pasta com espaço e acento. CODE_SCOPE_LANGUAGES diz quais linguagens não podem faltar.
 */

interface Language {
  name: string;
  file: string;
  extension: string;
  tool?: string;
  /** O compilador que o rustup usa. */
  toolchain?: string;
  /** A função dobro, a chamada dela e duas linhas na tela; a primeira parada é na linha first. */
  hello: string;
  first: number;
  /** Pergunta o nome e a idade. */
  asks: string;
  /** Falta alguma coisa na linha wrong. */
  broken: string;
  wrong: number;
  says: RegExp;
  /** Trata um erro e depois quebra com outro, dentro de uma função. */
  fails: string;
  failure: { line: number; type: string; kind: ErrorKind };
}

/** O VS Code de teste está em inglês. */
const SEMICOLON = /The ; at the end of the line is missing/;

const LANGUAGES: Language[] = [
  {
    name: 'PHP',
    file: 'ola.php',
    extension: 'xdebug.php-debug',
    tool: 'php',
    hello: '<?php\nfunction dobro($n) {\n    return $n * 2;\n}\n\n$nome = "Ana";\n$x = dobro(4);\necho "Olá, $nome\\n";\necho $x, "\\n";\n',
    first: 6,
    asks: '<?php\necho "Qual é o seu nome? ";\n$nome = trim(fgets(STDIN));\necho "Idade? ";\n$idade = intval(fgets(STDIN));\necho "Olá, $nome\\n";\necho $idade + 1, "\\n";\n',
    broken: '<?php\n$nome = "Ana"\necho $nome;\n',
    wrong: 2,
    says: SEMICOLON,
    fails: '<?php\nfunction media($soma, $n) {\n    return intdiv($soma, $n);\n}\ntry {\n    throw new Exception("tratado");\n} catch (Exception $e) {\n    $soma = 10;\n}\necho media($soma, 0);\n',
    failure: { line: 3, type: 'DivisionByZeroError', kind: 'zero' },
  },
  {
    name: 'Ruby',
    file: 'ola.rb',
    extension: 'koichisasada.vscode-rdbg',
    tool: 'rdbg',
    hello: 'def dobro(n)\n  n * 2\nend\n\nnome = "Ana"\nx = dobro(4)\nputs "Olá, #{nome}"\nputs x\n',
    first: 1,
    asks: 'print "Qual é o seu nome? "\nnome = gets.chomp\nprint "Idade? "\nidade = gets.to_i\nputs "Olá, #{nome}"\nputs idade + 1\n',
    broken: 'x = 1\nif x == 1\n  puts x\n',
    wrong: 2,
    says: /end/,
    fails: 'def grita(nome)\n  nome.upcase\nend\n\nbegin\n  Integer("abc")\nrescue ArgumentError\n  puts "tratado"\nend\nputs grita(nil)\n',
    failure: { line: 2, type: 'NoMethodError', kind: 'null' },
  },
  {
    name: 'Rust',
    file: 'ola.rs',
    extension: 'vadimcn.vscode-lldb',
    tool: 'rustc',
    hello: 'fn dobro(n: i32) -> i32 {\n    n * 2\n}\n\nfn main() {\n    let nome = "Ana";\n    let x = dobro(4);\n    println!("Olá, {}", nome);\n    println!("{}", x);\n}\n',
    first: 6,
    asks: 'use std::io::{self, Write};\n\nfn main() {\n    print!("Qual é o seu nome? ");\n    io::stdout().flush().unwrap();\n    let mut nome = String::new();\n    io::stdin().read_line(&mut nome).unwrap();\n    print!("Idade? ");\n    io::stdout().flush().unwrap();\n    let mut texto = String::new();\n    io::stdin().read_line(&mut texto).unwrap(); std::thread::sleep(std::time::Duration::from_millis(1800));\n    let idade: i32 = texto.trim().parse().unwrap();\n    println!("Olá, {}", nome.trim());\n    println!("{}", idade + 1);\n}\n',
    broken: 'fn main() {\n    let x = 5\n    println!("{}", x);\n}\n',
    wrong: 2,
    says: SEMICOLON,
    fails: 'fn nota(notas: &[i32], k: usize) -> i32 {\n    notas[k]\n}\n\nfn main() {\n    let notas = vec![7, 8];\n    eprintln!("olhando");\n    println!("{}", nota(&notas, 2));\n}\n',
    failure: { line: 2, type: 'panic', kind: 'index' },
  },
  {
    name: 'Dart',
    file: 'ola.dart',
    extension: 'dart-code.dart-code',
    tool: 'dart',
    hello: 'int dobro(int n) {\n  return n * 2;\n}\n\nvoid main() {\n  var nome = "Ana";\n  var x = dobro(4);\n  print("Olá, $nome");\n  print(x);\n}\n',
    first: 6,
    asks: 'import \'dart:io\';\n\nvoid main() {\n  stdout.write("Qual é o seu nome? ");\n  var nome = stdin.readLineSync();\n  stdout.write("Idade? ");\n  var idade = int.parse(stdin.readLineSync()!);\n  print("Olá, $nome");\n  print(idade + 1);\n}\n',
    broken: 'void main() {\n  var x = 1\n  print(x);\n}\n',
    wrong: 2,
    says: SEMICOLON,
    fails: 'int nota(List<int> notas, int k) {\n  return notas[k];\n}\n\nvoid main() {\n  var notas = [7, 8];\n  try {\n    int.parse("abc");\n  } catch (e) {\n    print("tratado");\n  }\n  print(nota(notas, 2));\n}\n',
    failure: { line: 2, type: 'RangeError', kind: 'index' },
  },
  {
    name: 'Lua',
    file: 'ola.lua',
    extension: 'actboy168.lua-debug',
    hello: 'local function dobro(n)\n  return n * 2\nend\n\nlocal nome = "Ana"\nlocal x = dobro(4)\nprint("Olá, " .. nome)\nprint(x)\n',
    first: 3,
    asks: 'io.write("Qual é o seu nome? ")\nlocal nome = io.read()\nio.write("Idade? ")\nlocal idade = tonumber(io.read())\nprint("Olá, " .. nome)\nprint(idade + 1)\n',
    broken: 'local x = 1\nif x == 1 the\n  print(x)\nend\n',
    wrong: 2,
    says: /then/,
    fails: 'local function idade(pessoa)\n  return pessoa.idade\nend\n\nlocal ok = pcall(error, "tratado")\nprint(idade(nil))\n',
    failure: { line: 2, type: "attempt to index a nil value (local 'pessoa')", kind: 'null' },
  },
];

// O instalador do Rust põe este no Windows. Ele precisa das ferramentas de C da Microsoft: roda só onde é pedido, no CI.
LANGUAGES.push({ ...(LANGUAGES.find((l) => l.name === 'Rust') as Language), name: 'Rust (MSVC)', file: 'msvc.rs', toolchain: 'stable-x86_64-pc-windows-msvc' });

const required = new Set((process.env.CODE_SCOPE_LANGUAGES ?? '').split(',').filter(Boolean));
const onPath = (name: string) => (process.env.PATH ?? '').split(path.delimiter).some((d) => ['.exe', '.bat', '.cmd', ''].some((ext) => fs.existsSync(path.join(d, name + ext))));
/** As pastas que uma execução deixa enquanto está aberta. */
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((name) => /^code-scope-[A-Za-z0-9]{6}$/.test(name));
const ended = () => waitFor('o fim da sessão', () => !vscode.debug.activeDebugSession || undefined, 30_000);

/** Clica em "Ver rodando" num programa que não vai abrir, e devolve o cartão que o painel mostra. */
async function refused(file: string, source: string): Promise<BrokenView> {
  const cs = await api();
  let shown: BrokenView | undefined;
  const listener = cs.onPost((m) => {
    if (m.type === 'broken') shown = m.problem;
  });
  fs.writeFileSync(file, source);
  await vscode.window.showTextDocument(vscode.Uri.file(file));
  cs.click({ type: 'run' });
  const problem = await waitFor('o cartão do erro', () => shown, 60_000);
  listener.dispose();
  return problem;
}

/** Roda fn com outro PATH. */
async function withPath<T>(value: string, fn: () => Promise<T>): Promise<T> {
  const old = process.env.PATH;
  process.env.PATH = value;
  try {
    return await fn();
  } finally {
    process.env.PATH = old;
  }
}

/** Uma pasta com um atalho que só chama a ferramenta de verdade, como os que o Herd, o Scoop e o rbenv instalam. */
function shim(tool: string, folder: string, args = ''): string {
  const names = process.platform === 'win32' ? ['.exe', '.bat', '.cmd'].map((ending) => tool + ending) : [tool];
  const real = (process.env.PATH ?? '').split(path.delimiter).flatMap((d) => names.map((name) => path.join(d, name))).find((file) => fs.existsSync(file));
  fs.mkdirSync(folder);
  if (process.platform === 'win32') fs.writeFileSync(path.join(folder, `${tool}.bat`), `@echo off\r\n"${real}" ${args} %*\r\n`);
  else fs.writeFileSync(path.join(folder, tool), `#!/bin/sh\nexec "${real}" ${args} "$@"\n`, { mode: 0o755 });
  return folder;
}

const CARGO = {
  'Cargo.toml': '[package]\nname = "minha-loja"\nversion = "0.1.0"\nedition = "2021"\n',
  'src/main.rs': 'mod conta;\n\nfn main() {\n    let x = conta::dobro(4);\n    println!("{}", x);\n}\n',
  'src/conta.rs': 'pub fn dobro(n: i32) -> i32 {\n    n * 2\n}\n',
};

/** Cada linha chama algo da biblioteca do Rust; só o falar é da pessoa. */
const LIBRARY = `trait Fala {
    fn falar(&self) -> i32;
}

struct Conta {
    saldo: i32,
}

impl Fala for Conta {
    fn falar(&self) -> i32 {
        self.saldo
    }
}

fn main() {
    let mut numeros = vec![5, 1, 4];
    numeros.swap(0, 1);
    let conta = Conta { saldo: numeros[0] };
    let x = conta.falar();
    let texto = x.to_string();
    println!("{} {}", texto, numeros.len());
}
`;

describe('Outras linguagens: o botão Ver rodando', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-scope lição '));
  const old = new Set(leftovers());

  afterEach(async () => {
    await vscode.debug.stopDebugging();
    await ended();
  });

  for (const l of LANGUAGES)
    describe(l.name, () => {
      const toolchain = process.env.RUSTUP_TOOLCHAIN;
      before(function () {
        if (l.toolchain && !required.has(l.name)) this.skip();
        if (l.toolchain) process.env.RUSTUP_TOOLCHAIN = l.toolchain;
        const missing = vscode.extensions.getExtension(l.extension) === undefined || (l.tool !== undefined && !onPath(l.tool));
        if (missing && required.has(l.name)) assert.fail(`falta a extensão ${l.extension} ou a ferramenta ${l.tool}`);
        if (missing) this.skip();
      });

      let record: vscode.Disposable | undefined;
      let count = 0;
      beforeEach(() => void (record = recordTraffic(`botao-${l.file}-${++count}`)));
      afterEach(() => record?.dispose());

      after(() => {
        if (toolchain === undefined) delete process.env.RUSTUP_TOOLCHAIN;
        else process.env.RUSTUP_TOOLCHAIN = toolchain;
      });

      it('para na primeira linha, anda até o fim e mostra o que o programa escreveu', async () => {
        const run = await openProgram(path.join(dir, l.file), l.hello);
        assert.equal(run.cs.snapshots()[0].line, l.first);
        const { said, screen } = await walk(run, []);
        assert.equal(screen.replace(/\r\n/g, '\n'), 'Olá, Ana\n8\n');
        assert.match(said[0], new RegExp(`parou antes da linha ${l.first}`));
        // O texto entra no passo da linha que o escreveu, e não no de antes nem no de depois.
        const wrote = run.cs.snapshots().findIndex((s) => s.code?.includes('Olá'));
        assert.match(said[wrote + 1], /escreveu na tela: Olá, Ana/, said.join('\n'));
        assert.match(said.at(-1) ?? '', /até o fim e terminou/);
        assert.equal(vscode.debug.breakpoints.length, 0, 'sobrou um breakpoint que a pessoa não colocou');
        assert.equal(run.controls()?.run, l.file);
        assert.equal(run.controls()?.live, false);
      });

      it('espera a pessoa digitar, e a resposta vai pelo painel', async () => {
        const run = await openProgram(path.join(dir, `pergunta-${l.file}`), l.asks);
        const { questions, screen } = await walk(run, ['Ana', '18']);
        assert.deepEqual(questions, ['Qual é o seu nome?', 'Idade?']);
        assert.equal(screen.replace(/\r\n/g, '\n'), 'Qual é o seu nome? Ana\nIdade? 18\nOlá, Ana\n19\n');
      });

      it('entra na função, e o clique no meio do caminho começa de novo', async () => {
        const file = path.join(dir, l.file);
        const run = await openProgram(file, l.hello);
        const body = l.hello.split('\n').findIndex((text) => text.includes('n * 2')) + 1;
        for (let k = 0; k < 12 && run.cs.snapshots().at(-1)?.line !== body; k++) {
          const n = run.cs.snapshots().length;
          run.cs.click({ type: 'step-into' });
          await waitFor(`o passo ${k + 2}`, () => run.cs.snapshots().length > n || undefined, 30_000);
        }
        assert.equal(run.cs.snapshots().at(-1)?.line, body);
        const n = run.cs.snapshots().length;
        run.cs.click({ type: 'step-into' });
        await waitFor('o passo depois do return', () => run.cs.snapshots().length > n || undefined, 30_000);
        // O Xdebug punha ali uma variável que ninguém escreveu.
        assert.doesNotMatch(JSON.stringify(run.cs.snapshots().at(-1)), /RETURN_VALUE/);
        run.listener.dispose();
        const again = await openProgram(file, l.hello);
        assert.equal(again.cs.snapshots()[0].line, l.first);
        assert.equal((await walk(again, [])).screen.replace(/\r\n/g, '\n'), 'Olá, Ana\n8\n');
      });

      it('o erro no meio do programa para na linha dele, e o clique seguinte termina', async () => {
        const run = await openProgram(path.join(dir, `quebra-${l.file}`), l.fails);
        const steps = run.cs.snapshots;
        for (let k = 0; k < 20 && !steps().at(-1)?.exception && vscode.debug.activeDebugSession; k++) {
          const n = steps().length;
          run.cs.click({ type: 'next' });
          await waitFor(`o passo ${k + 2}`, () => steps().length > n || !vscode.debug.activeDebugSession || undefined, 30_000);
        }
        const trace = JSON.stringify(steps().map((s) => [s.line, s.exception]));
        const error = steps().at(-1) && explainError(steps().at(-1) as ReturnType<typeof steps>[number], 'pt');
        assert.deepEqual([steps().at(-1)?.line, error?.type, error?.kind], [l.failure.line, l.failure.type, l.failure.kind], trace);
        run.cs.click({ type: 'next' });
        await ended();
        await new Promise((r) => setTimeout(r, 300));
        run.listener.dispose();
        assert.equal(steps().at(-1)?.finished, undefined, 'o painel disse que o programa terminou bem');
      });

      it('com um erro de digitação, diz a linha e o que falta', async () => {
        const problem = await refused(path.join(dir, `erro-${l.file}`), l.broken);
        assert.equal(problem.line, l.wrong, problem.raw);
        assert.match(problem.sentences.join(' '), l.says);
        await waitFor('o cursor na linha', () => vscode.window.activeTextEditor?.selection.active.line === l.wrong - 1 || undefined);
      });

      // O Lua vem na extensão dele, e a do Dart já guardou onde o Dart está.
      if (l.tool && l.name !== 'Dart' && !l.toolchain)
        it('sem a linguagem instalada, diz o que instalar', async () => {
          const empty = fs.mkdtempSync(path.join(dir, 'vazia '));
          const problem = await withPath(empty, () => refused(path.join(dir, `falta-${l.file}`), l.hello));
          assert.equal(problem.title, `${l.name} is not installed.`);
        });

      if (l.name === 'PHP')
        it('acha o PHP por trás de um atalho, e avisa quando falta o Xdebug', async () => {
          const file = path.join(dir, 'atalho.php');
          await withPath(shim('php', path.join(dir, 'com xdebug')), async () => {
            const run = await openProgram(file, l.hello);
            assert.equal((await walk(run, [])).screen.replace(/\r\n/g, '\n'), 'Olá, Ana\n8\n');
          });
          const problem = await withPath(shim('php', path.join(dir, 'sem xdebug'), '-n'), () => refused(file, l.hello));
          assert.equal(problem.title, 'Xdebug is missing.');
        });

      if (l.name === 'Ruby')
        it('acha a gem debug fora do PATH, onde o gem install a deixa no Linux e no macOS', async () => {
          await withPath(shim('ruby', path.join(dir, 'so o ruby')), async () => {
            const run = await openProgram(path.join(dir, 'atalho.rb'), l.hello);
            assert.equal((await walk(run, [])).screen.replace(/\r\n/g, '\n'), 'Olá, Ana\n8\n');
          });
        });

      if (l.tool === 'rustc')
        it('Entrar na função só entra na que a pessoa escreveu, e não na biblioteca', async () => {
          const run = await openProgram(path.join(dir, `biblioteca-${l.file}`), LIBRARY);
          const { screen } = await walk(run, [], 'step-into');
          const snaps = run.cs.snapshots();
          assert.deepEqual(snaps.map((s) => s.exception).filter(Boolean), [], 'mostrou um erro que o programa não tem');
          const lines = snaps.map((s) => s.line).filter((n, k, all) => n !== all[k - 1]);
          assert.deepEqual([16, 17, 18, 19, 11, 20, 21].filter((n) => !lines.includes(n)), [], `linhas: ${lines.join(' ')}`);
          assert.equal(screen.replace(/\r\n/g, '\n'), '1 3\n');
        });

      if (l.name === 'Rust')
        it('num projeto do Cargo, compila o projeto, entra em outro arquivo e aponta o erro dele', async function () {
          if (!onPath('cargo')) this.skip();
          const root = path.join(dir, 'minha loja');
          fs.mkdirSync(path.join(root, 'src'), { recursive: true });
          for (const [name, text] of Object.entries(CARGO)) fs.writeFileSync(path.join(root, name), text);
          const main = path.join(root, 'src', 'main.rs');
          const run = await openProgram(main, CARGO['src/main.rs']);
          assert.equal(run.cs.snapshots()[0].line, 4);
          run.cs.click({ type: 'step-into' });
          await waitFor('a função do outro arquivo', () => /conta\.rs$/.test(run.cs.snapshots().at(-1)?.file ?? '') || undefined, 30_000);
          assert.equal((await walk(run, [])).screen.replace(/\r\n/g, '\n'), '8\n');
          fs.writeFileSync(path.join(root, 'src', 'conta.rs'), 'pub fn dobro(n: i32) -> i32 {\n    let x = n * 2\n    x\n}\n');
          const problem = await refused(main, CARGO['src/main.rs']);
          assert.deepEqual([path.basename(problem.file), problem.line], ['conta.rs', 2], problem.raw);
          assert.match(problem.sentences.join(' '), SEMICOLON);
        });
    });

  // Num grupo só dele: o mocha roda os testes soltos antes dos grupos.
  describe('depois de tudo', () => {
    it('não deixa pastas temporárias para trás', async () => {
      await waitFor('as pastas sumirem', () => leftovers().every((name) => old.has(name)) || undefined, 15_000);
    });
  });
});
