import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BrokenView } from '../../src/model/syntaxErrors';
import { api, waitFor } from './helpers';

/*
 * Um Main.java em cada aula, com a pasta de todas elas aberta: a extensão de Java acha o programa pelo nome da
 * classe e abre um deles, sempre o mesmo. Roda numa janela só para isto, que o runTest.ts abre numa pasta nova.
 */

const root = vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';

describe('Mesmo nome: um Main.java em cada pasta', () => {
  const lessons = ['aula1', 'aula2'].map((folder) => vscode.Uri.file(path.join(root, folder, 'Main.java')));
  before(function () {
    if (!lessons.every((file) => fs.existsSync(file.fsPath)) || !vscode.extensions.getExtension('vscjava.vscode-java-debug')) this.skip();
  });
  after(() => vscode.debug.stopDebugging());

  it('roda o arquivo da pessoa ou diz que abriu o outro, sem mostrar o outro como se fosse o dela', async () => {
    const cs = await api();
    const cards: BrokenView[] = [];
    const listener = cs.onPost((m) => {
      if (m.type === 'broken') cards.push(m.problem);
    });
    let twins = 0;
    for (const file of [...lessons, ...lessons]) {
      cards.length = 0;
      const before = cs.snapshots()[0];
      await vscode.window.showTextDocument(file);
      cs.click({ type: 'run' });
      await waitFor('a primeira linha ou o cartão', () => cards[0] ?? (cs.snapshots()[0] !== before ? cs.snapshots()[0] : undefined), 120_000);
      if (cards.length) {
        twins++;
        assert.match(cards[0].title, /Main\.java/);
        assert.match(cards[0].sentences[0], new RegExp(path.basename(path.dirname(file.fsPath))));
        assert.equal(cs.snapshots().length, 0, 'nenhum passo do outro programa');
        await waitFor('o fim da sessão', () => !vscode.debug.activeDebugSession || undefined, 30_000);
        await waitFor('o arquivo da pessoa no editor', () => vscode.window.activeTextEditor?.document.uri.fsPath === file.fsPath || undefined, 10_000);
      } else {
        assert.equal(vscode.Uri.file(cs.snapshots()[0].file).fsPath, file.fsPath);
        await vscode.debug.stopDebugging();
        await waitFor('o fim da sessão', () => !vscode.debug.activeDebugSession || undefined, 30_000);
      }
    }
    listener.dispose();
    // Quem erra é a extensão de Java, e nem sempre: 0 não é falha, só quer dizer que o cartão não foi exercitado.
    console.log(`mesmo nome: o cartão apareceu em ${twins} de ${lessons.length * 2}`);
  });

  it('o editor parado na pergunta dele: o painel diz que o nome se repete, e não fica só em "Abrindo o programa..."', async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'code-scope-fora-')));
    const file = vscode.Uri.file(path.join(dir, 'Main.java'));
    fs.copyFileSync(lessons[0].fsPath, file.fsPath);
    const cs = await api();
    let card: BrokenView | undefined;
    const listener = cs.onPost((m) => {
      if (m.type === 'broken') card = m.problem;
    });
    const before = cs.snapshots()[0];
    await vscode.window.showTextDocument(file);
    cs.click({ type: 'run' });
    const seen = await waitFor('a primeira linha ou o cartão', () => (card ? 'card' : cs.snapshots()[0] !== undefined && cs.snapshots()[0] !== before ? 'step' : undefined), 60_000);
    console.log(`fora da pasta: ${seen} ${card?.title ?? ''}`);
    if (seen === 'card') assert.match(card?.title ?? '', /Main\.java/);
    else assert.equal(vscode.Uri.file(cs.snapshots()[0].file).fsPath, file.fsPath);
    listener.dispose();
  });
});
