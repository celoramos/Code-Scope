import * as assert from 'node:assert/strict';
import { LessonTrail, type LessonHost } from '../src/core/lessonTrail';
import type { Frame } from '../src/model/frame';
import { lessonFile, type LessonLanguage, type TrailProgress, type TrailView } from '../src/model/trail';

/* "Primeiros passos" sem editor nenhum: abrir a lição, guardar o progresso e voltar o arquivo como era. */

function setup(over: Partial<LessonHost> & { saved?: TrailProgress; picks?: (number | undefined)[]; yes?: boolean } = {}) {
  let progress: TrailProgress = over.saved ?? { done: [] };
  let file: string | undefined;
  const log: string[] = [];
  const asked: { title: string; labels: string[]; notes: (string | undefined)[] }[] = [];
  const picks = [...(over.picks ?? [])];
  let view: TrailView | undefined;
  const trail = new LessonTrail({
    languages: ['python', 'javascript', 'java'],
    language: () => 'pt',
    progress: () => progress,
    save: (p) => {
      progress = p;
      return Promise.resolve();
    },
    programFile: () => file,
    post: (msg) => {
      if (msg.type === 'trail') view = msg.trail;
    },
    pick: (title, items) => {
      asked.push({ title, labels: items.map((i) => i.label), notes: items.map((i) => i.description) });
      return Promise.resolve(picks.shift());
    },
    confirm: (text, yes) => {
      log.push(`confirma: ${text} [${yes}]`);
      return Promise.resolve(over.yes ?? true);
    },
    open: (lesson) => {
      log.push(`abre ${lesson.folder}/${lesson.name}`);
      file = `/guardado/primeiros-passos/${lesson.folder}/${lesson.name}`;
      return Promise.resolve();
    },
    restore: (path, source) => {
      log.push(`volta ${path} ${source.length}`);
      return Promise.resolve();
    },
    clear: () => {
      log.push('limpa');
      return Promise.resolve();
    },
    reveal: () => {
      log.push('mostra');
      return Promise.resolve();
    },
    ...over,
  });
  return { trail, log, asked, progress: () => progress, view: () => view, setFile: (f?: string) => (file = f) };
}

const place = (language: LessonLanguage, index: number) => {
  const { folder, name } = lessonFile(language, index, 'pt');
  return `/x/${folder}/${name}`;
};
const done = (file: string) => ({ snapshot: { file, line: 1, arrays: [], pointers: [] }, exercise: { doneAt: 3 } }) as unknown as Frame;

describe('primeiros passos, em qualquer editor', () => {
  it('na primeira vez pergunta a linguagem, guarda e abre a primeira lição com o painel limpo', async () => {
    const t = setup({ picks: [2] });
    await t.trail.go('next');
    assert.deepEqual(t.asked[0].labels, ['Python', 'JavaScript', 'Java']);
    assert.deepEqual(t.log, ['limpa', 'abre java-pt/Licao01.java', 'mostra']);
    assert.equal(t.progress().language, 'java');
    assert.equal(t.view()?.lesson?.n, 1);
  });

  it('com uma linguagem só, como no plugin JetBrains, não pergunta nem oferece mudar', async () => {
    const t = setup({ languages: ['java'], picks: [1] });
    t.trail.send();
    assert.equal(t.view()?.total, 10);
    await t.trail.go('list');
    assert.equal(t.asked.length, 1);
    assert.equal(t.asked[0].labels.length, 10);
    assert.deepEqual(t.log, ['limpa', 'abre java-pt/Licao02.java', 'mostra']);
  });

  it('um progresso guardado em outra linguagem não tira a trilha do Java', async () => {
    const t = setup({ languages: ['java'], saved: { language: 'python', done: [] } });
    await t.trail.go('next');
    assert.deepEqual(t.log, ['limpa', 'abre java-pt/Licao01.java', 'mostra']);
  });

  it('desafio feito entra no progresso uma vez, e a próxima é a que falta', async () => {
    const t = setup({ saved: { language: 'java', done: [] } });
    t.setFile(place('java', 0));
    await t.trail.shown(done(place('java', 0)));
    await t.trail.shown(done(place('java', 0)));
    assert.deepEqual(t.progress().done, ['java/variavel']);
    assert.equal(t.view()?.lesson?.done, true);
    await t.trail.shown(done('/x/Meu.java'));
    assert.equal(t.progress().done.length, 1);
    await t.trail.go('next');
    assert.equal(t.log[1], 'abre java-pt/Licao02.java');
  });

  it('a lista marca o que está feito, e desistir não abre nada', async () => {
    const t = setup({ saved: { language: 'python', done: ['python/variavel'] }, picks: [undefined] });
    await t.trail.go('list');
    assert.equal(t.asked[0].labels.length, 11, 'dez lições e mudar de linguagem');
    assert.deepEqual(t.asked[0].notes.slice(0, 2), ['desafio feito', '']);
    assert.deepEqual(t.log, []);
  });

  it('mudar de linguagem pela lista mostra as lições da outra', async () => {
    const t = setup({ saved: { language: 'python', done: [] }, picks: [10, 2, 0] });
    await t.trail.go('list');
    assert.match(t.asked[2].title, /Java/);
    assert.equal(t.log[1], 'abre java-pt/Licao01.java');
  });

  it('voltar o arquivo como era pede confirmação e só vale numa lição', async () => {
    const no = setup({ yes: false });
    no.setFile(place('java', 0));
    await no.trail.go('restore');
    assert.equal(no.log.length, 1);
    const yes = setup();
    yes.setFile(place('java', 0));
    await yes.trail.go('restore');
    assert.deepEqual(yes.log.slice(1), [`volta ${place('java', 0)} ${lessonFile('java', 0, 'pt').source.length}`, 'limpa']);
    const other = setup();
    other.setFile('/x/Meu.java');
    await other.trail.go('restore');
    assert.deepEqual(other.log, []);
  });
});
