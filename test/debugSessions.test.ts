import * as assert from 'node:assert/strict';
import { DebugSessions } from '../src/core/debugSessions';

/*
 * O programa que abre outro processo (multiprocessing, fork, worker) ganha uma sessão de debug para cada um. Antes,
 * o começo de qualquer uma apagava os passos, e o fim de qualquer uma encerrava o painel.
 */

interface Session {
  name: string;
  parentSession?: Session;
}
const session = (name: string, parentSession?: Session): Session => ({ name, parentSession });

describe('as sessões de debug do programa', () => {
  let shown: DebugSessions;
  beforeEach(() => (shown = new DebugSessions()));

  it('o processo que o programa abre não é outro programa, e o fim dele não é o do programa', () => {
    const program = session('programa');
    assert.equal(shown.starts(program), true);
    shown.stopped(program);
    const child = session('multiprocessing', program);
    assert.equal(shown.starts(child), false);
    assert.equal(shown.goesOnWithout(child), true);
    shown.ended(child);
    assert.equal(shown.goesOnWithout(program), false);
  });

  it('no JavaScript quem para é a filha, e o pedido de parar vai para a raiz, que nunca parou numa linha', () => {
    const root = session('raiz');
    const program = session('programa', root);
    assert.equal(shown.starts(root), true);
    assert.equal(shown.starts(program), true);
    shown.stopped(program);
    assert.equal(shown.goesOnWithout(root), false);
    assert.equal(shown.goesOnWithout(program), false);
    // O js-debug pendura o fork e o worker na raiz ou no programa.
    for (const parent of [root, program]) {
      const worker = session('worker', parent);
      assert.equal(shown.starts(worker), false);
      assert.equal(shown.goesOnWithout(worker), true);
      shown.ended(worker);
    }
    assert.equal(shown.goesOnWithout(program), false);
  });

  it('no terminal de debug do JavaScript, cada programa é um novo, com a mesma raiz', () => {
    const terminal = session('terminal');
    shown.starts(terminal);
    for (const name of ['um.js', 'dois.js']) {
      const program = session(name, terminal);
      assert.equal(shown.starts(program), true, name);
      shown.stopped(program);
      assert.equal(shown.goesOnWithout(program), false, name);
      shown.ended(program);
    }
  });

  it('com um breakpoint dentro dele, o processo filho também aparece, e o programa continua depois do fim dele', () => {
    const program = session('programa');
    shown.starts(program);
    shown.stopped(program);
    const children = [session('um', program), session('dois', program)];
    for (const child of children) {
      assert.equal(shown.starts(child), false);
      shown.stopped(child);
    }
    for (const child of children) {
      assert.equal(shown.goesOnWithout(child), true);
      shown.ended(child);
    }
    assert.equal(shown.goesOnWithout(program), false);
  });

  it('com dois programas abertos, o painel é do último que começou ou parou, e só o fim desse é o fim', () => {
    const first = session('primeiro');
    const second = session('segundo');
    shown.starts(first);
    shown.stopped(first);
    assert.equal(shown.starts(second), true);
    assert.equal(shown.goesOnWithout(first), true);
    assert.equal(shown.goesOnWithout(second), false);
    shown.stopped(first);
    assert.equal(shown.goesOnWithout(first), false);
    assert.equal(shown.goesOnWithout(second), true);
  });

  it('o programa reiniciado, com a mesma raiz, é outro: o que acabou não conta mais', () => {
    const root = session('raiz');
    shown.starts(root);
    const before = session('programa', root);
    shown.starts(before);
    shown.stopped(before);
    assert.equal(shown.isOpen(before), true);
    shown.ended(before);
    assert.equal(shown.isOpen(before), false);
    assert.equal(shown.starts(session('programa', root)), true);
  });

  it('o fim da raiz leva as filhas dela', () => {
    const program = session('programa');
    const child = session('multiprocessing', program);
    shown.starts(program);
    shown.stopped(program);
    shown.stopped(child);
    assert.equal(shown.goesOnWithout(program), false);
    shown.ended(program);
    assert.equal(shown.isOpen(child), false);
  });
});
