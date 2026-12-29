import * as assert from 'node:assert/strict';
import { collectStep, toSource } from '../src/core/collectStep';
import { StopSequence, waitsForUser } from '../src/core/stopSequence';
import { fakeDebugger } from './debuggerFalso';

describe('StopSequence: paradas que chegam durante a leitura', () => {
  it('leitura que termina antes da próxima parada não perde nada', () => {
    const s = new StopSequence();
    const a = s.start();
    assert.ok(s.isCurrent(a));
    s.finish(a);
    const b = s.start();
    assert.ok(s.isCurrent(b));
    assert.equal(s.takeLost(), 0);
  });

  it('F10 durante a leitura descarta a anterior e conta o passo perdido', () => {
    const s = new StopSequence();
    const a = s.start();
    const b = s.start();
    const c = s.start();
    assert.equal(s.isCurrent(a), false);
    assert.equal(s.isCurrent(b), false);
    s.finish(a);
    s.finish(b);
    assert.ok(s.isCurrent(c));
    // A leitura desta parada já precisa saber, antes de publicar.
    assert.equal(s.missed, true);
    assert.equal(s.takeLost(), 2);
    assert.equal(s.missed, false);
    assert.equal(s.takeLost(), 0);
  });

  it('a leitura descartada para de pedir coisas ao debugger, que já tem a parada nova para responder', async () => {
    const source = 'numeros = [1, 2]\nprint(numeros)\n';
    const numeros = { name: 'numeros', value: '[1, 2]', type: 'list', kids: [{ name: '0', value: '1', type: 'int' }, { name: '1', value: '2', type: 'int' }] };
    const real = fakeDebugger({ type: 'debugpy', file: '/x/a.py', source, line: 2, frame: '<module>', scopes: { Locals: [numeros] } });
    const s = new StopSequence();
    const gen = s.start();
    const customRequest = (command: string, args?: unknown) => {
      if (command === 'scopes') s.start();
      return real.customRequest(command, args);
    };
    const options = { debugType: 'debugpy', limits: { maxElements: 50, maxArrays: 20 }, readSource: async () => toSource(source) };
    await collectStep({ customRequest }, 1, { ...options, dropped: () => !s.isCurrent(gen) }).catch(() => undefined);
    assert.equal(real.asked.at(-1), 'scopes');
  });

  it('a leitura velha que termina depois não apaga a atual', () => {
    const s = new StopSequence();
    const a = s.start();
    const b = s.start();
    s.finish(a);
    // b ainda lê: uma parada agora descarta b.
    s.start();
    assert.equal(s.takeLost(), 2);
    assert.equal(s.isCurrent(b), false);
  });

  it('reset zera a conta e invalida a leitura em andamento', () => {
    const s = new StopSequence();
    const a = s.start();
    s.start();
    s.reset();
    assert.equal(s.isCurrent(a), false);
    assert.equal(s.takeLost(), 0);
    s.finish(a);
    s.start();
    assert.equal(s.takeLost(), 0);
  });
});

describe('waitsForUser', () => {
  it('as paradas em que o debugger do Dart segue sozinho não são passos', () => {
    assert.equal(waitsForUser('dart', 'entry'), false, 'ele para na entrada, manda os breakpoints e continua');
    assert.equal(waitsForUser('dart', 'exit'), false, 'ele para para sair, e a conexão fecha');
    for (const reason of ['breakpoint', 'step', 'exception', undefined]) assert.equal(waitsForUser('dart', reason), true, String(reason));
  });

  it('nas outras linguagens, parar na entrada é o stopOnEntry que a pessoa pediu', () => {
    for (const type of ['python', 'java', 'cppdbg']) assert.equal(waitsForUser(type, 'entry'), true, type);
  });
});
