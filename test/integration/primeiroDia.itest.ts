import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { parseRun } from '../../src/model/session';
import type { BrokenView } from '../../src/model/syntaxErrors';
import type { LessonLanguage, TrailView } from '../../src/model/trail';
import { solved } from '../lessonSolutions';
import { openProgram, waitFor, walk } from './buttons';
import { api } from './helpers';

/*
 * O primeiro dia, no VS Code de verdade: um arquivo solto, sem launch.json nem breakpoint, só com os
 * botões do painel. Confere o que o debugger de verdade manda: a saída, o input() e o fim do programa.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-scope-dia1-'));
const open = (name: string, source: string, preserveFocus = false) => openProgram(path.join(dir, name), source, preserveFocus);

const has = (id: string) => vscode.extensions.getExtension(id) !== undefined;

describe('Primeiro dia: só os botões do painel', () => {
  after(() => vscode.debug.stopDebugging());

  it('Python: print, input e o fim do programa', async function () {
    if (!has('ms-python.debugpy')) this.skip();
    const run = await open('ola.py', 'nome = input("Qual é o seu nome? ")\nidade = int(input("Idade? "))\nprint("Olá,", nome)\nprint(idade + 1)\n');
    assert.equal(run.cs.snapshots()[0].line, 1);
    assert.equal(run.controls()?.live, true);
    const { said, questions, screen, fresh } = await walk(run, ['Ana', '18']);
    assert.deepEqual(questions, ['Qual é o seu nome?', 'Idade?']);
    assert.equal(screen, 'Qual é o seu nome? Ana\nIdade? 18\nOlá, Ana\n19\n');
    assert.equal(fresh, '19\n');
    assert.match(said[0], /parou antes da linha 1/);
    assert.match(said[1], /nome foi criada valendo 'Ana'/);
    assert.match(said[3], /escreveu na tela: Olá, Ana/);
    assert.match(said.at(-1) ?? '', /até o fim e terminou/);
    assert.equal(run.controls()?.run, 'ola.py');
    assert.equal(run.controls()?.live, false);
  });

  it('Python: entrar na função que a linha chama', async function () {
    if (!has('ms-python.debugpy')) this.skip();
    const run = await open('dobro.py', 'def dobro(n):\n    return n * 2\n\nx = dobro(4)\nprint(x)\n');
    run.cs.click({ type: 'next' });
    await waitFor('a linha 4', () => run.cs.snapshots().at(-1)?.line === 4 || undefined);
    assert.equal(run.cs.snapshots().at(-1)?.enters, 'dobro');
    run.cs.click({ type: 'step-into' });
    await waitFor('entrar na função', () => run.cs.snapshots().at(-1)?.line === 2 || undefined);
    const { screen } = await walk(run, []);
    assert.equal(screen, '8\n');
  });

  it('JavaScript: console.log e o fim do programa', async () => {
    const run = await open('ola.js', 'const nome = "Ana";\nconst idade = 18;\nconsole.log("Olá,", nome);\nconsole.log(idade + 1);\n');
    const { said, screen } = await walk(run, []);
    assert.equal(screen, 'Olá, Ana\n19\n');
    assert.match(said[0], /parou antes da linha 1/);
    assert.match(said.at(-1) ?? '', /até o fim e terminou/);
    // A página salva leva o código e os passos, sem a pasta do computador.
    const page = await (await api()).page();
    const saved = parseRun(/<script id="session" type="application\/json">(.*?)<\/script>/s.exec(page)?.[1] ?? '');
    assert.match(saved?.sources['ola.js'] ?? '', /console\.log\("Olá,", nome\)/);
    assert.equal(saved?.snapshots.length, said.length);
    assert.ok(!page.includes(path.basename(dir)));
  });

  // Uma extensão abre a aba Saída sozinha, e o VS Code passa a dar ela como o editor ativo: o clique no
  // Explorador mostra o arquivo sem tirar o foco de onde está.
  it('com a aba Saída aberta, roda o arquivo que está na tela', async () => {
    const notes = path.join(dir, 'notas.txt');
    fs.writeFileSync(notes, 'nada para rodar\n');
    await vscode.window.showTextDocument(vscode.Uri.file(notes));
    const output = vscode.window.createOutputChannel('Teste do Code Scope');
    output.appendLine('aberta por uma extensão');
    output.show();
    try {
      await waitFor('a aba Saída virar o editor ativo', () => vscode.window.activeTextEditor?.document.uri.scheme === 'output' || undefined);
      const run = await open('saida.js', 'const x = 1;\nconsole.log(x);\n', true);
      assert.ok(run.cs.snapshots()[0].file.endsWith('saida.js'), run.cs.snapshots()[0].file);
      assert.equal((await walk(run, [])).screen, '1\n');
    } finally {
      output.dispose();
      await vscode.commands.executeCommand('workbench.action.closePanel');
    }
  });

  // Depois da última linha, o debugger pode parar dentro do Node: o painel sai dali sem passar por cima do que falta.
  it('JavaScript: o que vem depois do await e no setTimeout ainda roda, e o programa termina', async () => {
    const run = await open('espera.js', 'async function busca() {\n  await null;\n  console.log("achou");\n}\nbusca();\nsetTimeout(() => {\n  console.log("depois");\n}, 20);\nconsole.log("antes");\n');
    const { screen } = await walk(run, []);
    assert.equal(screen, 'antes\nachou\ndepois\n');
    assert.ok(run.cs.snapshots().every((s) => s.file.endsWith('espera.js')), run.cs.snapshots().map((s) => `${s.file}:${s.line}`).join(' '));
  });

  // O editor mantém o foco na sessão que já estava aberta: o F10 dele anda nela, e o botão do painel andava junto.
  it('com outro programa parado no F5, os botões andam no que o painel mostra', async () => {
    const other = path.join(dir, 'parado.js');
    fs.writeFileSync(other, 'let a = 1;\na = 2;\na = 3;\na = 4;\nconsole.log(a);\n');
    const cs = await api();
    await vscode.debug.startDebugging(undefined, { type: 'node', request: 'launch', name: 'F5', program: other, stopOnEntry: true });
    await waitFor('o outro programa parar', () => cs.snapshots()[0]?.file.endsWith('parado.js') || undefined, 60_000);
    const run = await open('ao_lado.js', 'let x = 1;\nx = 2;\nconsole.log(x);\n');
    try {
      for (let k = 0; k < 10 && !cs.snapshots().at(-1)?.finished; k++) {
        const n = cs.snapshots().length;
        cs.click({ type: 'next' });
        await waitFor(`o passo ${k + 2}`, () => cs.snapshots().length > n || cs.snapshots().at(-1)?.finished || undefined);
      }
      assert.deepEqual([...new Set(cs.snapshots().map((s) => path.basename(s.file)))], ['ao_lado.js']);
      assert.deepEqual(cs.snapshots().slice(0, 3).map((s) => s.line), [1, 2, 3]);
      assert.ok(cs.snapshots().at(-1)?.finished, 'o programa não chegou ao fim');
      assert.ok(vscode.debug.activeDebugSession, 'o outro programa continua como estava');
    } finally {
      run.listener.dispose();
      await vscode.debug.stopDebugging();
      await waitFor('o fim das sessões', () => !vscode.debug.activeDebugSession || undefined, 30_000);
    }
  });

  it('Java: System.out.println sem launch.json', async function () {
    if (!has('vscjava.vscode-java-debug')) this.skip();
    const run = await open('Ola.java', 'public class Ola {\n    public static void main(String[] args) {\n        int idade = 18;\n        String nome = "Ana";\n        System.out.println("Olá, " + nome);\n        System.out.println(idade + 1);\n    }\n}\n');
    const { said, screen } = await walk(run, []);
    assert.equal(screen, 'Olá, Ana\n19\n');
    // O debugger ainda para no encerramento do Java, depois do }: isso não é passo de ninguém.
    assert.deepEqual(run.cs.snapshots().map((s) => s.line), [3, 4, 5, 6, 7]);
    assert.match(said.at(-1) ?? '', /até o fim e terminou/);
  });

  // Abrir e rodar um arquivo logo depois de encerrar outro às vezes deixava a classe sem gerar. Apagar a
  // classe dá no mesmo, sem depender da sorte.
  const CONSOLES: [where: string, name: string, first: string][] = [['no painel', 'Tela', 'int x = 1;'], ['no terminal', 'Teclado', 'java.util.Scanner t = new java.util.Scanner(System.in);']];
  for (const [where, name, first] of CONSOLES) {
    it(`Java com saída ${where}: a classe que o editor não gerou é compilada de novo`, async function () {
      if (!has('vscjava.vscode-java-debug')) this.skip();
      const run = await open(`${name}.java`, `public class ${name} {\n    public static void main(String[] args) {\n        ${first}\n        System.out.println("oi");\n    }\n}\n`);
      run.listener.dispose();
      const paths = vscode.debug.activeDebugSession?.configuration.classPaths as string[];
      const old = run.cs.snapshots()[0];
      await vscode.debug.stopDebugging();
      await waitFor('o fim da sessão', () => !vscode.debug.activeDebugSession || undefined);
      fs.rmSync(path.join(paths[0], `${name}.class`));
      run.cs.click({ type: 'run' });
      await waitFor('a primeira linha', () => (run.cs.snapshots()[0] !== undefined && run.cs.snapshots()[0] !== old) || undefined, 60_000);
      await vscode.debug.stopDebugging();
    });
  }

  it('Java: roda sempre a versão que está no editor', async function () {
    if (!has('vscjava.vscode-java-debug')) this.skip();
    const run = await open('Muda.java', 'public class Muda {\n    public static void main(String[] args) {\n        int x = 0;\n        System.out.println(x);\n    }\n}\n');
    run.listener.dispose();
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor);
    const seen: unknown[] = [];
    for (let x = 1; x <= 8; x++) {
      await editor.edit((e) => e.replace(editor.document.lineAt(2).range, `        int x = ${x};`));
      const old = run.cs.snapshots()[0];
      run.cs.click({ type: 'run' });
      await waitFor('a primeira linha', () => (run.cs.snapshots()[0] !== undefined && run.cs.snapshots()[0] !== old) || undefined, 60_000);
      run.cs.click({ type: 'next' });
      seen.push(await waitFor('o x', () => run.cs.snapshots()[1]?.pointers.find((p) => p.name === 'x')?.value));
    }
    await vscode.debug.stopDebugging();
    assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  /** Clica em "Ver rodando" num arquivo com erro e devolve o que o painel mostrou. */
  async function broken(name: string, source: string, ready?: (file: vscode.Uri) => boolean, start?: (file: vscode.Uri) => void) {
    const file = vscode.Uri.file(path.join(dir, name));
    fs.writeFileSync(file.fsPath, source);
    await vscode.window.showTextDocument(file);
    if (ready) await waitFor('o editor sublinhar o erro', () => ready(file) || undefined, 120_000);
    const cs = await api();
    let problem: BrokenView | undefined;
    const listener = cs.onPost((m) => {
      if (m.type === 'broken') problem = m.problem;
    });
    if (start) start(file);
    else cs.click({ type: 'run' });
    const shown = await waitFor('o cartão do erro', () => problem, 60_000);
    await waitFor('o cursor na linha', () => vscode.window.activeTextEditor?.selection.active.line === shown.line - 1 || undefined);
    listener.dispose();
    assert.equal(cs.snapshots().length, 0);
    return shown;
  }

  it('Python com parêntese aberto: diz a linha e o que falta', async function () {
    if (!has('ms-python.debugpy')) this.skip();
    const p = await broken('aberto.py', 'x = 1\nprint("oi"\ny = 2\n');
    assert.equal(p.line, 2);
    assert.match(p.sentences[0], /abriu um \(|opened a \(/);
    assert.match(p.raw, /was never closed/);
  });

  it('JavaScript com erro de sintaxe: acha a linha, que o debugger não diz', async () => {
    const p = await broken('aberto.js', 'let x = 1;\nlet y = 2;\nconsole.log("a", x;\n');
    assert.equal(p.line, 3);
    assert.match(p.sentences[0], /abriu um \(|opened a \(/);
  });

  it('JavaScript com erro de sintaxe e F5: não fica parado dentro do Node', async () => {
    const p = await broken('f5.js', 'let x = 1;\nlet x = 2;\n', undefined, (file) => void vscode.debug.startDebugging(undefined, { type: 'node', request: 'launch', name: 'F5', program: file.fsPath }));
    assert.equal(p.line, 2);
    assert.match(p.raw, /already been declared/);
    await waitFor('o fim da sessão', () => !vscode.debug.activeDebugSession || undefined);
  });

  describe('o idioma troca pelo painel', () => {
    const setting = () => vscode.workspace.getConfiguration('codeScope').get('language');
    afterEach(() => vscode.workspace.getConfiguration('codeScope').update('language', 'en', vscode.ConfigurationTarget.Global));

    it('com o programa parado: a mesma parada, nas palavras do outro idioma', async () => {
      const run = await open('idioma.js', 'let a = 1;\nlet b = 2;\nconsole.log(a + b);\n');
      let said = '';
      const listener = run.cs.onPost((m) => m.type === 'render' && (said = m.frame.explanation.join(' ')));
      run.cs.click({ type: 'next' });
      await waitFor('o passo 2', () => /a was created/.test(said) || undefined);
      run.cs.click({ type: 'language', language: 'pt' });
      await waitFor('a frase em português', () => /a foi criada/.test(said) || undefined);
      assert.equal(setting(), 'pt-br');
      assert.equal(run.cs.snapshots().length, 2);
      run.cs.click({ type: 'next' });
      await waitFor('o passo 3, já em português', () => /b foi criada/.test(said) || undefined);
      listener.dispose();
      run.listener.dispose();
      await vscode.debug.stopDebugging();
    });

    it('com um erro de digitação na tela: o cartão volta no outro idioma', async () => {
      const p = await broken('idioma-erro.js', 'let x = 1;\nconsole.log("a", x;\n');
      assert.match(p.sentences[0], /opened a \(/);
      const cs = await api();
      let again: BrokenView | undefined;
      const listener = cs.onPost((m) => m.type === 'broken' && (again = m.problem));
      cs.click({ type: 'language', language: 'pt' });
      await waitFor('o cartão em português', () => (again && /abriu um \(/.test(again.sentences[0])) || undefined);
      listener.dispose();
    });
  });

  it('Java com erro de sintaxe: mostra o erro em vez de tentar rodar', async function () {
    if (!has('vscjava.vscode-java-debug')) this.skip();
    const p = await broken('Falta.java', 'public class Falta {\n    public static void main(String[] args) {\n        int x = 1\n        System.out.println(x);\n    }\n}\n', (file) => vscode.languages.getDiagnostics(file).some((d) => d.severity === vscode.DiagnosticSeverity.Error));
    assert.equal(p.line, 3);
    assert.match(p.sentences[0], /Falta o ;|The ; at the end/);
    // Corrigido, roda. Com um .java quebrado na pasta, a extensão de Java pergunta antes de abrir qualquer outro.
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor);
    await editor.edit((e) => e.insert(editor.document.lineAt(2).range.end, ';'));
    await editor.document.save();
    await waitFor('o erro sumir', () => !vscode.languages.getDiagnostics(editor.document.uri).some((d) => d.severity === vscode.DiagnosticSeverity.Error) || undefined, 60_000);
    const cs = await api();
    cs.click({ type: 'run' });
    await waitFor('a primeira linha', () => cs.snapshots()[0]?.line === 3 || undefined, 120_000);
    await vscode.debug.stopDebugging();
  });

  const TRAILS: [language: LessonLanguage, needs?: string][] = [['javascript'], ['python', 'ms-python.debugpy'], ['java', 'vscjava.vscode-java-debug']];
  for (const [language, needs] of TRAILS) {
    it(`trilha em ${language}: abre a primeira lição, confere o desafio e guarda o progresso`, async function () {
      if (needs && !has(needs)) this.skip();
      const cs = await api();
      let trail: TrailView | undefined;
      const listener = cs.onPost((m) => {
        if (m.type === 'trail') trail = m.trail;
      });
      await cs.openLesson(language, 0);
      await waitFor('a lição 1', () => trail?.lesson?.n === 1 || undefined);
      assert.equal(cs.snapshots().length, 0, 'uma lição nova começa com o painel limpo');
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor);
      const ui = new RegExp(`[\\\\/]${language}-(pt|en)[\\\\/]`).exec(editor.document.fileName)?.[1];
      assert.ok(ui === 'pt' || ui === 'en', editor.document.fileName);
      // Resolve o desafio no editor, sem salvar: o "Ver rodando" salva.
      const text = editor.document.getText();
      await editor.edit((e) => e.replace(new vscode.Range(editor.document.positionAt(0), editor.document.positionAt(text.length)), solved(language, 0, ui).solution));
      cs.click({ type: 'run' });
      await waitFor('a primeira linha', () => cs.snapshots().length === 1 || undefined, 120_000);
      for (let k = 0; k < 20 && vscode.debug.activeDebugSession; k++) {
        const n = cs.snapshots().length;
        cs.click({ type: 'next' });
        await waitFor('o próximo passo', () => cs.snapshots().length > n || !vscode.debug.activeDebugSession || undefined, 30_000);
      }
      await waitFor('o desafio feito', () => trail?.lesson?.done || undefined);
      assert.equal(trail?.done, 1);
      cs.click({ type: 'trail', go: 'next' });
      await waitFor('a lição 2', () => trail?.lesson?.n === 2 || undefined);
      listener.dispose();
    });
  }

  it('play devagar anda sozinho até o fim', async function () {
    if (!has('ms-python.debugpy')) this.skip();
    await vscode.workspace.getConfiguration('codeScope').update('animationSpeed', 'fast', vscode.ConfigurationTarget.Global);
    const run = await open('conta.py', 'a = 1\nb = 2\nc = a + b\nprint(c)\n');
    run.cs.click({ type: 'play' });
    await waitFor('o fim do programa', () => run.cs.snapshots().at(-1)?.finished, 60_000);
    assert.equal(run.controls()?.playing, false);
    assert.deepEqual(run.cs.snapshots().map((s) => s.line), [1, 2, 3, 4]);
    run.listener.dispose();
  });
});
