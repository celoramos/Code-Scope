import * as path from 'node:path';
import Mocha from 'mocha';
import * as vscode from 'vscode';

/** Ponto de entrada que o VS Code de teste chama dentro do extension host. */
export async function run(): Promise<void> {
  // No automático, o idioma seria o do computador de quem roda: os testes esperam as frases em inglês.
  await vscode.workspace.getConfiguration('codeScope').update('language', 'en', vscode.ConfigurationTarget.Global);
  // CODE_SCOPE_GREP roda só os testes cujo nome bate, por exemplo "JavaScript" ou "JavaScript|Python".
  const mocha = new Mocha({ ui: 'bdd', color: false, timeout: 300_000, grep: process.env.CODE_SCOPE_GREP ? new RegExp(process.env.CODE_SCOPE_GREP) : undefined });
  mocha.addFile(path.join(__dirname, 'python.itest.js'));
  mocha.addFile(path.join(__dirname, 'javascript.itest.js'));
  mocha.addFile(path.join(__dirname, 'java.itest.js'));
  mocha.addFile(path.join(__dirname, 'csharp.itest.js'));
  mocha.addFile(path.join(__dirname, 'c.itest.js'));
  mocha.addFile(path.join(__dirname, 'novidades.itest.js'));
  mocha.addFile(path.join(__dirname, 'linguagens.itest.js'));
  mocha.addFile(path.join(__dirname, 'processos.itest.js'));
  mocha.addFile(path.join(__dirname, 'biblioteca.itest.js'));
  mocha.addFile(path.join(__dirname, 'samples.itest.js'));
  mocha.addFile(path.join(__dirname, 'primeiroDia.itest.js'));
  mocha.addFile(path.join(__dirname, 'verRodando.itest.js'));
  mocha.addFile(path.join(__dirname, 'maven.itest.js'));
  mocha.addFile(path.join(__dirname, 'mesmoNome.itest.js'));
  mocha.addFile(path.join(__dirname, 'discover.itest.js'));
  // Só tem casos depois de test/reais/preparar.mjs (workflow reais.yml); sem eles, é pulado.
  mocha.addFile(path.join(__dirname, 'reais.itest.js'));
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures > 0 ? reject(new Error(`${failures} teste(s) falharam`)) : resolve()));
  });
}
