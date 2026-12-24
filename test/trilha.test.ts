import * as assert from 'node:assert/strict';
import * as vm from 'node:vm';
import { checkExercise, parseAnnotations } from '../src/model/annotations';
import { LESSON_LANGUAGES, lessonAt, lessonFile, lessonsOf, trailView } from '../src/model/trail';
import type { Snapshot } from '../src/model/snapshot';
import { solved } from './lessonSolutions';
import { axeJs, openPanel, texts, visible } from './panel';

/* A trilha "Primeiros passos": lições curtas, cada uma com um desafio que o painel confere. */

const snap = (over: Partial<Snapshot>): Snapshot => ({ line: 1, file: '/p/ola.py', arrays: [], pointers: [], ...over });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

/** As dez lições, com o desafio feito nas que têm estes números. */
const marks = (...done: number[]) => Array.from({ length: 10 }, (_, k) => done.includes(k + 1));

describe('trilha: as lições', () => {
  it('Python e Java têm 10 lições; JavaScript pula a de ler do teclado', () => {
    assert.deepEqual(LESSON_LANGUAGES.map((l) => [l, lessonsOf(l).length]), [['python', 10], ['javascript', 9], ['java', 10]]);
    assert.deepEqual(lessonsOf('python').map((l) => l.id), ['variavel', 'conta', 'texto', 'tela', 'teclado', 'if', 'while', 'for', 'funcao', 'lista']);
  });

  for (const language of LESSON_LANGUAGES) {
    for (const ui of ['pt', 'en'] as const) {
      it(`${language} (${ui}): todo arquivo tem título, desafio e o que conferir, sem sobra do modelo`, () => {
        lessonsOf(language).forEach((lesson, k) => {
          const { name, source } = lessonFile(language, k, ui);
          assert.doesNotMatch(source, /[«»|]|@goal|@class/, name);
          assert.match(source.split('\n')[0], ui === 'pt' ? /Lição \d+: / : /Lesson \d+: /);
          const { exercise } = parseAnnotations(source);
          assert.equal(exercise?.goal, lesson.goal[ui], name);
          assert.ok((exercise?.expects.length ?? 0) > 0, `${name} sem @espera`);
          // O valor criado na última linha nunca aparece: o programa acaba antes de parar de novo.
          if (language === 'python') assert.match(source.trimEnd().split('\n').at(-1) ?? '', /^print\(/, name);
          assert.ok(source.split('\n').every((l) => l.length <= 100), `${name}: linha comprida demais`);
        });
      });
    }
  }

  it('em JavaScript, o desafio começa errado e a solução escreve o esperado', () => {
    const run = (source: string) => {
      const out: string[] = [];
      vm.runInNewContext(source, { console: { log: (x: unknown) => out.push(String(x)) } }, { timeout: 1000 });
      return out.at(-1);
    };
    for (const ui of ['pt', 'en'] as const) {
      lessonsOf('javascript').forEach((lesson, k) => {
        const { source, solution, last } = solved('javascript', k, ui);
        assert.notEqual(run(source), last, `${lesson.id}: já vem resolvida`);
        assert.equal(run(solution), last, lesson.id);
      });
    }
  });

  it('o arquivo diz de que lição é, e um arquivo da pessoa não é lição', () => {
    const { folder, name } = lessonFile('python', 2, 'pt');
    assert.deepEqual([folder, name], ['python-pt', '03_texto.py']);
    assert.deepEqual(lessonAt(`c:\\Users\\a\\primeiros-passos\\${folder}\\${name}`), { language: 'python', index: 2, ui: 'pt' });
    assert.deepEqual(lessonAt('/x/java-en/Lesson10.java'), { language: 'java', index: 9, ui: 'en' });
    assert.equal(lessonAt('/x/projeto/03_texto.py'), undefined);
    assert.equal(lessonAt('/x/python-pt/03_outro.py'), undefined);
    assert.equal(lessonFile('java', 0, 'pt').name, 'Licao01.java');
    assert.match(lessonFile('java', 0, 'pt').source, /public class Licao01 \{/);
  });

  it('o painel recebe a lição aberta, o progresso e a próxima', () => {
    const file = '/x/python-pt/01_variavel.py';
    assert.deepEqual(trailView({ language: 'python', done: [] }, file, 'pt'), {
      total: 10,
      done: 0,
      marks: marks(),
      lesson: { n: 1, title: 'variável', text: lessonsOf('python')[0].text.pt, done: false },
      next: { n: 2, title: 'conta' },
    });
    const done = ['python/variavel', 'python/conta', 'java/variavel'];
    assert.deepEqual(trailView({ language: 'python', done }, undefined, 'pt'), { total: 10, done: 2, marks: marks(1, 2), next: { n: 3, title: 'texto' } });
    assert.deepEqual(trailView({ done: [] }, '/p/meu.py', 'en'), { total: 10, done: 0, marks: marks(), next: { n: 1, title: 'variable' } });
    assert.equal(trailView({ language: 'python', done }, '/x/python-pt/10_lista.py', 'pt').next, undefined);
  });
});

describe('desafio que confere a tela do programa', () => {
  const { exercise } = parseAnnotations('# @exercicio Escreva a frase.\n# @espera tela = Eu sei programar\n');

  it('vale uma linha escrita em qualquer passo, inclusive no fim', () => {
    const past = [snap({}), snap({ line: 2, printed: 'Bom dia!\n' })];
    assert.deepEqual(checkExercise(exercise, past)?.checks, [{ name: 'tela', value: 'Eu sei programar', actual: 'Bom dia!', ok: false }]);
    past.push(snap({ line: 3, finished: { printed: 'Eu sei programar\n' } }));
    assert.equal(checkExercise(exercise, past)?.doneAt, 3);
  });

  it('nada na tela ainda não é uma resposta errada', () => {
    assert.deepEqual(checkExercise(exercise, [snap({})])?.checks, [{ name: 'tela', value: 'Eu sei programar', ok: false }]);
  });

  it('uma variável chamada tela continua sendo uma variável', () => {
    const own = parseAnnotations('// @exercise X\n// @expect screen = 3\n').exercise;
    assert.equal(checkExercise(own, [snap({ scalars: [{ name: 'screen', value: '3' }] })])?.doneAt, 1);
  });
});

describe('painel: a trilha', () => {
  const start = { type: 'trail', trail: { total: 10, done: 0, marks: marks(), next: { n: 1, title: 'variável' } } } as const;
  const lesson = { type: 'trail', trail: { total: 10, done: 1, marks: marks(1), lesson: { n: 2, title: 'conta', text: 'O computador calcula primeiro.', done: false }, next: { n: 3, title: 'texto' } } } as const;
  const text = (doc: Document, id: string) => doc.getElementById(id)?.textContent?.replace(/\s+/g, ' ').trim();
  const click = (doc: Document, id: string) => (doc.getElementById(id) as HTMLButtonElement).click();

  it('na tela inicial, convida quem nunca programou; sem a mensagem (a página salva), nada aparece', () => {
    const { doc, post, sent } = openPanel();
    assert.equal(visible(doc, 'trail-start'), false);
    assert.equal(visible(doc, 'lesson'), false);
    post(start);
    assert.equal(visible(doc, 'trail-start'), true);
    assert.equal(text(doc, 'trail-go'), 'Começar os primeiros passos');
    click(doc, 'trail-go');
    assert.deepEqual(plain(sent.at(-1)), { type: 'trail', go: 'next' });
    post({ type: 'trail', trail: { total: 10, done: 3, marks: marks(1, 2, 3), next: { n: 4, title: 'escrever na tela' } } });
    assert.equal(text(doc, 'trail-go'), 'Continuar: escrever na tela');
    assert.match(text(doc, 'trail-progress') ?? '', /3 de 10/);
  });

  it('com uma lição aberta, mostra o que ela ensina e esconde o convite', () => {
    const { doc, post, sent, stop } = openPanel();
    post(lesson);
    assert.equal(visible(doc, 'trail-start'), false);
    assert.equal(visible(doc, 'lesson'), true);
    assert.equal(text(doc, 'lesson-title'), 'Lição 2 de 10: conta');
    assert.equal(text(doc, 'lesson-text'), 'O computador calcula primeiro.');
    // Com o programa andando, o texto sai para o código ficar perto dos botões.
    stop(snap({}));
    assert.equal(visible(doc, 'lesson'), true);
    assert.equal(visible(doc, 'lesson-text'), false);
    assert.equal(visible(doc, 'lesson-actions'), false);
    post({ type: 'reset' });
    assert.equal(visible(doc, 'lesson-actions'), true);
    for (const [id, go] of [['lesson-next', 'next'], ['lesson-list', 'list'], ['lesson-restore', 'restore']]) {
      click(doc, id);
      assert.deepEqual(plain(sent.at(-1)), { type: 'trail', go });
    }
  });

  it('sem arquivo para rodar, o convite é o botão principal', () => {
    const { doc, post } = openPanel();
    post(start);
    const go = doc.getElementById('trail-go') as HTMLElement;
    assert.equal(go.classList.contains('is-main'), true);
    post({ type: 'controls', run: 'meu.py', live: false, playing: false });
    assert.equal(go.classList.contains('is-main'), false);
  });

  it('a próxima lição só aparece com o desafio feito: "Próxima linha" fica sozinha até lá', () => {
    const { doc, post, stop } = openPanel();
    post(lesson);
    stop(snap({}));
    const next = doc.getElementById('lesson-next') as HTMLElement;
    assert.equal(next.hidden, true);
    post({ type: 'trail', trail: { ...lesson.trail, done: 2, lesson: { ...lesson.trail.lesson, done: true } } });
    assert.equal(next.hidden, false);
    assert.equal(visible(doc, 'lesson-actions'), true);
    assert.match(text(doc, 'lesson-next') ?? '', /texto/);
    assert.match(text(doc, 'lesson-title') ?? '', /desafio feito/);
  });

  it('na última lição, não há próxima', () => {
    const { doc, post } = openPanel();
    post({ type: 'trail', trail: { total: 10, done: 10, marks: marks(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), lesson: { n: 10, title: 'lista', text: 'x', done: true } } });
    assert.equal(visible(doc, 'lesson-next'), false);
    assert.equal(visible(doc, 'lesson-end'), true);
  });

  it('passa no axe com o convite e com a lição, nos dois idiomas', async () => {
    for (const ui of ['pt', 'en'] as const) {
      for (const msg of [start, lesson]) {
        const { doc, post } = openPanel(ui);
        post(msg);
        const win = doc.defaultView as unknown as { eval(code: string): void; axe: { run(ctx: unknown, o: unknown): Promise<{ violations: { id: string }[] }> } };
        win.eval(axeJs);
        const { violations } = await win.axe.run(doc, { rules: { 'color-contrast': { enabled: false } } });
        assert.deepEqual(plain(violations.map((v) => v.id)), []);
        if (msg === lesson) assert.ok(texts(doc, '#lesson button:not([hidden])').every((t) => t.trim() !== ''));
      }
    }
  });
});
