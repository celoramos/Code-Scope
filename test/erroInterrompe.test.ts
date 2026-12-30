import * as assert from 'node:assert/strict';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Language } from '../src/model/messages';
import type { Snapshot } from '../src/model/snapshot';
import { stepOf, type Raw } from './debuggerFalso';

/*
 * Um erro que sai de uma função tira ela da pilha, e isso é igual a uma volta normal: o debugger só para no catch de
 * outra. As paradas daqui são as que o debugpy, o js-debug, o java-debug e o vsdbg fizeram em programas como estes.
 */

type On = [name: string, line: number, column?: number][];
interface Stop {
  /** A pilha, do topo para baixo. */
  on: On;
  vars?: Raw[];
  reason?: string;
  stepped?: boolean;
}

const DEBUGGERS: Record<string, [type: string, scope: string]> = { py: ['debugpy', 'Locals'], js: ['pwa-node', 'Local'], java: ['java', 'Local'], cs: ['coreclr', 'Locals'] };
/** Os quadros da biblioteca do Java e do C# vêm sem arquivo e na linha 0. */
const LIBRARY = /^(?:0x|ImmutableCollections|\[External Code\])/;

/** O que o painel diz em cada parada: as frases e, quando há, o cartão do erro. */
async function walk(ext: string, source: string, stops: Stop[], { language = 'pt' as Language, debugType = DEBUGGERS[ext][0] } = {}): Promise<string[][]> {
  const history = new History();
  const past: Snapshot[] = [];
  const said: string[][] = [];
  for (const { on, vars = [], reason = 'step', stepped = true } of stops) {
    const { snapshot } = await stepOf({
      type: debugType,
      file: `/a.${ext}`,
      source,
      line: on[0][1],
      frames: on.map(([name, line, column = 1]) => (LIBRARY.test(name) ? { name, line: 0, presentationHint: 'subtle' as const, source: undefined } : { name, line, column })),
      scopes: { [DEBUGGERS[ext][1]]: vars },
      past: [...past],
      reason,
      stepped,
    });
    history.push(snapshot);
    past.push(snapshot);
    const { explanation, error } = makeFrame(history.current()!, { ...DEFAULT_FRAME_OPTIONS, language });
    said.push([...explanation, ...(error ? [error.title, ...error.sentences] : [])]);
  }
  return said;
}
const last = async (...args: Parameters<typeof walk>) => (await walk(...args)).at(-1);

describe('Python: o erro que sai de uma função', () => {
  const PY = `def ler(t):
    return int(t)

def somar(textos):
    return ler(textos[0])

def conferir(n):
    if n < 0:
        raise ValueError("negativo")
    return n

def guardar(n):
    try:
        conferir(n)
    finally:
        print("fim")

def main():
    try:
        somar(["x"])
    except KeyError:
        print("chave")
    except ValueError as e:
        print("ruim:", e)
    try:
        guardar(-1)
    except ValueError:
        print("de novo")

main()
`;
  const e: Raw = { name: 'e', type: 'ValueError', value: "ValueError('ruim')", kids: [] };
  const MAIN = (line: number): On => [['main', line], ['<module>', 30]];

  it('conta quem ele interrompeu, e o except que confere, um por um', async () => {
    const said = await walk('py', PY, [
      { on: MAIN(20) },
      { on: [['somar', 5], ...MAIN(20)] },
      { on: [['ler', 2], ['somar', 5], ...MAIN(20)], vars: [{ name: 't', value: "'x'", type: 'str' }] },
      { on: MAIN(21) },
      { on: MAIN(23) },
      { on: MAIN(24), vars: [e] },
    ]);
    assert.deepEqual(said.slice(3), [
      ['A linha 2 deu erro e interrompeu a função ler antes do fim.', 'somar esperava por ela e foi interrompida junto.', 'O erro chegou à função main, e agora o except da linha 21 confere se trata esse tipo de erro.'],
      ['O except da linha 21 não trata esse tipo de erro. Agora quem confere é o da linha 23.'],
      ['Erro tratado: ValueError', 'A linha 2, na função ler, deu erro, e o programa pulou direto para o except da função main: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.'],
    ]);
  });

  it('no finally, o erro ainda não parou: ele segue, com a linha em que começou', async () => {
    const said = await walk('py', PY, [
      { on: MAIN(26) },
      { on: [['guardar', 14], ...MAIN(26)] },
      { on: [['conferir', 9], ['guardar', 14], ...MAIN(26)] },
      { on: [['guardar', 16], ...MAIN(26)] },
      { on: MAIN(27) },
      { on: MAIN(28) },
    ]);
    assert.deepEqual(said.slice(3), [
      ['A linha 9 deu erro e interrompeu a função conferir antes do fim.', 'O erro chegou à função guardar: o finally roda antes de ele seguir adiante.'],
      ['O erro da linha 9 interrompeu também a função guardar.', 'O erro chegou à função main, e agora o except da linha 27 confere se trata esse tipo de erro.'],
      ['O except vai tratar o erro: o programa continua por ele.'],
    ]);
  });

  it('nos dois idiomas', async () => {
    const said = await walk('py', PY, [{ on: [['ler', 2], ['somar', 5], ...MAIN(20)] }, { on: MAIN(21) }, { on: MAIN(23) }, { on: MAIN(24), vars: [e] }], { language: 'en' });
    assert.deepEqual(said.slice(1), [
      ['Line 2 raised an error and interrupted the function ler before its end.', 'somar was waiting for it and was interrupted too.', 'The error reached the function main, and now the except on line 21 checks whether it handles this kind of error.'],
      ['The except on line 21 does not handle this kind of error. Now the one on line 23 checks.'],
      ['Handled error: ValueError', 'Line 2, in the function ler, raised an error, and the program jumped straight to the except of the function main: the rest of the try did not run. The error is stored in e, and the program goes on.'],
    ]);
  });

  it('na mesma função: a linha do try não terminou, e é ela que o cartão cita', async () => {
    const code = 'numero = 0\ntry:\n    numero = int("x")\n    print(numero)\nexcept ValueError as e:\n    numero = -1\n';
    const zero: Raw = { name: 'numero', value: '0', type: 'int' };
    const said = await walk('py', code, [{ on: [['<module>', 3]], vars: [zero] }, { on: [['<module>', 5]], vars: [zero] }, { on: [['<module>', 6]], vars: [zero, e] }]);
    assert.deepEqual(said.slice(1), [
      ['A linha 3 deu erro, e o resto do try não rodou. Agora o except da linha 5 confere se trata esse tipo de erro.'],
      ['Erro tratado: ValueError', 'A linha 3 deu erro, e o programa pulou direto para o except: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.'],
    ]);
  });

  it('a volta normal continua sendo uma volta', async () => {
    assert.deepEqual(await last('py', PY, [{ on: [['conferir', 10], ['guardar', 14], ...MAIN(26)] }, { on: [['guardar', 14], ...MAIN(26)] }]), ['conferir terminou. A chamada de guardar continua de onde parou.']);
    // O finally roda também sem erro nenhum.
    const quieta = await last('py', PY, [{ on: [['guardar', 14], ...MAIN(26)] }, { on: [['guardar', 16], ...MAIN(26)] }]);
    assert.ok(!/erro/i.test(quieta?.join(' ') ?? ''), quieta?.join(' '));
  });

  it('função que a biblioteca chamou: só o raise diz que foi ela quem falhou', async () => {
    const code = 'import json\ndef gancho(d):\n    if "b" in d:\n        raise ValueError("b")\n    return d\ntry:\n    json.loads(texto, object_hook=gancho)\nexcept ValueError:\n    print("json")\n';
    // O texto acabava errado: o gancho voltou, e quem lançou o erro foi o json.
    assert.deepEqual(await last('py', code, [{ on: [['gancho', 5], ['<module>', 7]] }, { on: [['<module>', 8]] }]), [
      'gancho terminou ou foi interrompida pelo erro.',
      'O erro chegou a quem chamou, e agora o except da linha 8 confere se trata esse tipo de erro.',
    ]);
    // O (return) é o da chamada de antes, e ela não devolveu nada agora.
    const antes: Raw = { name: '(return) gancho', value: '3', type: 'int' };
    assert.deepEqual(await last('py', code, [{ on: [['gancho', 4], ['<module>', 7]] }, { on: [['<module>', 8]], vars: [antes] }]), [
      'A linha 4 deu erro e interrompeu a função gancho antes do fim.',
      'O erro chegou a quem chamou, e agora o except da linha 8 confere se trata esse tipo de erro.',
    ]);
  });

  it('o valor da chamada de antes, que o debugpy continua listando, não é contado dentro do except', async () => {
    const code = 'def chave(x):\n    if x == 2:\n        raise ValueError("chave")\n    return x\ntry:\n    v = sorted([3, 2, 1], key=chave)\nexcept ValueError:\n    print("sorted")\nprint("fim")\n';
    const antes: Raw = { name: '(return) chave', value: '3', type: 'int' };
    const said = await walk('py', code, [
      { on: [['chave', 4], ['<module>', 6]], vars: [{ name: 'x', value: '3', type: 'int' }] },
      { on: [['<module>', 6]], vars: [antes] },
      { on: [['chave', 3], ['<module>', 6]], vars: [{ name: 'x', value: '2', type: 'int' }] },
      { on: [['<module>', 7]], vars: [antes] },
      { on: [['<module>', 8]], vars: [antes] },
      { on: [['<module>', 9]], vars: [antes] },
    ]);
    assert.deepEqual(said[1], ['chave terminou e devolveu 3. Quem chamou continua de onde parou.']);
    assert.deepEqual(said.slice(3), [
      ['A linha 3 deu erro e interrompeu a função chave antes do fim.', 'O erro chegou a quem chamou, e agora o except da linha 7 confere se trata esse tipo de erro.'],
      ['O except vai tratar o erro: o programa continua por ele.'],
      ['A linha escreveu na tela. Nenhuma variável mudou.'],
    ]);
  });

  it('a linha do with, onde o que ele abriu é fechado, não é a que deu erro', async () => {
    const code = 'def numero(t):\n    return int(t)\ndef le(t):\n    with open("a.txt") as f:\n        numero(t)\ntry:\n    le("x")\nexcept ValueError as e:\n    print("with")\n';
    const said = await walk('py', code, [
      { on: [['numero', 2], ['le', 5], ['<module>', 7]] },
      { on: [['le', 4], ['<module>', 7]] },
      { on: [['<module>', 8]] },
      { on: [['<module>', 9]], vars: [e] },
    ]);
    assert.deepEqual(said.slice(1), [
      ['A linha 2 deu erro e interrompeu a função numero antes do fim.', 'O erro chegou à função le: o with fecha o que abriu antes de ele seguir adiante.'],
      ['O erro da linha 2 interrompeu também a função le.', 'O erro chegou a quem chamou, e agora o except da linha 8 confere se trata esse tipo de erro.'],
      ['Erro tratado: ValueError', 'A linha 2, na função numero, deu erro, e o programa pulou direto para o except: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.'],
    ]);
  });

  it('com o F5 no meio, a linha que deu erro não foi vista', async () => {
    const said = await walk('py', PY, [{ on: [['ler', 2], ['somar', 5], ...MAIN(20)] }, { on: MAIN(24), vars: [e], reason: 'breakpoint', stepped: false }]);
    assert.deepEqual(said[1], [
      'ler e somar terminaram ou foram interrompidas pelo erro.',
      'Erro tratado: ValueError',
      'Um erro fez o programa pular direto para o except da função main: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.',
    ]);
  });

  it('erro que ninguém tratou: o return da linha não chegou a encerrar a função', async () => {
    const said = await walk('py', PY, [{ on: [['ler', 2], ['somar', 5], ...MAIN(20)] }, { on: [['ler', 2], ['somar', 5], ...MAIN(20)], reason: 'exception', vars: [{ name: '(return) ler', value: 'None', type: 'NoneType' }] }]);
    assert.ok(!said[1].some((s) => /return encerra/.test(s)), said[1].join(' '));
  });
});

describe('JavaScript: o erro que sai de uma função', () => {
  const JS = `function acha(t) {
  return t.fim.length;
}
function nada() {
  console.log('nada');
}
function mostra(n) { console.log(n); }
function confere(n) {
  if (n < 0) throw new Error('negativo');
  return n;
}
function soma(n) {
  return 1 + confere(n);
}
function main() {
  try {
    acha('x');
  } catch (e) {
    console.log('valor');
  }
  try {
    nada().campo;
  } catch (e) {
    console.log('depois');
  }
  try { confere(-2); } catch { console.log('na mesma linha'); }
  soma(-1);
}
main();
`;
  const error = (type: string, message: string): Raw => ({ name: 'e', type, value: `${type}: ${message}\n    at acha (/a.js:2:16)`, kids: [] });
  const volta = (value: string): Raw => ({ name: 'Return value', value, type: value === 'undefined' ? value : 'number', evaluateName: '$returnValue' });
  const MAIN = (line: number, column = 5): On => [['global.main', line, column], ['<anonymous>', 29, 1]];

  it('conta quem ele interrompeu e quem o tratou, com o cartão já nesta parada', async () => {
    assert.deepEqual(await last('js', JS, [{ on: [['global.acha', 2, 3], ...MAIN(17)] }, { on: MAIN(19), vars: [error('TypeError', "Cannot read properties of undefined (reading 'length')")] }]), [
      'A linha 2 deu erro e interrompeu a função acha antes do fim.',
      'Erro tratado: TypeError',
      'A linha 2, na função acha, deu erro, e o programa pulou direto para o catch da função main: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.',
      'O programa tentou usar um valor vazio (null, undefined, None ou nil) como se fosse um objeto: não dá para ler campos nem chamar métodos de algo que não existe.',
    ]);
  });

  it('a função que voltou, e o erro no resto da linha de quem chamou', async () => {
    assert.deepEqual(await last('js', JS, [{ on: [['global.nada', 6, 1], ...MAIN(22)], vars: [volta('undefined')] }, { on: MAIN(24), vars: [error('Error', 'outro')] }]), [
      'nada terminou. A chamada de main continua de onde parou.',
      'Erro tratado: Error',
      'A linha 22 deu erro, e o programa pulou direto para o catch: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.',
    ]);
  });

  it('try e catch na mesma linha, sem nome para o erro', async () => {
    const [chama, trata] = [JS.split('\n')[25].indexOf('confere') + 1, JS.split('\n')[25].indexOf('console') + 1];
    assert.deepEqual(await last('js', JS, [{ on: [['global.confere', 9, 14], ...MAIN(26, chama)] }, { on: MAIN(26, trata) }]), [
      'A linha 9 deu erro e interrompeu a função confere antes do fim.',
      'O catch da função main vai tratar o erro: o programa continua por ele.',
    ]);
  });

  it('no throw, o js-debug perde o passo e só para no próximo breakpoint', async () => {
    const said = await last('js', JS, [{ on: [['global.confere', 9, 14], ['global.soma', 13, 14], ...MAIN(27, 3)] }, { on: [['global.outra', 5, 3], ['<anonymous>', 29, 1]], reason: 'breakpoint' }]);
    assert.deepEqual(said?.slice(0, 2), ['A linha 9 deu erro e interrompeu a função confere antes do fim.', 'soma e main esperavam por ela e foram interrompidas junto.']);
  });

  it('o passo perdido que não foi num throw não diz nada do erro', async () => {
    // O F11 no console.log correu até o catch: a mostra voltou, e quem falhou foi outra chamada.
    const said = await last('js', JS, [{ on: [['global.mostra', 7, 22], ...MAIN(17)] }, { on: MAIN(19), vars: [error('Error', 'negativo')], reason: 'breakpoint' }]);
    assert.equal(said?.[0], 'mostra terminou ou foi interrompida pelo erro.');
    assert.ok(!said?.some((s) => /linha \d+/.test(s)), said?.join(' '));
  });

  it('outro debugger de JavaScript pode não parar na volta da função', async () => {
    const said = await last('js', JS, [{ on: [['global.acha', 2, 3], ...MAIN(17)] }, { on: MAIN(19), vars: [error('Error', 'x')] }], { debugType: 'bun' });
    assert.equal(said?.[0], 'acha terminou ou foi interrompida pelo erro.');
  });
});

describe('Java: o erro que sai de uma função', () => {
  const JAVA = `public class A {
    static int ler(String t) {
        return Integer.parseInt(t);
    }
    static int tamanho(String t) {
        return t.length();
    }
    static void mostra(String t) {
        System.out.println(tamanho(t));
    }
    static int conferir(int n) {
        if (n < 0) {
            throw new IllegalArgumentException("negativo");
        }
        return n;
    }
    static void quieta(int n) {
        System.out.println(n);
    }
    static void nada() { System.out.println("nada"); }
    public static void main(String[] args) {
        try {
            ler("x");
        } catch (NumberFormatException e) {
            System.out.println("numero");
        }
        try {
            mostra(null);
            conferir(-1);
        } catch (IllegalArgumentException e) {
            System.out.println("argumento");
        } finally {
            System.out.println("sempre");
        }
        try {
            quieta(1);
            nada();
        } catch (IllegalStateException e) {
            System.out.println("nunca");
        }
        List.of(3, 2).forEach(x -> System.out.println(10 / x));
        try {
            List.of(3, 0).forEach(x -> System.out.println(10 / x));
        } catch (ArithmeticException e) {
            System.out.println("zero");
        }
    }
}
`;
  const error = (type: string, message: string): Raw => ({ name: 'e', type, value: `${type}@17`, kids: [{ name: 'detailMessage', value: `"${message}"`, type: 'String' }] });
  const MAIN = (line: number): On => [['A.main(String[])', line]];

  it('erro de dentro do Java: direto para o corpo do catch', async () => {
    assert.deepEqual(await last('java', JAVA, [{ on: [['A.ler(String)', 3], ...MAIN(23)] }, { on: MAIN(25), vars: [error('NumberFormatException', 'x')] }]), [
      'A linha 3 deu erro e interrompeu a função ler antes do fim.',
      'Erro tratado: NumberFormatException',
      'A linha 3, na função ler, deu erro, e o programa pulou direto para o catch da função main: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.',
      'Um texto que não é número foi convertido para número.',
    ]);
  });

  it('erro do código do aluno: a parada é na linha do catch, e o e só aparece na seguinte', async () => {
    const said = await walk('java', JAVA, [{ on: [['A.conferir(int)', 13], ...MAIN(29)] }, { on: MAIN(30) }, { on: MAIN(31), vars: [error('IllegalArgumentException', 'negativo')] }]);
    assert.deepEqual(said.slice(1), [
      ['A linha 13 deu erro e interrompeu a função conferir antes do fim.', 'O catch da função main vai tratar o erro: o programa continua por ele.'],
      ['Erro tratado: IllegalArgumentException', 'A linha 13, na função conferir, deu erro, e o programa pulou direto para o catch da função main: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.'],
    ]);
    const nulo = await last('java', JAVA, [{ on: [['A.tamanho(String)', 6], ['A.mostra(String)', 9], ...MAIN(28)] }, { on: MAIN(30) }]);
    assert.deepEqual(nulo, ['A linha 6 deu erro e interrompeu a função tamanho antes do fim.', 'mostra esperava por ela e foi interrompida junto.', 'O catch da função main vai tratar o erro: o programa continua por ele.']);
  });

  it('a linha do catch também é uma parada quando não houve erro nenhum', async () => {
    assert.deepEqual(await last('java', JAVA, [{ on: [['A.nada()', 20], ...MAIN(37)] }, { on: MAIN(38) }]), ['nada terminou. A chamada de main continua de onde parou.']);
    assert.deepEqual(await last('java', JAVA, [{ on: [['A.quieta(int)', 19], ...MAIN(36)] }, { on: MAIN(37) }]), ['quieta terminou. A chamada de main continua de onde parou.']);
    // Depois do catch vem o finally, com o erro já tratado.
    const said = await walk('java', JAVA, [{ on: [['A.conferir(int)', 13], ...MAIN(29)] }, { on: MAIN(30) }, { on: MAIN(31), vars: [error('IllegalArgumentException', 'negativo')] }, { on: MAIN(32) }, { on: MAIN(33) }]);
    assert.ok(!said.slice(3).flat().some((s) => /erro/i.test(s)), said.slice(3).flat().join(' '));
  });

  it('na mesma função, o cartão cita a linha que falhou, e não a do catch', async () => {
    const code = 'class B {\n    static void f(String s) {\n        try {\n            s.length();\n            nada();\n        } catch (NullPointerException e) {\n            System.out.println("nulo");\n        }\n    }\n}\n';
    const said = await walk('java', code, [{ on: [['B.f(String)', 4]] }, { on: [['B.f(String)', 6]] }, { on: [['B.f(String)', 7]], vars: [error('NullPointerException', 'nulo')] }]);
    assert.match(said[2][1], /^A linha 4 deu erro, e o programa pulou direto para o catch/);
  });

  it('lambda que o forEach chamou: o painel não sabe se foi ela', async () => {
    const said = await last('java', JAVA, [{ on: [['A.lambda$1(Integer)', 43], ['0x0000000801000000.accept(Object)', 1], ['ImmutableCollections$List12<E>(Iterable<T>).forEach(Consumer<T>)', 75], ...MAIN(43)] }, { on: MAIN(45), vars: [error('ArithmeticException', '/ by zero')] }]);
    assert.equal(said?.[0], 'A função sem nome terminou ou foi interrompida pelo erro.');
    assert.match(said?.at(-2) ?? '', /^A linha 43 deu erro, e o programa pulou/);
  });
});

describe('C#: o erro que sai de uma função', () => {
  const CS = `using System;

class Program {
    static int Tamanho(string t) => t.Length;

    static int Ler(string texto)
    {
        int valor = int.Parse(texto);
        return valor;
    }

    static void Guardar(string t)
    {
        try
        {
            Ler(t);
        }
        finally
        {
            Console.WriteLine("fim");
        }
    }

    static void Main() {
        try {
            Guardar("x");
            Tamanho(null);
        } catch (FormatException e) {
            Console.WriteLine("ruim");
        }
    }
}
`;
  const thrown = (message: string): Raw => ({ name: '$exception [FormatException]', evaluateName: '$exception', type: 'System.FormatException', value: `{System.FormatException: ${message}\n   at Program.Ler(String texto)}`, kids: [] });
  const vazio: Raw = { name: 'e [FormatException]', evaluateName: 'e', type: 'System.FormatException', value: 'null' };
  const f = (text: string, line: number, column: number): On[0] => [`A.dll!Program.${text} Line ${line}`, line, column];

  it('o finally roda no caminho, e o catch cita a linha em que o erro começou', async () => {
    const said = await walk('cs', CS, [
      { on: [f('Ler(string texto)', 8, 9), f('Guardar(string t)', 16, 13), f('Main()', 26, 13)] },
      { on: [f('Guardar(string t)', 19, 9), f('Main()', 26, 13)], vars: [thrown('ruim')] },
      { on: [f('Guardar(string t)', 20, 13), f('Main()', 26, 13)], vars: [thrown('ruim')] },
      { on: [f('Guardar(string t)', 21, 9), f('Main()', 26, 13)], vars: [thrown('ruim')] },
      { on: [f('Main()', 28, 11)], vars: [thrown('ruim'), vazio] },
      { on: [f('Main()', 28, 37)], vars: [thrown('ruim'), { ...vazio, value: thrown('ruim').value, kids: [] }] },
    ]);
    assert.deepEqual(said[1], ['A linha 8 deu erro e interrompeu a função Ler antes do fim.', 'O erro chegou à função Guardar: o finally roda antes de ele seguir adiante.']);
    assert.ok(!said.slice(2, 4).flat().some((s) => /erro/i.test(s)), said.slice(2, 4).flat().join(' '));
    assert.deepEqual(said[4], [
      'O erro da linha 8 interrompeu também a função Guardar.',
      'Erro tratado: FormatException',
      'A linha 8, na função Ler, deu erro, e o programa pulou direto para o catch da função Main: o resto do try não rodou. O erro ficou guardado em e, e o programa continua.',
      'Um texto que não é número foi convertido para número.',
    ]);
    assert.ok(!said[5].some((s) => /erro/i.test(s)), said[5].join(' '));
  });

  it('o when roda por cima de quem falhou, numa chamada inventada: não é recursão', async () => {
    const code = 'class Program {\n    static void Main() {\n        try {\n            Abrir();\n        }\n        catch (IOException) when (soma > 100) {\n            Console.WriteLine("nunca");\n        }\n        catch (IOException ruim) when (ruim.Message == "fechado") {\n            Console.WriteLine("fechado");\n        }\n    }\n    static void Abrir() {\n        try {\n            throw new IOException("fechado");\n        }\n        finally {\n            Console.WriteLine("limpa");\n        }\n    }\n}\n';
    const [erro, embaixo]: [Raw, On] = [thrown('fechado'), [['[External Code]', 0], f('Abrir()', 15, 13), f('Main()', 4, 13)]];
    // Durante o when, as variáveis na tela são as de Main; no finally, as de Abrir: nenhuma saiu de escopo.
    const soma: Raw = { name: 'soma [int]', evaluateName: 'soma', type: 'int', value: '7' };
    const said = await walk('cs', code, [
      { on: [f('Main()', 4, 13)], vars: [soma] },
      { on: [f('Main()', 6, 29), ...embaixo], vars: [erro, soma] },
      { on: [f('Main()', 9, 34), ...embaixo], vars: [erro, soma] },
      { on: [f('Abrir()', 17, 17), f('Main()', 4, 13)], vars: [erro] },
      { on: [f('Main()', 9, 67)], vars: [erro, soma, { name: 'ruim [IOException]', evaluateName: 'ruim', type: 'System.FormatException', value: erro.value, kids: [] }] },
    ]);
    assert.deepEqual(said.slice(1, 4), [
      ['O programa entrou na função Abrir. Quem chamou fica esperando ela terminar.', 'A linha 15, na função Abrir, deu erro, e o resto do try não rodou. Agora o catch da linha 6 confere se trata esse tipo de erro.'],
      ['O catch da linha 6 não trata esse tipo de erro. Agora quem confere é o da linha 9.'],
      ['O finally roda antes de o erro seguir adiante.'],
    ]);
    assert.equal(said[4][0], 'A linha 15 deu erro e interrompeu a função Abrir antes do fim.');
    assert.match(said[4][2], /^A linha 15, na função Abrir, deu erro, e o programa pulou direto para o catch da função Main:/);
    // Com o F5, o painel não viu o caminho, mas a função também é outra.
    const direto = await walk('cs', code, [
      { on: [f('Main()', 4, 13)], vars: [soma] },
      { on: [f('Main()', 6, 29), ...embaixo], vars: [erro, soma] },
      { on: [f('Abrir()', 18, 13), f('Main()', 4, 13)], vars: [erro], reason: 'breakpoint', stepped: false },
    ]);
    assert.ok(direto[2].length > 0);
    assert.ok(!/escopo/.test(direto[2].join(' ')), direto[2].join(' '));
  });

  it('a função de uma expressão só (=>) também', async () => {
    const said = await last('cs', CS, [{ on: [f('Tamanho(string t)', 4, 37), f('Main()', 27, 13)] }, { on: [f('Main()', 28, 11)], vars: [thrown('nulo'), vazio] }]);
    assert.equal(said?.[0], 'A linha 4 deu erro e interrompeu a função Tamanho antes do fim.');
  });
});
