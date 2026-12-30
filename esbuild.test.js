const esbuild = require('esbuild');

// Testes de integração rodam dentro do extension host, então viram CommonJS como a extensão.
esbuild
  .build({
    entryPoints: ['test/integration/suite.ts', 'test/integration/java.itest.ts', 'test/integration/javascript.itest.ts', 'test/integration/python.itest.ts', 'test/integration/discover.itest.ts', 'test/integration/csharp.itest.ts', 'test/integration/c.itest.ts', 'test/integration/novidades.itest.ts', 'test/integration/linguagens.itest.ts', 'test/integration/processos.itest.ts', 'test/integration/biblioteca.itest.ts', 'test/integration/samples.itest.ts', 'test/integration/reais.itest.ts', 'test/integration/primeiroDia.itest.ts', 'test/integration/verRodando.itest.ts', 'test/integration/maven.itest.ts', 'test/integration/mesmoNome.itest.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outdir: 'out-test',
    external: ['vscode', 'mocha'],
    sourcemap: true,
    logLevel: 'info',
  })
  .catch(() => process.exit(1));
