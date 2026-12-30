import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import * as esbuild from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import type { HostEvent, HostRequest } from '../src/host/bridge';
import { parseRun, serializeSession } from '../src/model/session';
import type { Language } from '../src/model/messages';
import { jetbrainsPage } from '../src/webview/jetbrainsPage';
import { viewerShell } from '../src/webview/viewerPage';
import { axeJs, texts, visible } from './panel';

/*
 * O painel dentro do plugin JetBrains, com uma IDE de mentira do outro lado da ponte: ela responde o que o
 * Kotlin responderia (o depurador, o javac, os arquivos) e guarda o que foi pedido.
 */

const root = path.join(__dirname, '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { standalone } = require('../esbuild.js') as { standalone: esbuild.BuildOptions };
const js = esbuild.buildSync({ ...standalone, absWorkingDir: root, write: false }).outputFiles[0].text;

type Kind = HostRequest['kind'];
type Request<K extends Kind> = Extract<HostRequest, { kind: K }>;
type Answers = { [K in Kind]?: (req: Request<K>) => unknown };

const FILE = 'C:/aula/Ola.java';
const SOURCE = `import java.util.Scanner;
public class Ola {
    public static void main(String[] args) {
        int idade = 18;
        idade = 19;
        Scanner s = new Scanner(System.in);
        String nome = s.nextLine();
        System.out.println(nome);
    }
}
`;
const settle = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

async function openIde(over: Answers = {}, language: Language = 'pt') {
  const errors: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e.message));
  const dom = new JSDOM(jetbrainsPage({ language, css: '', js: '' }), { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const win = dom.window as unknown as Window & Record<string, unknown> & { eval(code: string): unknown };
  win.CSS = { escape: (s: string) => s };
  Object.assign(win, { TextEncoder, TextDecoder, structuredClone });
  dom.window.Element.prototype.scrollIntoView = () => {};

  const asked: HostRequest[] = [];
  let line = 4;
  let locals: Record<string, string> = {};
  const answers: Answers = {
    source: () => SOURCE,
    'project-sources': () => [SOURCE],
    run: () => ({ started: true }),
    step: () => true,
    dap: ({ command }) => {
      if (command === 'threads') return { threads: [{ id: 1, name: 'main' }] };
      if (command === 'stackTrace') return { stackFrames: [{ id: 1, name: 'Ola.main(String[])', line, column: 1, source: { name: 'Ola.java', path: FILE } }], totalFrames: 1 };
      if (command === 'scopes') return { scopes: [{ name: 'Local', variablesReference: 1, expensive: false }] };
      if (command === 'variables') return { variables: Object.entries(locals).map(([name, value]) => ({ name, value, type: 'int', variablesReference: 0 })) };
      throw new Error('não suportada');
    },
    ...over,
  };
  win.__codeScopeSend = (text: string, ok: (res: string) => void, fail: (code: number, message: string) => void) => {
    const req = JSON.parse(text) as HostRequest;
    asked.push(req);
    void (async () => {
      try {
        ok(JSON.stringify((await (answers[req.kind] as ((r: HostRequest) => unknown) | undefined)?.(req)) ?? null));
      } catch (err) {
        fail(0, (err as Error).message);
      }
    })();
  };
  win.eval(js);
  const doc = dom.window.document;
  const send = (event: HostEvent) => (win.codeScope as { receive(event: HostEvent): void }).receive(event);
  await settle();
  return {
    doc,
    win,
    errors,
    asked,
    send,
    of: <K extends Kind>(kind: K) => asked.filter((r): r is Request<K> => r.kind === kind),
    click: async (id: string) => {
      doc.getElementById(id)?.click();
      await settle();
    },
    text: (id: string) => doc.getElementById(id)?.textContent?.trim() ?? '',
    /** O depurador parou nesta linha, com estas variáveis. */
    stop: async (at: number, vars: Record<string, string> = {}, threadId = 1) => {
      [line, locals] = [at, vars];
      send({ type: 'stopped', threadId, reason: 'step', debugType: 'java' });
      await settle(30);
    },
  };
}
/** Com o Ola.java aberto, rodando e parado na primeira linha. */
async function running(over: Answers = {}) {
  const ide = await openIde(over);
  ide.send({ type: 'program', file: FILE });
  await ide.click('run');
  ide.send({ type: 'session-start' });
  await ide.stop(4);
  return ide;
}

describe('plugin JetBrains: Ver rodando', function () {
  this.timeout(20_000);

  it('oferece rodar o .java aberto, e nada para um arquivo de outra linguagem', async () => {
    const ide = await openIde();
    assert.equal(visible(ide.doc, 'run-first'), false);
    ide.send({ type: 'program', file: FILE });
    assert.equal(visible(ide.doc, 'run-first'), true);
    assert.match(ide.text('run-file'), /Ola\.java/);
    ide.send({ type: 'program', file: 'C:/aula/Ola.kt' });
    assert.equal(visible(ide.doc, 'run-first'), false);
    ide.send({ type: 'program' });
    assert.equal(visible(ide.doc, 'run-first'), false);
    assert.deepEqual(ide.errors, []);
  });

  it('o clique pede o arquivo à IDE e mostra que está abrindo até a primeira linha', async () => {
    const ide = await openIde();
    ide.send({ type: 'program', file: FILE });
    await ide.click('run');
    assert.deepEqual(ide.of('run'), [{ kind: 'run', file: FILE }]);
    assert.equal(ide.text('empty-title'), 'Abrindo o programa...');
    ide.send({ type: 'session-start' });
    await ide.stop(4);
    assert.equal(ide.text('counter'), 'Passo 1 de 1');
    assert.equal(visible(ide.doc, 'controls'), true);
    assert.equal(ide.text('next'), 'Próxima linha');
    assert.deepEqual(ide.errors, []);
  });

  it('Próxima linha pede um passo ao depurador, e dois cliques seguidos continuam sendo um', async () => {
    const ide = await running();
    ide.doc.getElementById('next')?.click();
    ide.doc.getElementById('next')?.click();
    await settle();
    assert.deepEqual(ide.of('step'), [{ kind: 'step', into: false }]);
    ide.send({ type: 'resumed' });
    await ide.stop(5, { idade: '18' });
    assert.match(ide.text('explanation'), /idade foi criada valendo 18/);
    await ide.click('next');
    assert.equal(ide.of('step').length, 2);
  });

  it('a troca de idioma vai para a IDE, que guarda a escolha', async () => {
    const ide = await openIde({}, 'en');
    ide.doc.querySelector<HTMLButtonElement>('#language [lang="pt-BR"]')?.click();
    await settle();
    assert.deepEqual(ide.of('language'), [{ kind: 'language', value: 'pt-br' }]);
  });

  it('se a IDE não andou, o botão não fica preso', async () => {
    const ide = await running({ step: () => false });
    await ide.click('next');
    await ide.click('next');
    assert.equal(ide.of('step').length, 2);
  });

  it('o passo dado no F8 da IDE vale o mesmo que o do botão', async () => {
    const ide = await running();
    ide.send({ type: 'resumed' });
    await ide.click('next');
    assert.equal(ide.of('step').length, 0, 'o programa já está andando');
    await ide.stop(5, { idade: '18' });
    await ide.click('next');
    assert.equal(ide.of('step').length, 1);
  });

  it('no fim, mostra o que faltava da tela e oferece rodar de novo', async () => {
    const ide = await running();
    ide.send({ type: 'resumed' });
    ide.send({ type: 'output', category: 'stdout', text: 'tchau\r\n' });
    ide.send({ type: 'session-end', exitCode: 0 });
    await settle();
    assert.match(ide.text('screen-text'), /tchau/);
    assert.equal(ide.text('next-label'), 'Rodar de novo');
    await ide.click('next');
    assert.equal(ide.of('run').length, 2);
  });

  it('programa encerrado antes da hora não vira "o programa terminou"', async () => {
    const ended = async (exitCode: number) => {
      const ide = await running();
      ide.send({ type: 'resumed' });
      ide.send({ type: 'session-end', exitCode });
      await settle();
      return ide.text('explanation') + ide.text('status');
    };
    assert.match(await ended(0), /até o fim e terminou/);
    assert.doesNotMatch(await ended(143), /até o fim e terminou/);
  });

  it('a tela do programa recebe só o que é dele', async () => {
    const ide = await running();
    ide.send({ type: 'output', category: 'console', text: 'Connected to the target VM' });
    ide.send({ type: 'output', category: 'stdout', text: 'oi\n' });
    ide.send({ type: 'output', category: 'stderr', text: 'aviso\n' });
    await settle();
    assert.equal(ide.text('screen-text'), 'oi');
  });

  it('esperando a pessoa digitar, a resposta vai para o programa e aparece na tela', async () => {
    const ide = await running();
    await ide.stop(7, { idade: '19' });
    ide.send({ type: 'output', category: 'stdout', text: 'Nome? ' });
    ide.send({ type: 'resumed' });
    await settle(400);
    assert.equal(visible(ide.doc, 'ask'), true);
    assert.equal(visible(ide.doc, 'ask-form'), true);
    (ide.doc.getElementById('ask-input') as HTMLInputElement).value = 'Ana';
    ide.doc.getElementById('ask-form')?.dispatchEvent(new (ide.win as unknown as { Event: typeof Event }).Event('submit', { cancelable: true }));
    await settle();
    assert.deepEqual(ide.of('type'), [{ kind: 'type', line: 'Ana' }]);
    await ide.stop(8, { idade: '19' });
    assert.equal(visible(ide.doc, 'ask'), false);
    assert.match(ide.text('screen-text'), /Ana/);
  });
});

describe('plugin JetBrains: o programa que não começa', function () {
  this.timeout(20_000);

  it('erro do javac vira explicação, e o cursor vai para a linha', async () => {
    const ide = await openIde({ run: () => ({ problems: `${FILE}:5: error: ';' expected\n        idade = 19\n                  ^\n1 error\n` }) });
    ide.send({ type: 'program', file: FILE });
    await ide.click('run');
    assert.equal(visible(ide.doc, 'broken'), true);
    assert.match(ide.text('broken-title'), /erro na linha 5/);
    assert.match(ide.text('broken-code'), /idade = 19;$/);
    assert.match(texts(ide.doc, '#broken-text li')[0], /Falta o ;/);
    assert.deepEqual(ide.of('go-to'), [{ kind: 'go-to', file: FILE, line: 5 }]);
    assert.equal(visible(ide.doc, 'run-first') || visible(ide.doc, 'controls'), true, 'dá para rodar de novo');
  });

  it('sem main, sem JDK ou com uma falha da IDE, o painel diz o que fazer', async () => {
    const said = async (run: () => unknown) => {
      const ide = await openIde({ run });
      ide.send({ type: 'program', file: FILE });
      await ide.click('run');
      assert.equal(visible(ide.doc, 'broken'), true);
      assert.notEqual(ide.text('empty-title'), 'Abrindo o programa...');
      return `${ide.text('broken-title')} ${ide.text('broken-text')} ${ide.text('broken-fix')} ${ide.text('broken-raw')}`;
    };
    assert.match(await said(() => ({ failure: 'no-main' })), /não tem um main.*public static void main/);
    assert.match(await said(() => ({ failure: 'no-jdk' })), /JDK.*Project Structure/);
    assert.match(await said(() => ({ problems: 'error: invalid flag: --x' })), /não abriu.*invalid flag/);
    assert.match(
      await said(() => {
        throw new Error('sem permissão');
      }),
      /não abriu.*sem permissão/,
    );
  });

  it('corrigido o erro, o cartão sai quando o programa abre', async () => {
    let fixed = false;
    const ide = await openIde({ run: () => (fixed ? { started: true } : { failure: 'no-main' }) });
    ide.send({ type: 'program', file: FILE });
    await ide.click('run');
    fixed = true;
    await ide.click('run');
    ide.send({ type: 'session-start' });
    await ide.stop(4);
    assert.equal(visible(ide.doc, 'broken'), false);
    assert.equal(ide.text('counter'), 'Passo 1 de 1');
  });
});

describe('plugin JetBrains: primeiros passos', function () {
  this.timeout(20_000);

  it('convida, abre a lição em Java e guarda o progresso', async () => {
    const ide = await openIde();
    ide.send({ type: 'program' });
    assert.equal(visible(ide.doc, 'trail-start'), true);
    await ide.click('trail-go');
    const [lesson] = ide.of('open-lesson');
    assert.deepEqual([lesson.folder, lesson.name], ['java-pt', 'Licao01.java']);
    assert.match(lesson.source, /public class Licao01/);
    assert.deepEqual(JSON.parse(ide.of('progress').at(-1)?.value ?? ''), { language: 'java', done: [] });
    ide.send({ type: 'program', file: 'C:/x/primeiros-passos/java-pt/Licao01.java' });
    assert.equal(visible(ide.doc, 'lesson'), true);
    assert.match(ide.text('lesson-title'), /1 de 10/);
  });

  it('o progresso guardado volta quando a IDE abre', async () => {
    const ide = await openIde({ progress: () => JSON.stringify({ language: 'java', done: ['java/variavel'] }) });
    ide.send({ type: 'program' });
    assert.match(ide.text('trail-progress'), /1 de 10/);
    await ide.click('trail-go');
    assert.equal(ide.of('open-lesson')[0].name, 'Licao02.java');
  });

  it('progresso estragado não derruba o painel', async () => {
    const ide = await openIde({ progress: () => '{"done": 3' });
    ide.send({ type: 'program' });
    assert.equal(visible(ide.doc, 'trail-start'), true);
    assert.deepEqual(ide.errors, []);
  });

  it('a lista e o "voltar como era" perguntam pela IDE', async () => {
    const ide = await openIde({ pick: () => 4, confirm: () => true });
    ide.send({ type: 'program', file: 'C:/x/primeiros-passos/java-pt/Licao01.java' });
    await ide.click('lesson-list');
    assert.equal(ide.of('pick')[0].items.length, 10);
    assert.equal(ide.of('open-lesson')[0].name, 'Licao05.java');
    ide.send({ type: 'program', file: 'C:/x/primeiros-passos/java-pt/Licao05.java' });
    await ide.click('lesson-restore');
    assert.match(ide.of('restore')[0].source, /class Licao05/);
  });

  it('os comandos do menu fazem o mesmo que os botões', async () => {
    const ide = await openIde({ pick: () => undefined });
    ide.send({ type: 'program', file: FILE });
    ide.send({ type: 'command', command: 'run' });
    ide.send({ type: 'command', command: 'trail' });
    await settle();
    assert.equal(ide.of('run').length, 1);
    assert.equal(ide.of('pick').length, 1);
  });
});

describe('plugin JetBrains: mais de uma thread', function () {
  this.timeout(20_000);

  it('o passo de cada thread se compara com os dela', async () => {
    const ide = await running();
    await ide.stop(5, { idade: '18' });
    await ide.stop(7, { n: '2' }, 31);
    assert.match(ide.text('explanation'), /^Este passo é de outra parte do programa.*O programa parou antes da linha 7/);
    await ide.stop(6, { idade: '19' });
    assert.match(ide.text('explanation'), /^Este passo é de outra parte do programa.*idade avançou de 18 para 19\.$/);
    assert.deepEqual(ide.errors, []);
  });
});

describe('plugin JetBrains: a tecla do passo', function () {
  this.timeout(20_000);

  it('Shift+F8 sai da função no meio dela, e isso não é um erro', async () => {
    const source = `public class Ola {
    static void mostrar(int n) {
        int dobro = n * 2;
        System.out.println(dobro);
        System.out.println("fim");
    }

    public static void main(String[] args) {
        try {
            mostrar(3);
        } catch (IllegalArgumentException e) {
            System.out.println("erro");
        }
        System.out.println("depois");
    }
}
`;
    /** O que o painel diz depois de entrar em mostrar e parar na chave do fim do try, onde a volta normal de um void para. */
    const said = async (stepped: boolean) => {
      let on: [name: string, line: number][] = [['Ola.main(String[])', 10]];
      const ide = await running({
        source: () => source,
        dap: ({ command }) => {
          if (command === 'threads') return { threads: [{ id: 1, name: 'main' }] };
          if (command === 'stackTrace') return { stackFrames: on.map(([name, line], k) => ({ id: k + 1, name, line, column: 1, source: { name: 'Ola.java', path: FILE } })), totalFrames: on.length };
          if (command === 'scopes') return { scopes: [{ name: 'Local', variablesReference: 1, expensive: false }] };
          return { variables: [] };
        },
      });
      const stop = async (frames: typeof on, step: boolean) => {
        on = frames;
        ide.send({ type: 'stopped', threadId: 1, reason: 'step', debugType: 'java', stepped: step });
        await settle(30);
      };
      await stop([['Ola.mostrar(int)', 3], ['Ola.main(String[])', 10]], true);
      await stop([['Ola.mostrar(int)', 4], ['Ola.main(String[])', 10]], true);
      await stop([['Ola.main(String[])', 13]], stepped);
      assert.deepEqual(ide.errors, []);
      return ide.text('explanation');
    };
    assert.equal(await said(false), 'mostrar terminou. A chamada de main continua de onde parou.');
    // Com o F8, a parada seguinte seria a linha 5: só um erro leva direto da 4 para fora.
    assert.match(await said(true), /^A linha 4 deu erro e interrompeu a função mostrar antes do fim\./);
  });
});

describe('plugin JetBrains: salvar página e textos', function () {
  this.timeout(20_000);

  it('Salvar página entrega um HTML com a execução e o código dentro', async () => {
    const ide = await running({ viewer: () => viewerShell({ language: 'pt', css: '', js: 'void 0' }) });
    await ide.stop(5, { idade: '18' });
    assert.equal(visible(ide.doc, 'save-page'), true);
    await ide.click('save-page');
    await settle(20);
    const [saved] = ide.of('save-file');
    assert.deepEqual([saved.name, saved.ext], ['Ola.html', 'html']);
    const html = Buffer.from(saved.data, 'base64').toString('utf8');
    const session = new JSDOM(html).window.document.getElementById('session')?.textContent ?? '';
    assert.equal(parseRun(session)?.snapshots.length, 2);
    assert.equal(parseRun(session)?.sources['Ola.java'], SOURCE);
    assert.match(html, /<title>Ola\.java, passo a passo<\/title>/);
  });

  it('um passo estragado na sessão aberta avisa quando chega nele, e os de antes continuam abrindo', async () => {
    const steps = [4, 5, 6].map((line) => ({ line, file: FILE, arrays: [], pointers: [], ...(line === 5 ? { calls: 7 as never } : {}) }));
    const ide = await openIde({ 'open-file': () => serializeSession(steps) });
    await ide.click('open-session');
    assert.equal(ide.text('counter'), 'Passo 1 de 3');
    await ide.click('forward');
    assert.equal(ide.text('counter'), 'Passo 2 de 3');
    assert.match(ide.text('status'), /^Não consegui ler as variáveis deste passo/);
    await ide.click('back');
    assert.equal(ide.text('counter'), 'Passo 1 de 3');
    assert.equal(ide.text('status'), '');
    assert.deepEqual(ide.errors, []);
  });

  it('as teclas citadas são as da IDE', async () => {
    for (const language of ['pt', 'en'] as const) {
      const { doc } = await openIde({}, language);
      const keys = texts(doc, '.empty-steps kbd');
      assert.deepEqual(keys, ['Shift', 'F9', 'F8']);
    }
  });

  it('sem violações do axe rodando e parado no erro', async () => {
    const ide = await running();
    await ide.stop(5, { idade: '18' });
    ide.win.eval(axeJs);
    const axe = (ide.win as unknown as { axe: { run(d: Document, o: unknown): Promise<{ violations: { id: string }[] }> } }).axe;
    const { violations } = await axe.run(ide.doc, { rules: { 'color-contrast': { enabled: false } } });
    assert.equal(violations.map((v) => v.id).join(), '');
  });
});
