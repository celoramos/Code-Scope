import * as fs from 'node:fs';
import * as cp from 'node:child_process';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  downloadAndUnzipVSCode,
  resolveCliArgsFromVSCodeExecutablePath,
  runTests,
} from '@vscode/test-electron';

/*
 * Roda a extensão dentro de um VS Code isolado (baixado em .vscode-test/),
 * com o Java Extension Pack instalado só nele, e debuga os samples de verdade.
 * O VS Code do usuário não é tocado.
 */
async function main() {
  const root = path.resolve(__dirname, '../..');
  const extensionsDir = path.join(root, '.vscode-test', 'extensions');
  // CODE_SCOPE_EXECUTABLE roda num fork já baixado (o CI testa o VSCodium, que instala do Open VSX);
  // sem ele, CODE_SCOPE_VSCODE escolhe a versão do VS Code (o CI testa a mínima do engines).
  const fork = process.env.CODE_SCOPE_EXECUTABLE;
  const vscodePath = fork ?? (await download(process.env.CODE_SCOPE_VSCODE ?? 'stable'));
  const [cli, ...cliArgs] = fork ? forkCli(fork) : resolveCliArgsFromVSCodeExecutablePath(vscodePath);

  // C# e C/C++ só entram quando há com o que compilar: um .NET e um gcc portáteis em
  // .vscode-test (ou os do sistema, no CI). Sem eles, esses testes são pulados.
  const tools = path.join(root, '.vscode-test');
  const extraPath = [path.join(tools, 'dotnet'), path.join(tools, 'w64devkit', 'bin'), path.join(tools, 'go', 'bin'), path.join(tools, 'gopath', 'bin')].filter((p) => fs.existsSync(p));
  if (extraPath.length > 0) process.env.PATH = [...extraPath, process.env.PATH].join(path.delimiter);
  if (fs.existsSync(path.join(tools, 'dotnet'))) process.env.DOTNET_ROOT = path.join(tools, 'dotnet');
  if (fs.existsSync(path.join(tools, 'go'))) {
    process.env.GOROOT = path.join(tools, 'go');
    process.env.GOPATH = path.join(tools, 'gopath');
    process.env.GOCACHE = path.join(tools, 'gocache');
  }
  const has = (cmd: string) => cp.spawnSync(cmd, ['--version'], { shell: process.platform === 'win32' }).status === 0;
  // CODE_SCOPE_EXTENSIONS troca a lista (separada por vírgula; vazia instala nada), para rodar só
  // algumas linguagens sem baixar o Java Extension Pack.
  const only = process.env.CODE_SCOPE_EXTENSIONS;
  const extensions = only !== undefined ? only.split(',').filter(Boolean) : ['vscjava.vscode-java-pack', 'ms-python.debugpy'];
  if (only === undefined && has('dotnet')) extensions.push('ms-dotnettools.csharp');
  if (only === undefined && has('gcc') && (has('gdb') || process.platform === 'darwin')) extensions.push('ms-vscode.cpptools');
  // Go: o dlv responde a 'dlv version', não a --version.
  if (only === undefined && cp.spawnSync('dlv', ['version'], { shell: process.platform === 'win32' }).status === 0) extensions.push('golang.go');

  // Sem extensão para instalar, o CLI abriria uma janela do VS Code; com ela aberta,
  // versões antigas (1.90) se recusam a rodar os testes.
  // O Marketplace às vezes responde 503: tenta de novo só as que faltam, em vez de rodar sem o debugger.
  const opts = { encoding: 'utf-8' as const, shell: process.platform === 'win32' };
  // No Windows o CLI é um .cmd e passa pelo shell, que corta no espaço o caminho sem aspas ("Área de Trabalho").
  const quoted = (args: string[]) => (opts.shell ? args.map((a) => (a.includes(' ') ? `"${a}"` : a)) : args);
  const [command, ...commandArgs] = quoted([cli, ...cliArgs, '--extensions-dir', extensionsDir]);
  let missing = extensions;
  for (let attempt = 1; missing.length > 0 && attempt <= 4; attempt++) {
    if (attempt > 1) {
      console.log(`Extensões que faltam (${missing.join(', ')}): tentativa ${attempt} em ${attempt * 15} s.`);
      await new Promise((r) => setTimeout(r, attempt * 15000));
    }
    cp.spawnSync(command, [...commandArgs, ...missing.flatMap((e) => ['--install-extension', e])], { ...opts, stdio: 'inherit' });
    const listed = cp.spawnSync(command, [...commandArgs, '--list-extensions'], opts).stdout ?? '';
    const installed = new Set(listed.split(/\r?\n/).map((l) => l.trim().toLowerCase()));
    missing = missing.filter((e) => !installed.has(e.toLowerCase()));
  }

  // Um perfil usado antes lembra onde estava cada .java solto, e a extensão de Java abriria o da rodada anterior.
  if (process.env.CODE_SCOPE_PROFILE) fs.rmSync(path.join(process.env.CODE_SCOPE_PROFILE, 'User', 'workspaceStorage'), { recursive: true, force: true });

  const open = (folder: string, env: Record<string, string> = {}) => runTests({
    vscodeExecutablePath: vscodePath,
    extensionTestsEnv: env,
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(root, 'out-test', 'suite.js'),
    launchArgs: [
      folder,
      '--extensions-dir',
      extensionsDir,
      // Com outro perfil, duas rodadas não disputam a mesma janela e podem andar ao mesmo tempo.
      ...(process.env.CODE_SCOPE_PROFILE ? ['--user-data-dir', process.env.CODE_SCOPE_PROFILE] : []),
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
    ],
  });

  const wanted = new RegExp(process.env.CODE_SCOPE_GREP ?? '');
  // Estes precisam de uma pasta própria, numa cópia: a extensão de Java escreve arquivos dela ali.
  const alone = { 'Projeto Maven': 'maven', 'Mesmo nome': 'mesmo-nome' };
  if (!Object.keys(alone).includes(process.env.CODE_SCOPE_GREP ?? '')) await open(path.join(root, 'samples', 'java'));
  for (const [name, fixture] of Object.entries(alone)) {
    if (!wanted.test(name)) continue;
    // O caminho de verdade: no CI, o temporário do Windows vem curto (RUNNER~1) e o do macOS é um atalho,
    // e a extensão de Java responde com o caminho longo.
    const copy = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `code-scope-${fixture}-`)));
    fs.cpSync(path.join(root, 'test', 'fixtures', fixture), copy, { recursive: true });
    await open(copy, { CODE_SCOPE_GREP: name });
  }
}

/**
 * Baixa o VS Code, com mais 3 tentativas: no CI, a rede do runner às vezes corta a conexão
 * ("socket hang up" ao resolver a versão), e o job inteiro caía antes de rodar qualquer teste.
 */
async function download(version: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await downloadAndUnzipVSCode(version);
    } catch (err) {
      if (attempt === 4) throw err;
      console.log(`Download do VS Code falhou (${(err as Error).message}): tentativa ${attempt + 1} em ${attempt * 15} s.`);
      await new Promise((r) => setTimeout(r, attempt * 15000));
    }
  }
}

/**
 * O CLI de um fork fica em bin/ ao lado do executável, com o nome do fork (codium, cursor...),
 * e não em bin/code como o test-electron supõe. No macOS o executável está dentro do .app.
 */
function forkCli(executable: string): string[] {
  const dir = process.platform === 'darwin'
    ? path.join(executable, '..', '..', 'Resources', 'app', 'bin')
    : path.join(path.dirname(executable), 'bin');
  const names = fs.readdirSync(dir).filter((f) => (process.platform === 'win32' ? f.endsWith('.cmd') : !f.includes('.')));
  if (names.length === 0) throw new Error(`nenhum CLI em ${dir}`);
  return [path.join(dir, names[0])];
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
