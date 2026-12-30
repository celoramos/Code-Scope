import * as assert from 'node:assert/strict';
import { DEFAULT_FRAME_OPTIONS, makeFrame, type Frame } from '../src/model/frame';
import { History } from '../src/model/history';
import { seen, snapshotOf, type Raw } from './debuggerFalso';

/*
 * O que cada variável do Java guarda. O java-debug manda Integer, Double e Character como objetos ("Integer@41"), com o
 * valor num filho sem nome, e a entrada do Map como 'HashMap$Node@60 "sol":"1"'. Os textos foram copiados dele.
 */

const CODE = `import java.util.*;

public class Comum {
    static class Node { int valor; Node next; }

    static Integer maior(List<Integer> lista) {
        Integer melhor = null;
        for (Integer n : lista) {
            if (melhor == null || n > melhor) {
                melhor = n;
            }
        }
        return melhor;
    }

    static int dobro(Integer n) {
        return n * 2;
    }

    public static void main(String[] args) {
        Double media = null;
        media = 7.5;
        Character letra = 'a';
        letra = 'b';
        Boolean ok = true;
        Long grande = 5L;
        grande = grande + 1;
        Object o = new Object();
        o = 5;
        o = "texto";
        Scanner sc = null;
        sc = new Scanner(System.in);
        sc.nextLine();
        sc = null;
        Runnable run = () -> {};
        Thread t = new Thread(run);
        int d = dobro(4);
    }
}
`;

let ids = 40;
const raw = (name: string, value: string, type: string, kids?: Raw[]): Raw => ({ name, value, type, evaluateName: name, ...(kids ? { kids } : {}) });
/** Integer@41, com o filho sem nome 'Integer@41 "7"'. */
const box = (name: string, type: string, text: string, id = ids++): Raw => raw(name, `${type}@${id}`, type, [{ name: '', value: `${type}@${id} "${text}"`, evaluateName: name }]);
const nulo = (name: string) => raw(name, 'null', 'null');
const lazy = (name: string, type: string, text: string) => box(name, type, text);

type Stop = [line: number, vars: Raw[], call?: string, below?: { name: string; line: number; vars?: Raw[] }[]];

async function walk(stops: Stop[], source = CODE): Promise<Frame[]> {
  const history = new History();
  const frames: Frame[] = [];
  for (const [line, vars, call = 'Comum.main(String[])', below = []] of stops) {
    history.push(
      await snapshotOf({
        type: 'java',
        file: '/Comum.java',
        source,
        line,
        frames: [{ name: call, line }, ...below.map((b) => ({ name: b.name, line: b.line }))],
        scopes: { Local: vars },
        below: below.map((b) => ({ Local: b.vars ?? [] })),
        previous: history.current()?.snapshot,
        past: history.current()?.past,
        reason: 'step',
        stepped: true,
      }),
    );
    frames.push(makeFrame(history.current()!, DEFAULT_FRAME_OPTIONS));
  }
  return frames;
}
const story = async (stops: Stop[], source?: string) => (await walk(stops, source)).slice(1).map((f) => f.explanation.join(' '));
const values = (f: Frame) => Object.fromEntries([...f.snapshot.pointers.map((p) => [p.name, String(p.value)]), ...(f.snapshot.scalars ?? []).map((v) => [v.name, v.value])]);

describe('Java: Integer, Double, Character e Boolean são valores', () => {
  it('a variável local mostra o que está dentro dela', async () => {
    const all = [box('m', 'Integer', '9'), box('media', 'Double', '7.5'), box('letra', 'Character', 'b'), box('ok', 'Boolean', 'true'), box('grande', 'Long', '6'), box('f', 'Float', '0.5'), box('b', 'Byte', '-3'), box('aspa', 'Character', "'")];
    assert.deepEqual(values((await walk([[27, all]]))[0]), { m: '9', grande: '6', b: '-3', media: '7.5', letra: "'b'", ok: 'true', f: '0.5', aspa: "'''" });
  });

  it('o campo value, dos java-debug que não resumem o objeto', async () => {
    const antigo = [raw('m', 'Integer@41', 'Integer', [raw('value', '9', 'int')]), raw('media', 'Double@42', 'Double', [raw('value', '7,500000', 'double')]), raw('letra', 'Character@43', 'Character', [raw('value', 'b', 'char')])];
    assert.deepEqual(values((await walk([[27, antigo]]))[0]), { m: '9', media: '7.5', letra: "'b'" });
  });

  it('null e depois um valor: a variável é a mesma, e a do for aparece a cada volta', async () => {
    const lista = raw('lista', 'ArrayList@11 size=2', 'ArrayList', [box('0', 'Integer', '4', 29), box('1', 'Integer', '9', 30)]);
    const main = [{ name: 'Comum.main(String[])', line: 21 }];
    const at = (line: number, ...vars: Raw[]): Stop => [line, [lista, ...vars], 'Comum.maior(List)', main];
    assert.deepEqual(
      (await story([at(7), at(8, nulo('melhor')), at(9, nulo('melhor'), box('n', 'Integer', '4', 29)), at(10, nulo('melhor'), box('n', 'Integer', '4', 29)), at(8, box('melhor', 'Integer', '4', 29)), at(9, box('melhor', 'Integer', '4', 29), box('n', 'Integer', '9', 30))])).map((s) => s.split('. ')[0]),
      ['melhor foi criada valendo null.', 'n foi criada valendo 4', 'A condição da linha 9 foi verdadeira: o programa entrou no if.', 'melhor mudou de null para 4', 'n foi criada valendo 9'],
    );
  });

  it('Double, Character, Boolean e Long mudam como as outras', async () => {
    assert.deepEqual(
      await story([
        [21, []],
        [22, [nulo('media')]],
        [23, [box('media', 'Double', '7.5')]],
        [24, [box('media', 'Double', '7.5'), box('letra', 'Character', 'a')]],
        [25, [box('media', 'Double', '7.5'), box('letra', 'Character', 'b')]],
        [26, [box('media', 'Double', '7.5'), box('letra', 'Character', 'b'), box('ok', 'Boolean', 'true')]],
      ]),
      ['media foi criada valendo null.', 'media mudou de null para 7.5.', "letra foi criada valendo 'a'.", "letra mudou de 'a' para 'b'.", 'ok foi criada valendo true.'],
    );
  });

  it('o parâmetro aparece na entrada da função, e a chamada de baixo mostra o dela', async () => {
    const frames = await walk([
      [37, [box('x', 'Integer', '4')]],
      [17, [box('n', 'Integer', '4')], 'Comum.dobro(Integer)', [{ name: 'Comum.main(String[])', line: 37, vars: [box('x', 'Integer', '4')] }]],
    ]);
    assert.equal(frames[1].explanation[0], 'O programa entrou na função dobro, com n = 4. Quem chamou fica esperando ela terminar.');
    assert.deepEqual(frames[1].snapshot.calls?.map((c) => [c.name, c.vars]), [['main', [{ name: 'x', value: '4' }]], ['dobro', [{ name: 'n', value: '4' }]]]);
  });

  it('o static, que o java-debug só dá quando perguntam, já vem com o texto junto', async () => {
    const source = CODE.replace('static int dobro(Integer n) {', 'static Integer total = 0;\n    static Boolean pronto = false;\n    static Character letra = null;\n\n    static int dobro(Integer n) {\n        if (pronto) total += n;\n        letra = 97;');
    const at = (total: string, pronto: string, letra: Raw) => snapshotOf({ type: 'java', file: '/Comum.java', source, line: 21, frames: [{ name: 'Comum.dobro(Integer)', line: 21 }], scopes: { Local: [box('n', 'Integer', '4')] }, evaluate: { total: { ...box('', 'Integer', total), value: `Integer@17 "${total}"` }, pronto: { ...box('', 'Boolean', pronto), value: `Boolean@18 "${pronto}"` }, letra } });
    assert.deepEqual(seen(await at('0', 'false', nulo(''))), { n: 4, total: 0, pronto: 'false', letra: null });
    assert.deepEqual(seen(await at('7', 'true', { ...box('', 'Character', 'a'), value: 'Character@19 "a"' })), { n: 4, total: 7, pronto: 'true', letra: "'a'" });
  });

  it('a mesma variável com um número e depois um texto', async () => {
    const o = raw('o', 'Object@54', 'Object', [{ name: 'Class has no fields', value: '' }]);
    assert.deepEqual(await story([[28, []], [29, [o]], [30, [box('o', 'Integer', '5')]], [31, [raw('o', '"texto"', 'String', [raw('hash', '0', 'int')])]]]), ['o foi criada valendo Object {…}.', 'o mudou de Object {…} para 5.', 'o mudou de 5 para "texto".']);
  });
});

const text = (name: string, value: string) => raw(name, `"${value}"`, 'String', [raw('hash', '0', 'int')]);
/** 'HashMap$Node@60 "sol":"1"', com a chave e o valor de verdade um nível abaixo. */
const entry = (name: string, sides: string, key: Raw, value: Raw, type = 'HashMap$Node'): Raw => raw(name, `${type}@${ids++} ${sides}`, type, [{ ...key, name: 'key' }, { ...value, name: 'value' }]);
const map = (name: string, ...entries: Raw[]): Raw => ({ ...raw(name, `HashMap@${ids++} size=${entries.length}`, 'HashMap', entries.map((e, i) => ({ ...e, name: String(i) }))), indexedVariables: entries.length });
const list = (name: string, ...items: Raw[]): Raw => ({ ...raw(name, `ArrayList@${ids++} size=${items.length}`, 'ArrayList', items.map((e, i) => ({ ...e, name: String(i) }))), indexedVariables: items.length });
const no = (name: string, valor: string) => raw(name, `Comum$Node@${ids++}`, 'Comum$Node', [raw('valor', valor, 'int'), nulo('next')]);

describe('Java: o que há dentro do Map', () => {
  const entries = async (...e: Raw[]) => (await walk([[27, [map('m', ...e)]]]))[0].snapshot.maps?.[0].entries;

  it('objeto de uma classe sem toString não é null', async () => {
    assert.deepEqual(await entries(entry('0', '"1":null', box('', 'Integer', '1'), no('', '7')), entry('1', '"2":null', box('', 'Integer', '2'), nulo(''))), [
      { key: '1', value: 'Node' },
      { key: '2', value: 'null' },
    ]);
  });

  it('a chave aparece como no código: letra, número e texto', async () => {
    assert.deepEqual(await entries(entry('0', '"a":"1"', box('', 'Character', 'a'), box('', 'Integer', '1')), entry('1', '"b":"2"', box('', 'Character', 'b'), box('', 'Integer', '2'))), [
      { key: "'a'", value: '1' },
      { key: "'b'", value: '2' },
    ]);
    assert.deepEqual(await entries(entry('0', '"40000":"40"', text('', '40000'), text('', '40')), entry('1', '"41000":"41"', text('', '41000'), text('', '41'))), [
      { key: '"40000"', value: '"40"' },
      { key: '"41000"', value: '"41"' },
    ]);
    assert.deepEqual(await entries(entry('0', '"ana":"7.5"', text('', 'ana'), box('', 'Double', '7.5'))), [{ key: '"ana"', value: '7.5' }]);
  });

  it('o objeto com toString vem sem aspas, e a chave que é objeto diz o que guarda', async () => {
    const ponto = raw('', 'Comum$Ponto@90', 'Comum$Ponto', [raw('x', '1', 'int'), raw('y', '2', 'int')]);
    assert.deepEqual(await entries(entry('0', '"1":"Ponto[x=1, y=2]"', box('', 'Integer', '1'), ponto)), [{ key: '1', value: 'Ponto[x=1, y=2]' }]);
    assert.deepEqual(await entries(entry('0', 'null:"1"', ponto, box('', 'Integer', '1'))), [{ key: 'Ponto {x: 1, y: 2}', value: '1' }]);
  });

  it('Map dentro de Map mostra as entradas, e a lista continua aberta', async () => {
    const dentro = map('', entry('0', '"B":"4"', text('', 'B'), box('', 'Integer', '4')), entry('1', '"C":"2"', text('', 'C'), box('', 'Integer', '2')));
    assert.deepEqual(await entries(entry('0', `"A":${dentro.value.split(' ')[0]}`, text('', 'A'), dentro)), [{ key: '"A"', value: '{"B": 4, "C": 2}' }]);
    const vizinhas = list('', text('', 'B'), text('', 'C'));
    assert.deepEqual(await entries(entry('0', `"A":${vizinhas.value.split(' ')[0]}`, text('', 'A'), vizinhas)), [{ key: '"A"', value: '["B", "C"]', items: ['"B"', '"C"'] }]);
  });

  it('o IntelliJ manda a classe do objeto, e o painel mostra só o nome dela', async () => {
    assert.deepEqual(await entries(entry('0', '"1":Comum$Node@30', { name: '', value: '1', type: 'Integer' }, no('', '7'))), [{ key: '1', value: 'Node' }]);
  });
});

describe('Java: a entrada do Map numa variável', () => {
  const shown = async (...vars: Raw[]) => {
    const f = (await walk([[27, vars]]))[0];
    return { ...values(f), ...Object.fromEntries(f.snapshot.arrays.map((a) => [a.name, a.values])) };
  };

  it('e, no for (Map.Entry e : mapa.entrySet()), como o println escreve', async () => {
    const um = box('', 'Integer', '1');
    assert.deepEqual(await shown(entry('e', '"sol":"1"', text('', 'sol'), um)), { e: 'sol=1' });
    assert.deepEqual(await shown(entry('e', '"a":"1"', box('', 'Character', 'a'), um, 'TreeMap$Entry')), { e: 'a=1' });
    assert.deepEqual(await shown(entry('e', '"1":null', um, no('', '7'))), { e: '1=Node' });
    const vizinhas = list('', text('', 'B'), text('', 'C'));
    assert.deepEqual(await shown(entry('e', `"A":${vizinhas.value.split(' ')[0]}`, text('', 'A'), vizinhas)), { e: 'A=[B, C]' });
  });

  it('a lista de entradas, de quem ordena um Map pelo valor', async () => {
    const um = box('', 'Integer', '1');
    assert.deepEqual(await shown(list('itens', entry('0', '"sol":"1"', text('', 'sol'), um), entry('1', '"mar":"2"', text('', 'mar'), box('', 'Integer', '2')))), { itens: ['sol=1', 'mar=2'] });
  });
});

describe('Java: objeto que o programa pega da biblioteca', () => {
  it('Scanner, Random e BufferedReader aparecem com o nome da classe', async () => {
    const text = 'java.util.Scanner[delimiters=\\p{javaWhitespace}+][position=0][match valid=false][need input=false]';
    const all = [lazy('sc', 'Scanner', text), raw('r', 'Random@26', 'Random', [raw('haveNextNextGaussian', 'false', 'boolean')]), raw('it', 'ImmutableCollections$ListItr@99', 'ImmutableCollections$ListItr', [raw('cursor', '1', 'int')]), lazy('t', 'Thread', 'Thread[#32,Thread-0,5,main]'), lazy('f', 'File', 'x.txt'), lazy('p', 'Point', 'java.awt.Point[x=1,y=2]'), lazy('pool', 'ThreadPoolExecutor', 'java.util.concurrent.ThreadPoolExecutor@7c75222b[Running, pool size = 0]'), raw('s', 'ReferencePipeline$3@211', 'ReferencePipeline$3', [raw('depth', '1', 'int')]), raw('c', 'Comum$1@149', 'Comum$1', [{ name: 'Class has no fields', value: '' }])];
    assert.deepEqual(values((await walk([[27, all]]))[0]), { sc: 'Scanner {…}', r: 'Random {…}', it: 'ListItr {…}', t: 'Thread[#32,Thread-0,5,main]', f: 'x.txt', p: 'Point[x=1,y=2]', pool: 'ThreadPoolExecutor[Running, pool size = 0]', s: 'ReferencePipeline$3 {…}', c: 'Comum$1 {…}' });
  });

  it('data e hora não são texto, e por isso vêm sem aspas; a frase do StringBuilder é', async () => {
    const all = [lazy('hoje', 'LocalDate', '2026-01-02'), lazy('dura', 'Duration', 'PT2H'), lazy('id', 'UUID', '1-2-3'), lazy('sb', 'StringBuilder', 'oi'), raw('classe', 'Class (Comum$Node)@25', 'Class (Comum$Node)', [{ name: '', value: 'Class (Comum$Node)@25 "class Comum$Node"' }])];
    assert.deepEqual(values((await walk([[27, all]]))[0]), { hoje: '2026-01-02', dura: 'PT2H', id: '1-2-3', sb: '"oi"', classe: 'Node.class' });
  });

  it('criar, ler com ele e soltar: a frase diz o que aconteceu', async () => {
    const sc = (position: number) => lazy('sc', 'Scanner', `java.util.Scanner[delimiters=\\p{javaWhitespace}+][position=${position}]`);
    assert.deepEqual(await story([[31, []], [32, [nulo('sc')]], [33, [sc(0)]], [34, [sc(1)]], [35, [nulo('sc')]]]), ['sc foi criada valendo null.', 'sc mudou de null para Scanner {…}.', 'sc.nextLine(...) rodou inteira, e nenhuma variável do painel mudou.', 'sc mudou de Scanner {…} para null.']);
  });

  it('a lambda e a classe sem nome não têm o que mostrar, e não saem de escopo', async () => {
    const run = raw('run', '0x000001fdc0000c28@135', '0x000001fdc0000c28', [{ name: 'Class has no fields', value: '' }]);
    const antiga = raw('run', 'Comum$$Lambda/0x000001fdc0000c28@135', 'Comum$$Lambda/0x000001fdc0000c28', [{ name: 'Class has no fields', value: '' }]);
    for (const v of [run, antiga]) {
      const frames = await walk([[34, []], [35, [nulo('run')]], [36, [v]]]);
      assert.deepEqual(values(frames[2]), {});
      assert.deepEqual(frames[2].explanation, ['A função run foi criada. O código dela só roda quando alguém a chamar.']);
    }
    assert.deepEqual(await story([[36, [run]], [37, [nulo('run')]]]), ['run agora não aponta para nenhum objeto.']);
  });

  it('o array vazio aparece, e o args que ninguém passou não', async () => {
    const frames = await walk([[27, [raw('args', 'String[0]@9', 'String[]')]], [28, [raw('args', 'String[0]@9', 'String[]'), raw('v', 'int[0]@12', 'int[]')]]]);
    assert.deepEqual(frames[1].snapshot.arrays.map((a) => [a.name, a.values, a.length]), [['v', [], 0]]);
  });
});
