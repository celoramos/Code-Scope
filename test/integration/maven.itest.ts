import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BrokenView } from '../../src/model/syntaxErrors';
import { api, waitFor } from './helpers';

/*
 * Um projeto Maven com uma classe quebrada: a extensão de Java pergunta antes de abrir qualquer programa dele.
 * Roda numa janela só para isto, que o runTest.ts abre em test/fixtures/maven.
 */

const root = vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';

describe('Projeto Maven: o erro está em outra classe', () => {
  before(function () {
    if (!fs.existsSync(path.join(root, 'pom.xml')) || !vscode.extensions.getExtension('vscjava.vscode-java-debug')) this.skip();
  });
  after(() => vscode.debug.stopDebugging());

  it('o painel conta o que o editor perguntou, e o Continue roda o programa', async () => {
    const [good, bad] = ['Certo.java', 'Quebrado.java'].map((name) => vscode.Uri.file(path.join(root, 'src', 'main', 'java', name)));
    await vscode.window.showTextDocument(good);
    await waitFor('o editor achar o erro', () => vscode.languages.getDiagnostics(bad).some((d) => d.severity === vscode.DiagnosticSeverity.Error) || undefined, 180_000);
    const cs = await api();
    let problem: BrokenView | undefined;
    let starting = false;
    const listener = cs.onPost((m) => {
      if (m.type === 'broken') problem = m.problem;
      if (m.type === 'controls') starting = m.starting === true;
    });
    cs.click({ type: 'run' });
    const shown = await waitFor('o painel explicar a pergunta', () => problem, 60_000);
    assert.match(shown.title, /Quebrado\.java/);
    assert.equal(shown.line, 3);
    assert.equal(shown.code, 'return "a";');
    assert.match(shown.fix ?? '', /Continue/);
    // A pessoa continua no arquivo dela.
    assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, good.fsPath);
    // Com o pacote Java inteiro, outro aviso pode estar por cima do da pergunta: aceita um por vez. Enquanto compila,
    // o de cima é o do progresso, e o botão dele é Cancel: se o clique caiu nele, começa de novo. A espera muda a
    // cada volta, para não cair sempre no mesmo ponto.
    for (let k = 0; k < 24 && !cs.snapshots()[0]; k++) {
      if (!starting) cs.click({ type: 'run' });
      else await vscode.commands.executeCommand('notification.acceptPrimaryAction');
      await new Promise((r) => setTimeout(r, 1500 + (k % 5) * 300));
    }
    await waitFor('a primeira linha', () => cs.snapshots()[0], 30_000);
    listener.dispose();
    assert.equal(path.basename(cs.snapshots()[0].file), 'Certo.java');
    assert.equal(cs.snapshots()[0].line, 3);
  });
});
