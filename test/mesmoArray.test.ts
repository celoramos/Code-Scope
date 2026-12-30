import * as assert from 'node:assert/strict';
import { makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import type { Snapshot } from '../src/model/snapshot';
import { stepOf, type Raw } from './debuggerFalso';

/*
 * b = a não copia o array. O debugger não diz que os dois são o mesmo: o painel pergunta, e o id que ele inventa para o
 * array muda a cada parada. O aluno lê isso uma vez, quando o par aparece. As paradas são as do vsdbg neste programa.
 */

const SOURCE = `class Program
{
    static int Muda(int[] v, int[] w)
    {
        v[0] = 9;
        return v.Length;
    }

    static void Main()
    {
        int[] a = { 1, 2, 3 };
        int[] b = a;
        int x = 1;
        int n = Muda(a, b);
        x = 4;
    }
}
`;

type Stop = [on: [name: string, line: number][], vars: Raw[]];

async function walk(stops: Stop[]): Promise<string[]> {
  const history = new History();
  const past: Snapshot[] = [];
  const said: string[] = [];
  for (const [on, vars] of stops) {
    const { snapshot } = await stepOf({
      type: 'coreclr',
      file: '/Program.cs',
      source: SOURCE,
      line: on[0][1],
      frames: on.map(([name, line]) => ({ name: `Vars.dll!${name} Line ${line}`, line })),
      scopes: { Locals: vars },
      evaluate: { 'object.ReferenceEquals(a, b)': 'true', 'object.ReferenceEquals(v, w)': 'true' },
      past: [...past],
      reason: 'step',
      stepped: true,
    });
    history.push(snapshot);
    past.push(snapshot);
    said.push(makeFrame(history.current()!).explanation.join(' '));
  }
  return said;
}

const int = (name: string, value: number): Raw => ({ name: `${name} [int]`, value: String(value), type: 'int', evaluateName: name });
const array = (name: string, ...items: number[]): Raw => ({
  name: `${name} [int[]]`,
  value: items.length > 0 ? `{int[${items.length}]}` : 'null',
  type: 'int[]',
  evaluateName: name,
  ...(items.length > 0 ? { kids: items.map((n, i) => ({ name: `[${i}] [int]`, value: String(n), type: 'int', evaluateName: `${name}[${i}]` })) } : {}),
});
const main = (line: number): [string, number] => ['Program.Main()', line];
const muda = (line: number): [string, number][] => [['Program.Muda(int[] v, int[] w)', line], main(14)];

describe('Dois nomes para o mesmo array', () => {
  it('b = a é contado no passo em que acontece, e os dois parâmetros, na entrada da função', async () => {
    const said = await walk([
      [[main(12)], [array('a', 1, 2, 3), array('b'), int('x', 0), int('n', 0)]],
      [[main(13)], [array('a', 1, 2, 3), array('b', 1, 2, 3), int('x', 0), int('n', 0)]],
      [[main(14)], [array('a', 1, 2, 3), array('b', 1, 2, 3), int('x', 1), int('n', 0)]],
      [muda(4), [array('v', 1, 2, 3), array('w', 1, 2, 3)]],
      [muda(5), [array('v', 1, 2, 3), array('w', 1, 2, 3)]],
      [muda(6), [array('v', 9, 2, 3), array('w', 9, 2, 3)]],
      [muda(7), [array('v', 9, 2, 3), array('w', 9, 2, 3)]],
      [[main(14)], [array('a', 9, 2, 3), array('b', 9, 2, 3), int('x', 1), int('n', 0)]],
      [[main(15)], [array('a', 9, 2, 3), array('b', 9, 2, 3), int('x', 1), int('n', 3)]],
      [[main(16)], [array('a', 9, 2, 3), array('b', 9, 2, 3), int('x', 4), int('n', 3)]],
    ]);
    assert.deepEqual(said.slice(1), [
      'b não é uma cópia: a e b são o mesmo array. Mudar um muda o outro.',
      'x foi criada valendo 1.',
      'O programa entrou na função Muda. Quem chamou fica esperando ela terminar. w não é uma cópia: v e w são o mesmo array. Mudar um muda o outro.',
      'Nada mudou neste passo.',
      'v[0] mudou de 1 para 9.',
      'O return encerra a função aqui: falta voltar para quem chamou.',
      'Muda terminou. A chamada de Main continua de onde parou.',
      'n foi criada valendo 3.',
      'x mudou de 1 para 4.',
    ]);
  });

  it('o par que já existia quando o programa parou pela primeira vez também é contado uma vez', async () => {
    const said = await walk([
      [[main(14)], [array('a', 1, 2, 3), array('b', 1, 2, 3), int('x', 1), int('n', 0)]],
      [[main(15)], [array('a', 9, 2, 3), array('b', 9, 2, 3), int('x', 1), int('n', 3)]],
      [[main(16)], [array('a', 9, 2, 3), array('b', 9, 2, 3), int('x', 4), int('n', 3)]],
    ]);
    assert.deepEqual(said, [
      'Primeiro passo: a tem 3 posições. b não é uma cópia: a e b são o mesmo array. Mudar um muda o outro.',
      'a[0] mudou de 1 para 9. n foi criada valendo 3.',
      'x mudou de 1 para 4.',
    ]);
  });
});
