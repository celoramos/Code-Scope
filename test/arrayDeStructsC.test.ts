import * as assert from 'node:assert/strict';
import { hex, last, story, walk, type Fields, type Memory, type Stop, type Var } from './gdbMemoria';

/*
 * Aluno turma[30]: o struct mora na posição do array. O gdb abre um por um, e cada texto e cada array de dentro é mais um
 * pedido, de uns 15 ms. O painel pede os bytes do array inteiro e só abre o struct que ainda não viu.
 */

const TIPOS = 'typedef struct {\n  int dia, mes, ano;\n} Data;\ntypedef struct {\n  char nome[8];\n  int matricula;\n  float notas[3];\n  Data nascimento;\n} Aluno;\n';
const AT = 0x5ffd00;
const SIZES = { Aluno: 36, Data: 12 };

/** "Ana" no char[8], como o gdb manda: letra por letra. */
const letras = (text: string, size = 8): string => Array.from({ length: size }, (_, i) => (text[i] ? `${text.charCodeAt(i)} '${text[i]}'` : "0 '\\000'")).join(',');

interface Ficha {
  nome?: string;
  matricula?: number;
  notas?: string;
  ano?: number;
}
const aluno = ({ nome = '', matricula = 0, notas = '0,0,0', ano = 0 }: Ficha = {}): Fields => ({
  nome: ['char [8]', letras(nome)],
  matricula: ['int', String(matricula)],
  notas: ['float [3]', notas],
  nascimento: ['Data', { dia: ['int', '0'], mes: ['int', '0'], ano: ['int', String(ano)] }],
});

const turma = (fichas: Ficha[]): Memory => ({ structs: { [AT]: { type: 'Aluno', items: fichas.map(aluno) } }, sizes: SIZES });
const vars = (n: number, others: Record<string, Var> = {}): Record<string, Var> => ({ turma: [`Aluno [${n}]`, '', AT], ...others });
const main = (line: number, fichas: Ficha[], others: Record<string, Var> = {}): Stop => [[{ fn: 'main', line, vars: vars(fichas.length, others) }], turma(fichas)];

describe('array de structs do C', () => {
  it('mostra o texto e os arrays de dentro, e conta o campo que mudou, mesmo o que não cabe na posição', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[3] = {0};\n  strcpy(turma[2].nome, "Bia");\n  turma[2].notas[1] = 9.5;\n  turma[2].nascimento.ano = 1999;\n  turma[0].matricula = 7;\n  return 0;\n}\n`;
    const bia = { nome: 'Bia' };
    const nota = { ...bia, notas: '0,9.5,0' };
    const ano = { ...nota, ano: 1999 };
    const { frames, snapshots } = await walk(c, [main(12, [{}, {}, {}]), main(13, [{}, {}, bia]), main(14, [{}, {}, nota]), main(15, [{}, {}, ano]), main(16, [{ matricula: 7 }, {}, ano])]);
    assert.equal(snapshots[0].arrays[0].values[2], '{nome: "", matricula: 0, notas: [0, 0, 0], …}');
    assert.equal(snapshots[3].arrays[0].values[2], '{nome: "Bia", matricula: 0, notas: [0, 9.5, 0], …}');
    assert.deepEqual(frames.slice(1).map((f) => f.explanation), [
      ['turma[2].nome mudou de "" para "Bia".'],
      ['turma[2].notas mudou de [0, 0, 0] para [0, 9.5, 0].'],
      ['turma[2].nascimento.ano mudou de 0 para 1999.'],
      ['turma[0].matricula mudou de 0 para 7.'],
    ]);
  });

  it('o struct trocado inteiro é contado de uma vez, e a troca de dois continua sendo uma troca', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[3] = {0};\n  turma[1] = novo;\n  Aluno aux = turma[0];\n  turma[0] = turma[1];\n  turma[1] = aux;\n  return 0;\n}\n`;
    const caio = { nome: 'Caio', matricula: 11, notas: '7,8,9', ano: 2000 };
    const said = await story(c, [main(12, [{}, {}, {}]), main(13, [{}, caio, {}]), main(15, [caio, caio, {}]), main(16, [caio, {}, {}])]);
    assert.equal(said[0], 'turma[1] mudou de {nome: "", matricula: 0, notas: [0, 0, 0], …} para {nome: "Caio", matricula: 11, notas: [7, 8, 9], …}.');
    assert.match(said[2], /^turma\[0\] e turma\[1\] terminaram de trocar de lugar/);
  });

  it('dois structs iguais nos campos que cabem e diferentes no resto também trocam de lugar', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[2] = {0};\n  troca(turma);\n  return 0;\n}\n`;
    const [a, b] = [{ nome: 'Ana', ano: 1999 }, { nome: 'Ana', ano: 2001 }];
    const said = await story(c, [main(12, [a, b]), main(13, [b, a])]);
    assert.match(said[0], /turma\[0\] e turma\[1\] trocaram/);
  });

  it('só abre o conteúdo que ainda não viu: trinta zerados custam um, e o passo que muda um abre um', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[30] = {0};\n  turma[9].matricula = 7;\n  turma[9].matricula = 0;\n  return 0;\n}\n`;
    const zeros = Array.from({ length: 30 }, (): Ficha => ({}));
    const um = zeros.map((f, i) => (i === 9 ? { matricula: 7 } : f));
    const { opened, snapshots } = await walk(c, [main(12, zeros), main(13, um), main(14, zeros)]);
    assert.equal(snapshots[1].arrays[0].values[9], '{nome: "", matricula: 7, notas: [0, 0, 0], …}');
    // As variáveis do main, o array, o struct e os três campos que se abrem.
    assert.deepEqual(opened, [6, 6, 2]);
  });

  it('o array que nasceu com lixo é lido aos poucos, e a posição que acabou de ser lida não vira mudança', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[30];\n  usa(turma);\n  int n = 0;\n  n++;\n  n++;\n  n++;\n  return 0;\n}\n`;
    const lixo = Array.from({ length: 30 }, (_, i): Ficha => ({ nome: `x${i}`, matricula: 1000 + i, ano: i }));
    const { frames, opened, snapshots } = await walk(c, [13, 14, 15, 16, 17].map((line, i) => main(line, lixo, i ? { n: ['int', String(i - 1), 0x5ffcfc] } : {})));
    assert.ok(opened.every((n) => n <= 50), opened.join(' '));
    assert.equal(snapshots[0].arrays[0].values[29], '{…}');
    assert.equal(snapshots[4].arrays[0].values[29], '{nome: "x29", matricula: 1029, notas: [0, 0, 0], …}');
    for (const f of frames.slice(1)) assert.ok(!f.explanation.join(' ').includes('turma'), f.explanation.join(' '));
  });

  it('num debugger que não lê a memória, os números aparecem e o que precisaria abrir fica de fora', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[2] = {0};\n  turma[1].matricula = 7;\n  turma[1].notas[0] = 5;\n  return 0;\n}\n`;
    const semBytes = ([calls, memory]: Stop): Stop => [calls, { ...memory, noBytes: true }];
    const { frames, snapshots } = await walk(c, [main(12, [{}, {}]), main(13, [{}, { matricula: 7 }]), main(14, [{}, { matricula: 7, notas: '5,0,0' }])].map(semBytes));
    assert.equal(snapshots[1].arrays[0].values[1], '{nome: "…", matricula: 7, notas: […], …}');
    assert.deepEqual(frames[1].explanation, ['turma[1].matricula mudou de 0 para 7.']);
  });

  it('o texto de um char * mora fora do struct: ele muda com os bytes iguais, e a mudança aparece', async () => {
    const c = 'typedef struct {\n  char *nome;\n  int idade;\n} Contato;\nint main(void) {\n  Contato agenda[2] = {0};\n  agenda[0].nome = malloc(10);\n  strcpy(agenda[0].nome, "Ana");\n  return 0;\n}\n';
    const at = (line: number, nome: string): Stop => [
      [{ fn: 'main', line, vars: { agenda: ['Contato [2]', '', AT] } }],
      { structs: { [AT]: { type: 'Contato', items: [{ nome: ['char *', nome], idade: ['int', '0'] }, { nome: ['char *', '0x0'], idade: ['int', '0'] }] } }, sizes: { Contato: 16 } },
    ];
    const said = await story(c, [at(7, '0x0'), at(8, '0xb57340 "?"'), at(9, '0xb57340 "Ana"')]);
    assert.deepEqual(said, ['agenda[0].nome mudou de NULL para "?".', 'agenda[0].nome mudou de "?" para "Ana".']);
  });

  it('melhor->notas[2] = 10 com melhor = &turma[1] é uma mudança só, contada uma vez', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[2] = {0};\n  Aluno *melhor = &turma[1];\n  melhor->notas[2] = 10;\n  turma[1].matricula = melhor->notas[2];\n  troca(turma);\n  Data *d = &turma[0].nascimento;\n  d->ano = 1999;\n  return 0;\n}\n`;
    const m: Record<string, Var> = { melhor: ['Aluno *', hex(AT + 36), 0x5ffcf0] };
    const d: Record<string, Var> = { ...m, d: ['Data *', hex(AT + 24), 0x5ffce8] };
    const [dez, mat] = [{ notas: '0,0,10' }, { notas: '0,0,10', matricula: 10 }];
    const said = await story(c, [main(12, [{}, {}]), main(13, [{}, {}], m), main(14, [{}, dez], m), main(15, [{}, mat], m), main(16, [mat, {}], m), main(17, [mat, {}], d), main(18, [{ ...mat, ano: 1999 }, {}], d)]);
    assert.equal(said[1], 'turma[1].notas mudou de [0, 0, 0] para [0, 0, 10], porque *melhor é turma[1].');
    assert.equal(said[2], 'turma[1].matricula mudou de 0 para 10.');
    assert.match(said[3], /^turma\[0\] e turma\[1\] trocaram de lugar[^.]*\.$/);
    assert.equal(said[5], 'turma[0].nascimento.ano mudou de 0 para 1999, porque *d é turma[0].nascimento.');
  });

  it('*idade = 30 com idade = &turma[0].idade diz que campo mudou, e por que ponteiro', async () => {
    const c = `${TIPOS}int main(void) {\n  Aluno turma[2] = {0};\n  int *mat = &turma[0].matricula;\n  *mat = 30;\n  return 0;\n}\n`;
    const f = await last(c, [main(12, [{}, {}]), main(13, [{}, {}], { mat: ['int *', hex(AT + 8), 0x5ffcf0] }), main(14, [{ matricula: 30 }, {}], { mat: ['int *', hex(AT + 8), 0x5ffcf0] })]);
    assert.deepEqual(f.explanation, ['turma[0].matricula mudou de 0 para 30, porque *mat é turma[0].matricula.']);
  });
});
