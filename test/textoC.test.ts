import * as assert from 'node:assert/strict';
import { cAdapter } from '../src/debug/adapters/c';
import { story, type Stop } from './gdbMemoria';

/*
 * O char * de quem acabou de chamar malloc aponta para o que já estava ali. O gdb e o CodeLLDB mostram esse lixo como se
 * fosse texto, e cada um do seu jeito.
 */

describe('O texto numa memória que ainda não foi escrita', () => {
  const texto = (value: string) => cAdapter.formatElement({ name: 's', type: 'char *', value: `0xb63e00 ${value}`, variablesReference: 0 });
  const FIM = String.raw`, '�' <repeats 16 times>, "������������"`;

  it('vale até o primeiro byte que nenhum texto tem, no gdb', () => {
    const gdb = [String.raw`"\r"`, '"o"', '"oi��"', String.raw`"\r\rP\001"`, String.raw`"\r\r\r\r\r"`, String.raw`"M\r\r\r\r"`, String.raw`"Ma��\r\r\r\r"`, String.raw`"Mar�\r\r\r\r"`, String.raw`"Maria\r\r\r"`];
    assert.deepEqual(gdb.map((t) => texto(t + FIM)), ['"…"', '"o…"', '"oi…"', '"…"', '"…"', '"M…"', '"Ma…"', '"Mar…"', '"Maria…"']);
  });

  it('e no CodeLLDB, onde o enchimento do Windows por acaso forma uma letra', () => {
    const FIM = String.raw`\xab\xab\xab\xab\xee\xfe\xee\xfe"`;
    const lldb = [String.raw`"\r𭺫`, '"o𭺫', String.raw`"oi\xad\xba`, String.raw`"\r\xf0\xad\xba\r\xf0\xad\xbaP\U00000001`, String.raw`"Mar\xba\r\xf0\xad\xba\r𭺫`, String.raw`"Mari\r\xf0\xad\xba\r𭺫`, '"'];
    assert.deepEqual(lldb.map((t) => texto(t + FIM)), ['"…"', '"o…"', '"oi…"', '"…"', '"Mar…"', '"Mari…"', '"…"']);
    assert.equal(texto(String.raw`"\xee\xfe\xee\xfe\xee\xfe"`), '"…"', 'a memória devolvida');
    assert.equal(texto('"ÍÍÍÍÍÍÍÍýýýý"'), '"…"', 'o enchimento do Visual Studio');
  });

  it('o que é mesmo um texto continua inteiro', () => {
    const iguais = ['"ana"', '""', '"Jo�o"', '"cora��o"', '"maçã"', String.raw`"Jo\343o"`, String.raw`"cora\347\343o"`, String.raw`"1\272 lugar"`, String.raw`"a\tb\n"`, String.raw`"linha\r\n"`, String.raw`"\rcarregando"`, String.raw`"\033[31mvermelho\033[0m"`, String.raw`"\003\004\005\006"`, String.raw`"c:\\001"`, String.raw`"disse \"oi\""`];
    assert.deepEqual(iguais.map(texto), iguais);
    assert.equal(texto(String.raw`"Ol\303\241, Jo\303\243o"`), '"Olá, João"', 'o gdb sem idioma escreve cada byte');
  });

  it('a letra repetida aparece como no código, e não como o gdb resume', () => {
    assert.equal(texto("'-' <repeats 24 times>"), `"${'-'.repeat(24)}"`);
    assert.equal(texto(String.raw`"a, ", 'b' <repeats 20 times>, "c\n"`), String.raw`"a, ` + 'b'.repeat(20) + String.raw`c\n"`);
    assert.equal(texto(`'"' <repeats 11 times>, "a"...`), `"${'\\"'.repeat(11)}a…"`);
    assert.equal(cAdapter.formatElement({ name: 'p', type: 'char *', value: '0x404010 <nome> "ana"', variablesReference: 0 }), '"ana"', 'o ponteiro para uma global');
    assert.deepEqual(cAdapter.shape({ name: 's', type: 'std::string', value: "'-' <repeats 20 times>", variablesReference: 0 }), { kind: 'scalar', value: `"${'-'.repeat(20)}"` });
  });

  it('num campo, lê os bytes: o acento aparece, e a memória nova não', () => {
    const campo = (bytes: number[]) => cAdapter.fieldTextFromItems?.({ name: 'nome', type: 'char [20]', value: '[20]', variablesReference: 5 }, bytes.map((n, i) => ({ name: `[${i}]`, type: 'char', value: `${n > 127 ? n - 256 : n} '${n === 0 ? String.raw`\000` : n === 13 ? String.raw`\r` : n > 127 ? "�" : String.fromCharCode(n)}'`, variablesReference: 0 })));
    assert.equal(campo([...Buffer.from('João'), 0, 7, 7]), '"João"');
    assert.equal(campo([0x4a, 0x6f, 0xe3, 0x6f, 0]), String.raw`"Jo\xe3o"`, 'um byte solto continua dito como byte');
    assert.equal(campo([13, 0xf0, 0xad, 0xba, 13, 0xf0, 0xad, 0xba, 13, 0xf0, 0xad, 0xba]), '"…"');
    assert.equal(cAdapter.fieldText?.({ name: 'nome', type: 'char [20]', value: String.raw`"\r\360\255\272\r\360\255\272"`, variablesReference: 0 }), '"…"');
    assert.equal(cAdapter.fieldText?.({ name: 'nome', type: 'char [40]', value: String.raw`"a", 'b' <repeats 12 times>, '\000' <repeats 26 times>`, variablesReference: 0 }), `"a${'b'.repeat(12)}"`);
  });

  it('a cópia letra por letra conta cada letra, e o texto pronto não nasce de novo', async () => {
    const c = 'int main(void) {\n  char *s = malloc(4);\n  s[0] = \'o\';\n  s[1] = \'i\';\n  s[2] = \'\\0\';\n  s[0] = \'O\';\n  return 0;\n}\n';
    const at = (line: number, s: string): Stop => [[{ fn: 'main', line, vars: { s: ['char *', s] } }]];
    const said = await story(c, [at(2, '0x0'), at(3, `0xb63d60 "\\r"${FIM}`), at(4, `0xb63d60 "o"${FIM}`), at(5, `0xb63d60 "oi��"${FIM}`), at(6, '0xb63d60 "oi"'), at(7, '0xb63d60 "Oi"')]);
    assert.deepEqual(said, ['s foi criada valendo "…".', 's mudou de "…" para "o…".', 's mudou de "o…" para "oi…".', 's mudou de "oi…" para "oi".', "s[0] mudou de 'o' para 'O'."]);
  });
});
