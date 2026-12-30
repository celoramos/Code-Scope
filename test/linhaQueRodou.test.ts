import * as assert from 'node:assert/strict';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';

/*
 * "Nada mudou neste passo" é verdade em def, import, pass e print, mas não ensina: a frase diz o que a linha
 * fez. Quando alguma coisa mudou, quem fala é a mudança.
 */

const stop = (code: string, extra: Partial<Snapshot> = {}): Snapshot => ({ line: 1, file: 'a.py', code, pointers: [], scalars: [], arrays: [], ...extra });
function said(code: string, extra: Partial<Snapshot> = {}, next: Partial<Snapshot> = {}, language: 'pt' | 'en' = 'pt'): string[] {
  const h = new History();
  h.push(stop(code, extra));
  h.push(stop('x', { ...extra, here: undefined, ...next, line: next.line ?? 2 }));
  return makeFrame(h.current()!, { ...DEFAULT_FRAME_OPTIONS, language }).explanation;
}
const js = { file: 'a.js' };
const num = (values: Record<string, string>) => ({ scalars: Object.entries(values).map(([name, value]) => ({ name, value })) });

describe('o que a linha que rodou fez', () => {
  it('função criada', () => {
    const f = (name: string) => [`A função ${name} foi criada. O código dela só roda quando alguém a chamar.`];
    assert.deepEqual(said('def soma(a, b):'), f('soma'));
    assert.deepEqual(said('async def busca(n): return n'), f('busca'));
    assert.deepEqual(said('dobro = lambda x: x * 2'), f('dobro'));
    assert.deepEqual(said('const dobro = (x) => x * 2;', js), f('dobro'));
    assert.deepEqual(said('const dobro = x => x * 2;', js), f('dobro'));
    assert.deepEqual(said('let soma = async function (a, b) {', js), f('soma'));
    assert.deepEqual(said('Nodo.prototype.liga = function (outro) {', js), f('Nodo.prototype.liga'));
    assert.deepEqual(said('Function<Integer, Integer> dobro = x -> x * 2;', { file: 'A.java' }), f('dobro'));
    assert.deepEqual(said('auto dobro = [&](int x) { return x * 2; };', { file: 'a.cpp' }), f('dobro'));
    assert.deepEqual(said('dobro := func(x int) int {', { file: 'a.go' }), f('dobro'));
    assert.deepEqual(said('Func<int, int> dobro = x => x * 2;', { file: 'A.cs' }), f('dobro'));
    assert.deepEqual(said('def soma(a, b):', {}, {}, 'en'), ['The function soma was created. Its code only runs when someone calls it.']);
  });

  it('classe, decorador, import', () => {
    assert.deepEqual(said('class Conta {', js), ['A classe Conta foi criada. Ela é o molde: um objeto só existe quando alguém usar new Conta(...).']);
    // Dentro do corpo, a linha do class só abre o corpo; fora dele, a classe ficou pronta e ganhou o nome.
    const call = (name: string) => ({ calls: [{ name: '<module>', line: 1, program: true, vars: [] }, ...(name ? [{ name, line: 1, vars: [] }] : [])] }) as Partial<Snapshot>;
    assert.deepEqual(said('class Conta:', call('Conta'), call('Conta')), ['O corpo da classe Conta começa agora.']);
    assert.deepEqual(said('class Conta:', call(''), call('')), ['A classe Conta foi criada. Ela é o molde: um objeto só existe quando alguém usar Conta(...).']);
    // As constantes de um Enum já existem, e da classe abstrata não se cria objeto.
    for (const base of ['Enum', 'enum.IntEnum', 'str, Enum', 'ABC', 'metaclass=ABCMeta', 'Protocol']) assert.deepEqual(said(`class Cor(${base}):`, call(''), call('')), ['A classe Cor foi criada.'], base);
    assert.deepEqual(said('@lru_cache(maxsize=None)'), ['O decorador @lru_cache recebe o que está escrito logo abaixo e devolve a versão que fica com aquele nome.']);
    assert.deepEqual(said('import math'), ['O módulo math foi carregado: o que ele traz já pode ser usado.']);
    assert.deepEqual(said('import itertools, functools as f'), ['Os módulos itertools e functools foram carregados: o que eles trazem já pode ser usado.']);
    assert.deepEqual(said('from math import sqrt, pi as PI'), ['sqrt e PI vieram do módulo math e já podem ser usados.']);
    assert.deepEqual(said('from math import *'), ['O módulo math foi carregado: o que ele traz já pode ser usado.']);
    assert.deepEqual(said("const fs = require('fs');", js), ['O módulo fs foi carregado: o que ele traz já pode ser usado.']);
    assert.deepEqual(said("const { readFileSync } = require('node:fs');", js), ['O módulo node:fs foi carregado: o que ele traz já pode ser usado.']);
    assert.deepEqual(said('from math import sqrt', {}, {}, 'en'), ['sqrt came from the module math and can be used now.']);
  });

  it('pass, try, return, yield, use strict e anotação', () => {
    assert.deepEqual(said('pass'), ['pass não faz nada: ele só ocupa o lugar de um bloco que não pode ficar vazio.']);
    assert.deepEqual(said('try:'), ['O programa entrou no try: se uma linha dele der erro, ele pula para o except em vez de parar.']);
    assert.deepEqual(said('return;', js), ['O return encerra a função aqui: falta voltar para quem chamou.']);
    // Embaixo do main não há quem espere por ele.
    assert.deepEqual(said('return 0;', { file: 'a.c', calls: [{ name: 'main', line: 1, vars: [] }] }), ['O return encerra a função aqui.']);
    assert.deepEqual(said('yield x'), ['O yield entregou um valor, e quem pediu já quis o próximo: a função continua de onde tinha pausado.']);
    assert.deepEqual(said("'use strict';", js), ["'use strict' liga o modo estrito: o JavaScript passa a acusar erros que deixaria passar, como usar uma variável que não foi criada."]);
    assert.deepEqual(said('valor: int'), ['valor: int só anota o tipo. Nenhum valor foi guardado.']);
  });

  it('escrever na tela e chamar algo que não muda nada daqui', () => {
    for (const [code, file] of [['print(x)', 'a.py'], ['console.log(x);', 'a.js'], ['System.out.println(x);', 'A.java'], ['printf("%d", x);', 'a.c'], ['std::cout << x << std::endl;', 'a.cpp'], ['fmt.Println(x)', 'a.go'], ['Console.WriteLine(x);', 'A.cs']]) {
      assert.deepEqual(said(code, { file }), ['A linha escreveu na tela. Nenhuma variável mudou.'], code);
    }
    assert.deepEqual(said('random.seed(1)'), ['random.seed(...) rodou inteira, e nenhuma variável do painel mudou.']);
    assert.deepEqual(said('p.poe(1); p.poe(2)'), ['Nada mudou neste passo.']);
    assert.deepEqual(said('f(); // pronto', js), ['f(...) rodou inteira, e nenhuma variável do painel mudou.']);
  });

  it('guardar o valor que já estava lá', () => {
    assert.deepEqual(said('k = 0', num({ k: '0' })), ['k recebeu 0, o mesmo valor que já tinha.']);
    assert.deepEqual(said('gap = Math.max(1, x);', { ...js, ...num({ gap: '1' }) }), ['gap recebeu 1, o mesmo valor que já tinha.']);
    assert.deepEqual(said('k += p[i] == p[k]', num({ k: '2' })), ['k recebeu 2, o mesmo valor que já tinha.']);
    const v = { ...js, arrays: [{ name: 'v', values: ['4', '7', '7'], length: 3 }], pointers: [{ name: 'i', value: 1 }, { name: 'menor', value: 2 }] };
    assert.deepEqual(said('v[i] = v[menor];', v), ['v[1] recebeu 7, o mesmo valor que já tinha.']);
    assert.deepEqual(said('v[0] = 4;', v), ['v[0] recebeu 4, o mesmo valor que já tinha.']);
    // Uma que não aparece no painel, uma comparação e uma nova dentro do bloco não dizem nada disso.
    for (const code of ['z = 0', 'k == 0', 'obj.k = 0']) assert.deepEqual(said(code, num({ k: '0' })), ['Nada mudou neste passo.'], code);
  });

  it('guardar num campo o valor que já estava lá', () => {
    const ana = { heap: [{ id: '@1', type: 'Aluno', fields: [{ name: 'nota', value: '7.5' }, { name: 'dono', value: 'Aluno', ref: '@1' }, { name: 'notas', value: '[1, 2]' }] }], refs: [{ name: 'ana', ref: '@1' }] };
    const turma = { ...ana, arrays: [{ name: 'turma', values: ['Aluno (1)'], length: 1, refs: ['@1'] }], pointers: [{ name: 'i', value: 0 }] };
    assert.deepEqual(said('ana.nota = le();', { file: 'A.java', ...ana }), ['ana.nota recebeu 7.5, o mesmo valor que já tinha.']);
    assert.deepEqual(said('turma[i].nota = 7.5;', { file: 'A.java', ...turma }), ['turma[0].nota recebeu 7.5, o mesmo valor que já tinha.']);
    assert.deepEqual(said('turma[i]->notas[i] = 1;', { file: 'a.cpp', ...turma }), ['turma[0]->notas[0] recebeu 1, o mesmo valor que já tinha.']);
    assert.deepEqual(said('turma[i].idade = nota;', { file: 'A.java', ...turma, ...num({ idade: '3' }) }), ['Nada mudou neste passo.']);
    assert.deepEqual(said('Aluno::total = 3;', { file: 'a.cpp', ...num({ total: '3' }) }), ['Nada mudou neste passo.']);
    assert.deepEqual(said('ana->nota = 7.5;', { file: 'a.c', ...ana }), ['ana->nota recebeu 7.5, o mesmo valor que já tinha.']);
    // O objeto que ele guarda não tem um valor para dizer.
    assert.deepEqual(said('ana.dono = ana;', { file: 'A.java', ...ana }), ['Nada mudou neste passo.']);
    // Na propriedade, quem decide é o set dela, que pode ter recusado o valor.
    for (const file of ['A.cs', 'a.py', 'a.js', 'a.rb', 'a.dart']) {
      assert.deepEqual(said('ana.nota = -3', { file, ...ana }), ['Nada mudou neste passo.'], file);
      assert.deepEqual(said('ana.nota = 7.5', { file, ...ana }), ['ana.nota recebeu 7.5, o mesmo valor que já tinha.'], file);
      assert.deepEqual(said('ana.nota = turma[0].nota', { file, ...turma }), ['ana.nota recebeu 7.5, o mesmo valor que já tinha.'], file);
    }
  });

  it('do objeto que só aparece pela classe, não dá para dizer que é o mesmo', () => {
    assert.deepEqual(said('timer = setTimeout(f, 10);', { ...js, ...num({ timer: 'Timeout' }) }), ['timer recebeu Timeout.']);
    assert.deepEqual(said('sc = new Scanner(arquivo);', { file: 'A.java', ...num({ sc: 'Scanner {…}' }) }), ['sc recebeu Scanner {…}.']);
    assert.deepEqual(said('r = random.Random()', num({ r: '<Random>' })), ['r recebeu <Random>.']);
    // A constante do enum e os valores do código dizem tudo.
    for (const value of ['Cor.AZUL', 'Cor::Azul', '"oi"', "'a'", '-2.5', 'true', 'None']) assert.deepEqual(said('x = y', num({ x: value })), [`x recebeu ${value}, o mesmo valor que já tinha.`]);
  });

  it('troca que não aparece', () => {
    const v = (i: number, j: number) => ({ arrays: [{ name: 'v', values: ['4', '7', '7'], length: 3 }], pointers: [{ name: 'i', value: i }, { name: 'j', value: j }] });
    assert.deepEqual(said('v[i], v[j] = v[j], v[i]', v(1, 1)), ['Os dois lados são a mesma posição, v[1]: trocar uma posição com ela mesma não muda nada.']);
    assert.deepEqual(said('[v[i], v[j]] = [v[j], v[i]];', { ...js, ...v(1, 2) }), ['v[1] e v[2] guardam o mesmo valor, 7: a troca foi feita, mas não aparece.']);
    assert.deepEqual(said('[v[i], v[j]] = [v[j], v[i]];', { ...js, ...v(1, 1) }, {}, 'en'), ['Both sides are the same position, v[1]: swapping a position with itself changes nothing.']);
  });

  it('vale o comando em que o programa estava, e não o começo da linha', () => {
    assert.deepEqual(said('let x; k = 0; y = 2;', { ...js, ...num({ k: '0' }), here: { from: 7, code: 'k = 0' } }), ['k recebeu 0, o mesmo valor que já tinha.']);
  });

  it('voltou de uma função no passo anterior: só o resto da linha rodou agora', () => {
    const h = new History();
    const main = { name: 'main', line: 1, vars: [] };
    h.push(stop('return', { line: 9, calls: [main, { name: 'ordena', line: 9, vars: [] }] }));
    h.push(stop('ordena(v)', { calls: [main] }));
    h.push(stop('x', { line: 2, calls: [main] }));
    assert.deepEqual(makeFrame(h.current()!, DEFAULT_FRAME_OPTIONS).explanation, ['A chamada já tinha voltado, e o resto da linha 1 não mudou nada no painel.']);
    h.push(stop('return', { line: 9, calls: [main, { name: 'ordena', line: 9, vars: [] }] }));
    h.push(stop('a.poe(1); a.poe(2)', { calls: [main] }));
    h.push(stop('x', { line: 2, calls: [main] }));
    assert.deepEqual(makeFrame(h.current()!, DEFAULT_FRAME_OPTIONS).explanation, ['A chamada já tinha voltado, e o resto da linha 1 não mudou nada no painel.']);
  });

  it('a linha que rodou não é a da chamada: ela é contada como qualquer outra', () => {
    const at = (line: number, ...inside: { name: string; line: number }[]) => ({ line: inside.at(-1)?.line ?? line, calls: [{ name: 'main', line, vars: [] }, ...inside.map((f) => ({ ...f, vars: [] }))] });
    const after = (...stops: Snapshot[]) => {
      const h = new History();
      for (const s of stops) h.push(s);
      return makeFrame(h.current()!, DEFAULT_FRAME_OPTIONS).explanation;
    };
    const inside = stop('return', at(1, { name: 'ordena', line: 9 }));
    const seed = ['random.seed(...) rodou inteira, e nenhuma variável do painel mudou.'];
    // A função terminou, e o debugger só parou na linha de baixo da chamada.
    assert.deepEqual(after(inside, stop('random.seed(1)', at(2)), stop('x', at(3))), seed);
    // Com o F5, ou com uma parada perdida, a chamada que voltou pode não ser a desta linha.
    assert.deepEqual(after(inside, stop('random.seed(1)', { ...at(1), jumped: true }), stop('x', at(2))), seed);
    assert.deepEqual(after(inside, stop('random.seed(1)', { ...at(1), skipped: 1 }), stop('x', at(2))), seed);
    // Uma saiu e outra entrou no lugar dela.
    assert.deepEqual(after(inside, stop('random.seed(1)', at(1, { name: 'mostra', line: 5 })), stop('x', at(1, { name: 'mostra', line: 6 }))), seed);
    // O resto da linha da chamada escreveu na tela.
    assert.deepEqual(after(inside, stop('print(soma(1, 2))', at(1)), stop('x', { ...at(2), printed: '3\n' })), ['A linha escreveu na tela: 3']);
  });

  it('lista sendo montada na própria linha, e laço de uma linha', () => {
    const same = { line: 1 };
    const building = ['A linha ainda está montando a lista: ela pega os itens um por vez.'];
    assert.deepEqual(said('return [x for x, q in enumerate(c) for _ in range(q)]', {}, same), building);
    assert.deepEqual(said('d = [dobro(i) for i in range(3)]', {}, same), building);
    assert.deepEqual(said('for x in (1, 2, 3): l.insere(x)', {}, same), ['Fim de uma volta do laço: o programa voltou para a linha 1.']);
  });

  it('except numa linha, await e lista com os mesmos itens', () => {
    assert.deepEqual(said('except Falta as erro: saldo += erro.falta * 0', num({ saldo: '50' })), ['saldo recebeu 50, o mesmo valor que já tinha.']);
    assert.deepEqual(said('await espera(1)'), ['O await esperou espera(...) terminar, e nenhuma variável do painel mudou.']);
    assert.deepEqual(said('v = [x for b in baldes for x in b]', { arrays: [{ name: 'v', values: ['1', '2'], length: 2, kind: 'list' }] }), ['v tem os mesmos itens de antes: no painel nada muda.']);
  });

  it('comando que ainda não terminou, e o for...of antes do primeiro item', () => {
    const half = { from: 0, code: 'const m = v.indexOf(maior(v))' };
    assert.deepEqual(said('const m = v.indexOf(maior(v));', { ...js, here: half }, { line: 1, here: half }), ['A linha 1 ainda não terminou: o programa parou no meio dela.']);
    // Duas chamadas na mesma linha: a primeira terminou.
    assert.deepEqual(said('f(); g();', { ...js, here: { from: 0, code: 'f()' } }, { line: 1, here: { from: 5, code: 'g()' } }), ['f(...) rodou inteira, e nenhuma variável do painel mudou.']);
    const header = { from: 0, code: 'for (const x of v)' };
    assert.deepEqual(said('for (const x of v) cont[x]++;', { ...js, here: header }, { line: 1, here: header }), ['O laço vai pegar os itens de v, um por volta.']);
    const inKeys = { from: 0, code: 'for (const k in obj)' };
    assert.deepEqual(said('for (const k in obj) {', { ...js, here: inKeys }, { line: 1, here: inKeys }, 'en'), ['The loop will take the keys of obj, one per iteration.']);
    const long = { from: 0, code: 'for (const x of [[0, 1], [1, 0], [0, -1], [-1, 0], [2, 2]])' };
    assert.deepEqual(said('for (const x of ...) {', { ...js, here: long }, { line: 1, here: long }), ['O laço vai pegar os itens da lista, um por volta.']);
  });

  it('x ||= 6 com x já valendo: nada foi guardado', () => {
    assert.deepEqual(said('x ||= 6;', { ...js, ...num({ x: '5' }) }), ['Nada mudou neste passo.']);
  });

  it('salto, passo não lido e outro arquivo: a linha anterior não é a que rodou', () => {
    assert.deepEqual(said('def soma(a, b):', {}, { skipped: 2 }).length, 1);
    assert.ok(!said('def soma(a, b):', {}, { skipped: 2 })[0].includes('soma'));
    assert.deepEqual(said('def soma(a, b):', {}, { file: 'b.py' }), ['Nada mudou neste passo.']);
  });

  it('quando algo mudou, a frase é da mudança', () => {
    assert.deepEqual(said('k = 1', num({ k: '0' }), num({ k: '1' })), ['k mudou de 0 para 1.']);
  });
});
