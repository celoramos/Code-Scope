import * as assert from 'node:assert/strict';
import { declaredClasses } from '../src/debug/adapters/adapter';
import { goAdapter, goRole } from '../src/debug/adapters/go';
import type { DapVariable } from '../src/debug/dap';
import { DEFAULT_FRAME_OPTIONS, makeFrame } from '../src/model/frame';
import { History } from '../src/model/history';
import { matrixAxesFor } from '../src/model/pointers';
import { seen, snapshotOf, type FakeProgram, type Raw } from './debuggerFalso';

/*
 * Go: o que mora numa interface, o erro, os tipos com nome, o canal e o ponteiro para um valor simples. Os textos são os do
 * Delve 1.28 com o Go 1.27, copiados de uma conversa real com ele.
 */

const raw = (name: string, value: string, type: string, kids?: Raw[]): Raw => ({ name, value, type, evaluateName: name, ...(kids ? { kids } : {}) });
/** O valor dentro de uma interface: o Delve o entrega no filho "data". text é o que vem depois dos dois tipos. */
const held = (name: string, face: string, type: string, text: string, data?: Raw): Raw => raw(name, `${face}(${type}) ${text}`, `${face}(${type})`, [{ ...(data ?? raw('', text, type)), name: 'data', evaluateName: `${name}.(data)` }]);
const struct = (name: string, type: string, text: string, kids: Raw[]): Raw => raw(name, `${type} {${text}}`, type, kids);
const pointer = (name: string, type: string, text: string, kids: Raw[]): Raw => raw(name, `*${type} {${text}}`, `*${type}`, [{ ...struct('', type, text, kids), evaluateName: `(*${name})` }]);
const list = (name: string, type: string, items: Raw[], text: string): Raw => ({ ...raw(name, `${type} len: ${items.length}, cap: ${items.length}, [${text}]`, type, items), indexedVariables: items.length });

const dap = ({ kids, ...v }: Raw): DapVariable => ({ ...v, variablesReference: kids ? 1 : 0 });

const GO = { type: 'go', file: '/main.go', frame: 'main.main' } as const;
type Stop = [line: number, vars: Raw[], more?: Partial<FakeProgram>];

/** O que o painel mostra numa parada. */
const shows = async (vars: Raw[], source = 'package main\n\nfunc main() {\n\tf()\n}\n', more: Partial<FakeProgram> = {}) => seen(await snapshotOf({ ...GO, source, line: 4, scopes: { Locals: vars }, ...more }));

/** As frases, parada por parada. */
async function story(source: string, stops: Stop[]): Promise<string[]> {
  const history = new History();
  const said: string[] = [];
  for (const [line, vars, more] of stops) {
    const at = history.current();
    history.push(await snapshotOf({ ...GO, source, line, scopes: { Locals: vars }, previous: at?.snapshot, past: at?.past, reason: 'step', stepped: true, ...more }));
    said.push(makeFrame(history.current()!, { ...DEFAULT_FRAME_OPTIONS, language: 'pt' }).explanation.join(' '));
  }
  return said.slice(1);
}

const main = (...lines: string[]) => `package main\n\nfunc main() {\n${lines.map((l) => `\t${l}\n`).join('')}}\n`;

describe('Go: o valor dentro de uma interface', () => {
  it('any: número, texto, lista e nil', async () => {
    const source = main('var algo any', 'algo = 5', 'algo = "oi"', 'algo = []int{1, 2}', 'algo = nil', 'f()');
    const algo = (type: string, text: string) => held('algo', 'interface {}', type, text);
    assert.deepEqual(await story(source, [[4, []], [5, [raw('algo', 'interface {} nil', 'interface {}')]], [6, [algo('int', '5')]], [7, [algo('string', '"oi"')]], [8, [algo('[]int', '[1,2]')]], [9, [raw('algo', 'interface {} nil', 'interface {}')]]]), [
      'algo foi criada valendo nil.',
      'algo mudou de nil para 5.',
      'algo mudou de 5 para "oi".',
      'algo mudou de "oi" para [1,2].',
      'algo mudou de [1,2] para nil.',
    ]);
  });

  const FORMAS = 'package main\n\ntype Forma interface{ Area() float64 }\ntype Quadrado struct{ lado float64 }\ntype Circulo struct{ raio float64 }\n\nfunc main() {\n\tf()\n}\n';
  const quadrado = (name: string, lado: string) => struct(name, 'main.Quadrado', `lado: ${lado}`, [raw('lado', lado, 'float64')]);
  const circulo = (name: string, raio: string) => pointer(name, 'main.Circulo', `raio: ${raio}`, [raw('raio', raio, 'float64')]);

  it('interface do programa: o struct e o ponteiro que estão nela são desenhados', async () => {
    assert.deepEqual(await shows([held('f', 'main.Forma', 'main.Quadrado', '{lado: 2}', quadrado('', '2'))], FORMAS, { line: 8 }), { f: { Quadrado: { lado: '2' } } });
    assert.deepEqual(await shows([held('f', 'main.Forma', '*main.Circulo', '*{raio: 3}', circulo('', '3'))], FORMAS, { line: 8 }), { f: { Circulo: { raio: '3' } } });
    assert.deepEqual(await shows([raw('f', 'main.Forma nil', 'main.Forma')], FORMAS, { line: 8 }), { f: null });
  });

  it('dentro de uma lista e de um map', async () => {
    const formas = list('formas', '[]main.Forma', [held('[0]', 'main.Forma', 'main.Quadrado', '{lado: 1}', quadrado('', '1')), raw('[1]', 'main.Forma nil', 'main.Forma')], 'main.Quadrado {lado: 1},nil');
    const s = await snapshotOf({ ...GO, source: FORMAS, line: 8, scopes: { Locals: [formas] } });
    assert.deepEqual(s.heap?.map((o) => o.type), ['Quadrado']);
    const erros = list('erros', '[]error', [held('[0]', 'error', '*errors.errorString', '*{s: "a"}'), raw('[1]', 'error nil', 'error'), held('[2]', 'error', 'main.MeuErro', '"b"')], '*errors.errorString {s: "a"},nil,"b"');
    assert.deepEqual(await shows([erros]), { erros: ['error: a', 'nil', '"b"'] });
    const idade: Raw = { ...raw('idade', 'map[string]interface {} ["Ana": 20, "Bia": "?", ]', 'map[string]interface {}', [raw('len()', '2', 'int'), raw('"Ana"', 'interface {}(int) 20', 'string: interface {}(int)'), raw('"Bia"', 'interface {}(string) "?"', 'string: interface {}(string)')]), indexedVariables: 2, namedVariables: 1 };
    assert.deepEqual(await shows([idade]), { idade: { '"Ana"': '20', '"Bia"': '"?"' } });
  });
});

describe('Go: o erro aparece com a mensagem', () => {
  const err = (type: string, text: string) => held('err', 'error', type, text, pointer('', type.slice(1), text.slice(2, -1), []));

  it('os da biblioteca, como o fmt.Println(err) mostra', async () => {
    const said = async (type: string, text: string) => (await shows([err(type, text)])).err;
    assert.equal(await said('*errors.errorString', '*{s: "divisão por zero"}'), 'error: divisão por zero');
    assert.equal(await said('*fmt.wrapError', '*{msg: "saque: sem saldo", err: error(*errors.errorString) *{s: "sem saldo"}}'), 'error: saque: sem saldo');
    assert.equal(await said('*strconv.NumError', '*{Func: "Atoi", Num: "12x", Err: error(*errors.errorString) *{s: "invalid syntax"}}'), 'error: strconv.Atoi: parsing "12x": invalid syntax');
    assert.equal(await said('*encoding/json.SyntaxError', '*{msg: "unexpected end of JSON input", Offset: 1}'), 'error: unexpected end of JSON input');
    assert.equal(await said('*errors.errorString', '*{s: "aspas \\"aqui\\" e\\nfim"}'), 'error: aspas "aqui" e\\nfim');
    // O texto que falta depende do sistema: o painel não inventa.
    assert.equal(await said('*io/fs.PathError', '*{Op: "open", Path: "nao-existe.txt", Err: error(syscall.Errno) ERROR_FILE_NOT_FOUND (2)}'), 'error: open nao-existe.txt: …');
    assert.equal(await said('*errors.joinError', '*{errs: []error len: 2, cap: 2, [...,...]}'), 'error: joinError');
  });

  it('nasce nil, recebe o erro e volta a nil', async () => {
    const source = main('n, err := strconv.Atoi("12x")', 'n, err = strconv.Atoi("12")', 'f()');
    const n = (v: string) => raw('n', v, 'int');
    assert.deepEqual(await story(source, [[4, []], [5, [err('*strconv.NumError', '*{Func: "Atoi", Num: "12x", Err: error(*errors.errorString) *{s: "invalid syntax"}}'), n('0')]], [6, [raw('err', 'error nil', 'error'), n('12')]]]), [
      'n foi criada valendo 0. err foi criada valendo error: strconv.Atoi: parsing "12x": invalid syntax.',
      'n mudou de 0 para 12. err mudou de error: strconv.Atoi: parsing "12x": invalid syntax para nil.',
    ]);
  });

  it('o erro do programa é um objeto dele', async () => {
    const source = 'package main\n\ntype SaldoErro struct{ Falta int }\n\nfunc main() {\n\tf()\n}\n';
    assert.deepEqual(await shows([held('err', 'error', 'main.SaldoErro', '{Falta: 3}', struct('', 'main.SaldoErro', 'Falta: 3', [raw('Falta', '3', 'int')]))], source, { line: 6 }), { err: { SaldoErro: { Falta: '3' } } });
    assert.deepEqual(await shows([held('err', 'error', 'main.MeuErro', '"ruim"')]), { err: '"ruim"' });
  });

  it('num campo do objeto', async () => {
    const source = 'package main\n\ntype Conta struct {\n\tdado any\n\terro error\n}\n\nfunc main() {\n\tconta := Conta{}\n\tconta.dado = 7\n\tconta.erro = errors.New("ruim")\n\tf()\n}\n';
    const conta = (dado: Raw, erro: Raw) => struct('conta', 'main.Conta', '…', [dado, erro]);
    const nada = raw('dado', 'interface {} nil', 'interface {}');
    const sete = held('dado', 'interface {}', 'int', '7');
    const certo = raw('erro', 'error nil', 'error');
    assert.deepEqual(await story(source, [[10, [conta(nada, certo)]], [11, [conta(sete, certo)]], [12, [conta(sete, held('erro', 'error', '*errors.errorString', '*{s: "ruim"}', pointer('', 'errors.errorString', 's: "ruim"', [raw('s', '"ruim"', 'string')])))]]]), [
      'conta.dado mudou de nil para 7.',
      'conta.erro mudou de nil para error: ruim.',
    ]);
  });
});

describe('Go: tipos com nome', () => {
  it('número, constante do iota, texto, lista, map e array', async () => {
    assert.deepEqual(
      await shows([
        raw('dia', 'Seg (1)', 'main.Dia'),
        raw('perm', 'Ler|Gravar (3) = 0x3', 'main.Perm'),
        raw('idade', '20', 'main.Idade'),
        raw('c', '36.5', 'main.Celsius'),
        raw('nome', '"Ana"', 'main.Nome'),
        list('notas', 'main.Notas', [raw('[0]', '7', 'int'), raw('[1]', '8', 'int')], '7,8'),
        { ...raw('estoque', 'main.Estoque ["maca": 2, ]', 'main.Estoque', [raw('len()', '1', 'int'), raw('"maca"', '2', 'string: int')]), indexedVariables: 1, namedVariables: 1 },
        raw('vazio', 'main.Estoque nil', 'main.Estoque'),
        { ...raw('tab', 'main.Tabuleiro [1,2]', 'main.Tabuleiro', [raw('[0]', '1', 'int'), raw('[1]', '2', 'int')]), indexedVariables: 2 },
        raw('mes', 'December (12)', 'time.Month'),
      ]),
      { idade: 20, dia: 'Seg (1)', perm: 'Ler|Gravar (3)', c: '36.5', nome: '"Ana"', mes: 'December (12)', notas: [7, 8].map(String), estoque: { '"maca"': '2' }, tab: ['1', '2'], vazio: null },
    );
  });

  it('o número sem sinal não traz o hexadecimal, e a duração vem como o Go a escreve', async () => {
    assert.deepEqual(await shows([raw('b', '97 = 0x61', 'uint8'), raw('u', '5 = 0x5', 'uint')]), { b: 97, u: 5 });
    const duration = async (ns: string) => (await shows([raw('d', ns, 'time.Duration')])).d;
    assert.deepEqual(await Promise.all(['0', '1500000000', '2000000000', '100000000', '5400000000000', '-250000', '15', '90061000000001'].map(duration)), ['0s', '1.5s', '2s', '100ms', '1h30m0s', '-250µs', '15ns', '25h1m1.000000001s']);
  });

  it('a hora e a data', async () => {
    const at = async (text: string) => (await shows([raw('t', `time.Time(${text}){wall: 0, ext: 0, loc: *time.Location nil}`, 'time.Time', [raw('wall', '0 = 0x0', 'uint64')])])).t;
    assert.equal(await at('2026-01-02T00:00:00Z'), '2026-01-02T00:00:00Z');
    assert.equal(await at('2026-12-30T03:18:48-03:00, +504101'), '2026-12-30T03:18:48-03:00');
  });

  it('o struct da biblioteca aparece pelo tipo', async () => {
    const source = main('var wg sync.WaitGroup', 'wg.Add(1)', 'f()');
    const wg = (n: number) => struct('wg', 'sync.WaitGroup', `noCopy: sync.noCopy {}, state: ${n}`, [raw('state', String(n), 'uint64')]);
    assert.deepEqual(await story(source, [[4, []], [5, [wg(0)]], [6, [wg(1)]]]), ['wg foi criada valendo WaitGroup {…}.', 'wg.Add(...) rodou inteira, e nenhuma variável do painel mudou.']);
  });

  it('F11 na biblioteca: o que o Delve não consegue ler não vira valor', async () => {
    const source = 'package strconv\n\nfunc Atoi(s string) (int, error) {\n\tn := 0\n\tch := s[n]\n\tch -= 48\n\treturn n, nil\n}\n';
    const gone = (name: string, type: string, at: string) => raw(name, `(unreadable could not find loclist entry at 0x6e0c for address ${at})`, type);
    const s = raw('s', '"12x"', 'string');
    const ch = raw('ch', '49 = 0x31', 'uint8');
    const frame = { frame: 'strconv.Atoi', file: '/usr/local/go/src/strconv/atoi.go' };
    const said = await story(source, [[4, [s], frame], [5, [gone('s', 'string', '0x7ff738f3e4eb'), gone('n', 'int', '0x7ff738f3e4eb')], frame], [6, [gone('s', 'string', '0x7ff738f3e521'), raw('n', '0', 'int'), ch], frame], [7, [s, raw('n', '0', 'int'), raw('ch', '1 = 0x1', 'uint8')], frame]]);
    assert.deepEqual(said, ['O debugger não informou o valor de s e n nesta linha.', 'ch foi criada valendo 49.', 'ch mudou de 49 para 1.']);
  });

  it('a hora local antes de o programa carregar o fuso: o Delve a escreve em UTC, e ela não muda quando o fuso chega', async () => {
    const zone = process.env.TZ;
    process.env.TZ = 'America/Bahia';
    try {
      const agora = (text: string, loc: string) => raw('agora', `time.Time(${text}, +512901){wall: 14034702183809421004, ext: 512901, loc: ${loc}}`, 'time.Time', []);
      const antes = agora('2026-12-30T06:32:59Z', '*time.Location {name: "", zone: []time.zone len: 0, cap: 0, nil}');
      const depois = agora('2026-12-30T03:32:59-03:00', '*time.Location {name: "Local", zone: []time.zone len: 5, cap: 5, [...]}');
      assert.deepEqual(await story(main('agora := time.Now()', 'mes := agora.Month()', 'f()'), [[4, []], [5, [antes]], [6, [depois, raw('mes', 'December (12)', 'time.Month')]]]), ['agora foi criada valendo 2026-12-30T03:32:59-03:00.', 'mes foi criada valendo December (12).']);
      assert.deepEqual(await shows([agora('2026-12-30T06:32:59Z', '*time.Location {name: "UTC"}')]), { agora: '2026-12-30T06:32:59Z' });
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('função guardada numa variável', async () => {
    const T = 'func(int, int) int';
    const source = main('var op func(int, int) int', 'op = soma', 'op = func(a, b int) int { return a * b }', 'f()');
    assert.deepEqual(await story(source, [[4, []], [5, [raw('op', 'nil', T)]], [6, [raw('op', 'main.soma', T)]], [7, [raw('op', 'main.main.func1', T)]]]), ['op foi criada valendo nil.', 'op mudou de nil para soma.', 'op mudou de soma para func(int, int) int.']);
    assert.deepEqual(await story(main('dobro := func(n int) int { return n * 2 }', 'f(dobro)'), [[4, []], [5, [raw('dobro', 'main.main.func1', 'func(int) int')]]]), ['A função dobro foi criada. O código dela só roda quando alguém a chamar.']);
    assert.deepEqual(await shows([raw('op', 'main.soma', 'main.Operacao'), raw('nada', 'nil', 'main.Operacao'), held('x', 'interface {}', T, 'main.soma'), raw('m', 'main.(*Pilha).Sai-fm', 'func() int'), raw('up', 'strings.ToUpper', 'func(string) string')]), { op: 'soma', nada: null, x: 'soma', m: 'Sai', up: 'ToUpper' });
  });

  it('struct sem nome: os campos, como texto', async () => {
    const T = 'struct { nome string; n int }';
    const caso = (name: string, text: string) => raw(name, `${T} {${text}}`, T, []);
    assert.deepEqual(await story(main('var alvo struct{ nome string; n int }', 'alvo.n = 5', 'f()'), [[4, []], [5, [caso('alvo', 'nome: "", n: 0')]], [6, [caso('alvo', 'nome: "", n: 5')]]]), ['alvo foi criada valendo {nome: "", n: 0}.', 'alvo mudou de {nome: "", n: 0} para {nome: "", n: 5}.']);
    assert.deepEqual(await shows([list('casos', `[]${T}`, [caso('[0]', 'nome: "a", n: 1')], `${T} {nome: "a", n: 1}`)]), { casos: ['{nome: "a", n: 1}'] });
  });

  it('struct com tipo dentro: Pilha[int]', async () => {
    const source = 'package main\n\ntype Pilha[T any] struct{ itens []T }\n\nfunc main() {\n\tf()\n}\n';
    assert.ok(declaredClasses(source).has('Pilha'));
    const itens = list('itens', '[]int', [raw('[0]', '1', 'int')], '1');
    assert.deepEqual(await shows([struct('p', 'main.Pilha[int]', 'itens: []int len: 1, cap: 1, [1]', [itens])], source, { line: 6 }), { p: { Pilha: { itens: '[1]' } } });
    assert.deepEqual(await shows([pointer('p', 'main.Pilha[int]', 'itens: []int len: 1, cap: 1, [1]', [itens])], source, { line: 6 }), { p: { Pilha: { itens: '[1]' } } });
  });
});

describe('Go: o canal mostra o que espera nele', () => {
  /** buf é uma roda: o próximo a sair está em recvx. */
  const canal = (count: number, size: number, buf: string, next = 0, closed = 0, type = 'chan string'): Raw =>
    raw('fila', `${type} ${count}/${size}`, type, [raw('qcount', `${count} = 0x${count}`, 'uint'), raw('dataqsiz', `${size} = 0x${size}`, 'uint'), raw('buf', `*[${size}]string [${buf}]`, `*[${size}]string`, []), raw('elemsize', '16 = 0x10', 'uint16'), raw('closed', `${closed} = 0x${closed}`, 'uint32'), raw('timer', '*runtime.timer nil', '*runtime.timer'), raw('recvx', `${next} = 0x${next}`, 'uint')]);

  it('na ordem em que vão sair', async () => {
    const source = main('fila := make(chan string, 2)', 'fila <- "a"', 'fila <- "b, c"', '<-fila', 'fila <- "d"', 'close(fila)', 'f()');
    assert.deepEqual(await story(source, [[4, []], [5, [canal(0, 2, '"",""')]], [6, [canal(1, 2, '"a",""')]], [7, [canal(2, 2, '"a","b, c"')]], [8, [canal(1, 2, '"","b, c"', 1)]], [9, [canal(2, 2, '"d","b, c"', 1)]], [10, [canal(2, 2, '"d","b, c"', 1, 1)]]]), [
      'fila foi criada valendo [].',
      'fila mudou de [] para ["a"].',
      'fila mudou de ["a"] para ["a", "b, c"].',
      'fila mudou de ["a", "b, c"] para ["b, c"].',
      'fila mudou de ["b, c"] para ["b, c", "d"].',
      'fila mudou de ["b, c", "d"] para ["b, c", "d"] closed.',
    ]);
  });

  it('sem lugar para guardar, só de receber, com nome e nil', async () => {
    assert.deepEqual(await shows([canal(0, 0, '')]), { fila: '[]' });
    assert.deepEqual(await shows([canal(1, 1, '"a"', 0, 0, '<-chan string')]), { fila: '["a"]' });
    assert.deepEqual(await shows([canal(1, 1, '"a"', 0, 0, 'main.Fila')]), { fila: '["a"]' });
    assert.deepEqual(await shows([raw('fila', 'chan int nil', 'chan int')]), { fila: null });
  });
});

describe('Go: ponteiro para um valor simples', () => {
  const at = (address: number) => `${address} = 0x${address.toString(16)}`;
  const p = (name: string, text: string, type = '*int', to = text.slice(1)): Raw => raw(name, text, type, [{ ...raw('', to, type.slice(1)), evaluateName: `(*${name})` }]);
  const n = (v: number, name = 'n') => raw(name, String(v), 'int');
  const N = 0xc000012028;
  const Y = 0xc000012030;

  it('p = &n: diz para onde aponta, e a escrita por ele muda o n', async () => {
    const source = main('n := 12', 'var p *int', 'p = &n', '*p = 40', 'p = new(int)', '*p = 1', 'f()');
    const evaluate = { 'uintptr(p)': at(N), 'uintptr(&n)': at(N) };
    const novo = { evaluate: { 'uintptr(p)': at(Y), 'uintptr(&n)': at(N) } };
    assert.deepEqual(await story(source, [[5, [n(12)]], [6, [n(12), raw('p', '*int nil', '*int')]], [7, [n(12), p('p', '*12')], { evaluate }], [8, [n(40), p('p', '*40')], { evaluate }], [9, [n(40), p('p', '*0')], novo], [10, [n(40), p('p', '*1')], novo]]), [
      'p foi criada valendo nil.',
      'p mudou de nil para &n.',
      'n mudou de 12 para 40, porque *p é n.',
      `p mudou de &n para 0x${Y.toString(16)}.`,
      '*p mudou de 0 para 1.',
    ]);
  });

  it('troca(&n, &y): a função muda as variáveis de quem chamou', async () => {
    const source = 'package main\n\nfunc troca(a, b *int) {\n\tt := *a\n\t*a = *b\n\t*b = t\n}\n\nfunc main() {\n\tn, y := 40, 5\n\ttroca(&n, &y)\n}\n';
    const frames = (line: number) => [{ name: 'main.troca', line }, { name: 'main.main', line: 11 }];
    const evaluate = { 'uintptr(a)@1': at(N), 'uintptr(b)@1': at(Y), 'uintptr(&n)@2': at(N), 'uintptr(&y)@2': at(Y) };
    const stop = (line: number, a: number, b: number, t?: number): Stop => [line, [p('a', `*${a}`), p('b', `*${b}`), ...(t === undefined ? [] : [n(t, 't')])], { frames: frames(line), below: [{ Locals: [n(a), n(b, 'y')] }], evaluate }];
    const said = await story(source, [[11, [n(40), n(5, 'y')], { frames: [{ name: 'main.main', line: 11 }] }], stop(4, 40, 5), stop(5, 40, 5, 40), stop(6, 5, 5, 40), stop(7, 5, 40, 40)]);
    assert.match(said[0], /a = &n/);
    assert.deepEqual(said.slice(1), ['t foi criada valendo 40.', '*a mudou de 40 para 5.', '*b mudou de 5 para 40.']);
  });

  it('posição de uma lista, campo de um struct e variável do pacote', async () => {
    const source = 'package main\n\ntype Cao struct {\n\tidade int\n\traca string\n}\n\nvar total int\n\nfunc main() {\n\tusa(total)\n}\n';
    const cao = struct('cao', 'main.Cao', 'idade: 3, raca: "vira-lata"', [{ ...raw('idade', '3', 'int'), evaluateName: 'cao.idade' }, { ...raw('raca', '"vira-lata"', 'string'), evaluateName: 'cao.raca' }]);
    const nums = list('nums', '[]int', [raw('[0]', '1', 'int'), raw('[1]', '2', 'int'), raw('[2]', '3', 'int')], '1,2,3');
    const evaluate: FakeProgram['evaluate'] = {
      'uintptr(pi)': at(N + 16), 'uintptr(&nums[0])': at(N), 'uintptr(&nums[1])': at(N + 8),
      'uintptr(pr)': at(Y + 100), 'uintptr(&cao.idade)': at(Y + 92), 'uintptr(&cao.raca)': at(Y + 100),
      'uintptr(pg)': at(0x7ff6b75160f0), 'uintptr(&total)': at(0x7ff6b75160f0), total: raw('total', '0', 'int'),
    };
    const got = await shows([cao, nums, p('pi', '*3'), p('pr', '*"vira-lata"', '*string'), p('pg', '*0')], source, { line: 11, evaluate });
    assert.deepEqual([got.pi, got['*pi'], got.pr, got['*pr'], got.pg], ['&nums[2]', '3', '&cao.raca', '"vira-lata"', '&total']);
  });

  it('ponteiro para uma lista: o que está lá é a lista', async () => {
    const source = 'package main\n\nfunc poe(v *[]int) {\n\t*v = append(*v, 3)\n\t(*v)[0] = 9\n}\n\nfunc main() {\n\tnums := []int{1, 2}\n\tpoe(&nums)\n}\n';
    const itens = (name: string, ...items: number[]) => list(name, '[]int', items.map((x, i) => raw(`[${i}]`, String(x), 'int')), items.join(','));
    const v = (...items: number[]) => raw('v', `*[]int len: ${items.length}, cap: ${items.length}, [${items.join(',')}]`, '*[]int', [{ ...itens('', ...items), evaluateName: '(*v)' }]);
    const stop = (line: number, ...items: number[]): Stop => [line, [v(...items)], { frames: [{ name: 'main.poe', line }, { name: 'main.main', line: 10 }], below: [{ Locals: [itens('nums', ...items)] }], evaluate: { 'uintptr(v)@1': at(N), 'uintptr(&nums)@2': at(N) } }];
    const history = await snapshotOf({ ...GO, source, line: 4, scopes: { Locals: stop(4, 1, 2)[1] }, ...stop(4, 1, 2)[2] });
    assert.deepEqual(seen(history), { v: '&nums', '(*v)': ['1', '2'] });
    assert.deepEqual(await story(source, [stop(4, 1, 2), stop(5, 1, 2, 3), stop(6, 9, 2, 3)]), ['(*v) ganhou 3 no fim, na posição 2.', '(*v)[0] mudou de 1 para 9.']);
  });

  it('ponteiro para uma lista da própria função: ela já está no painel, com o nome dela', async () => {
    const source = main('nums := []int{1}', 'p := &nums', '*p = append(*p, 2)', 'f()');
    const itens = (name: string, ...items: number[]) => list(name, '[]int', items.map((x, i) => raw(`[${i}]`, String(x), 'int')), items.join(','));
    const pn = (...items: number[]) => raw('p', `*[]int len: ${items.length}, cap: 2, [${items.join(',')}]`, '*[]int', [{ ...itens('', ...items), evaluateName: '(*p)' }]);
    const evaluate = { 'uintptr(p)': at(N), 'uintptr(&nums)': at(N), '&nums[0] == &(*p)[0]': 'true', '&(*p)[0] == &nums[0]': 'true' };
    assert.deepEqual(await story(source, [[5, [itens('nums', 1)]], [6, [itens('nums', 1), pn(1)], { evaluate }], [7, [itens('nums', 1, 2), pn(1, 2)], { evaluate }]]), ['p foi criada valendo &nums.', 'nums ganhou 2 no fim, na posição 1.']);
  });

  it('a lista a que um ponteiro leva também é pilha, fila ou tabuleiro', () => {
    assert.equal(goRole('func sai(fila *[]int) {\n\t*fila = (*fila)[1:]\n}', '(*fila)')?.role, 'queue');
    assert.equal(goRole('func (p *Pilha) sai() {\n\t*p = (*p)[:len(*p)-1]\n}', '(*p)')?.role, 'stack');
    assert.equal(goRole('func soma(v *[]int) {\n\t*v = append(*v, 1)\n}', '(*v)'), undefined);
    const cells = { values: ['0', '0'], length: 2 };
    const casas = { name: '(*casas)', length: 2, values: [], rows: [{ name: '0', ...cells }, { name: '1', ...cells }] };
    assert.deepEqual(matrixAxesFor(casas, [{ name: 'i', value: 1 }, { name: 'j', value: 0 }], ['(*casas)[i][j] = 1']), { row: { name: 'i', index: 1 }, col: { name: 'j', index: 0 } });
  });

  it('nas chamadas de baixo o ponteiro não aparece: quem mostra o valor é o dono dele', async () => {
    const source = 'package main\n\nfunc poe(p *int) {\n\tf(p)\n}\n\nfunc f(q *int) {\n\t*q = 1\n}\n\nfunc main() {\n\tn := 0\n\tpoe(&n)\n}\n';
    const s = await snapshotOf({ ...GO, source, line: 8, frames: [{ name: 'main.f', line: 8 }, { name: 'main.poe', line: 4 }, { name: 'main.main', line: 13 }], scopes: { Locals: [p('q', '*0')] }, below: [{ Locals: [p('p', '*0')] }, { Locals: [n(0)] }], evaluate: { 'uintptr(q)@1': at(N), 'uintptr(&n)@3': at(N) } });
    assert.deepEqual(s.calls?.find((c) => c.name === 'poe')?.vars, []);
    assert.deepEqual(s.calls?.find((c) => c.name === 'main')?.vars, [{ name: 'n', value: '0' }]);
  });

  /*
   * O fmt.Println faz a pilha crescer, e o Go a copia para outro lugar. Só os ponteiros que a função ainda vai usar são
   * corrigidos: o que ela não usa mais fica com o endereço velho, onde está uma cópia que parou no tempo.
   */
  describe('depois que a pilha muda de lugar', () => {
    const moved = (address: number) => address + 0x50000;
    const stack = (from: number, size: number) => ({ 'runtime.curg.stack': `runtime.stack {lo: ${from}, hi: ${from + size}}` });
    const PILHA = stack(0xc000010800, 0x2000);
    // Cresce para baixo: o começo dela é o endereço mais alto.
    const NOVA = stack(moved(0xc000010800) - 0x2000, 0x4000);
    const novo = (type: string) => `(&*(${type})(0x${moved(N).toString(16)}))`;
    const semNovidade = 'A linha escreveu na tela. Nenhuma variável mudou.';

    it('o ponteiro para um número continua apontando para ele', async () => {
      const source = main('x := 3', 'p := &x', '*p = 10', 'fmt.Println("um")', 'x = 20', 'f()');
      const x = (v: number) => raw('x', String(v), 'int');
      const antes = { evaluate: { ...PILHA, 'uintptr(p)': at(N), 'uintptr(&x)': at(N) } };
      const depois = (v: number) => ({ evaluate: { ...NOVA, 'uintptr(p)': at(N), 'uintptr(&x)': at(moved(N)), [novo('*int')]: p('', `*${v}`) } });
      const said = await story(source, [[5, [x(3)]], [6, [x(3), p('p', '*3')], antes], [7, [x(10), p('p', '*10')], antes], [8, [x(10), p('p', '*10')], depois(10)], [9, [x(20), p('p', '*10')], depois(20)]]);
      assert.deepEqual(said.slice(0, 2), ['p foi criada valendo &x.', 'x mudou de 3 para 10, porque *p é x.']);
      assert.deepEqual(said.slice(2), [semNovidade, 'x mudou de 10 para 20.']);
    });

    it('o ponteiro para um struct continua no mesmo objeto', async () => {
      const source = 'package main\n\ntype Pessoa struct {\n\tnome  string\n\tidade int\n}\n\nfunc main() {\n\tana := Pessoa{"Ana", 20}\n\tq := &ana\n\tq.idade = 21\n\tfmt.Println("um")\n\tana.idade = 22\n\tf()\n}\n';
      const campos = (idade: number) => [raw('nome', '"Ana"', 'string'), raw('idade', String(idade), 'int')];
      const ana = (idade: number) => struct('ana', 'main.Pessoa', `nome: "Ana", idade: ${idade}`, campos(idade));
      const q = (idade: number, name = 'q') => pointer(name, 'main.Pessoa', `nome: "Ana", idade: ${idade}`, campos(idade));
      const antes = { evaluate: { ...PILHA, 'uintptr(q)': at(N), 'uintptr(&ana)': at(N), 'q == &ana': 'true' } };
      const depois = (idade: number) => ({ evaluate: { ...NOVA, 'uintptr(q)': at(N), 'uintptr(&ana)': at(moved(N)), 'q == &ana': 'false', [novo('*main.Pessoa')]: q(idade, ''), [`${novo('*main.Pessoa')} == &ana`]: 'true' } });
      const said = await story(source, [[10, [ana(20)]], [11, [ana(20), q(20)], antes], [12, [ana(21), q(21)], antes], [13, [ana(21), q(21)], depois(21)], [14, [ana(22), q(21)], depois(22)]]);
      assert.deepEqual(said.slice(0, 2), ['q agora aponta para ana.', 'ana.idade mudou de 20 para 21.']);
      assert.deepEqual(said.slice(2), [semNovidade, 'ana.idade mudou de 21 para 22.']);
    });

    it('o parâmetro continua na variável de quem chamou', async () => {
      const source = 'package main\n\nfunc dobra(p *int) {\n\t*p = *p * 2\n\tfmt.Println("dobrou")\n}\n\nfunc main() {\n\tn := 5\n\tdobra(&n)\n}\n';
      const stop = (line: number, v: number, home: number, where: object): Stop => [line, [p('p', `*${v}`)], { frames: [{ name: 'main.dobra', line }, { name: 'main.main', line: 10 }], below: [{ Locals: [n(v)] }], evaluate: { ...where, 'uintptr(p)@1': at(N), 'uintptr(&n)@2': at(home), [`${novo('*int')}@1`]: p('', `*${v}`) } }];
      const said = await story(source, [[10, [n(5)], { frames: [{ name: 'main.main', line: 10 }], evaluate: PILHA }], stop(4, 5, N, PILHA), stop(5, 10, N, PILHA), stop(6, 10, moved(N), NOVA)]);
      assert.match(said[0], /p = &n/);
      assert.equal(said[1], '*p mudou de 5 para 10.');
      assert.doesNotMatch(said[2], /mudou de|0x/);
    });

    it('o ponteiro num campo também', async () => {
      const source = 'package main\n\ntype Conta struct{ saldo *int }\n\nfunc main() {\n\ty := 7\n\tconta := Conta{&y}\n\tfmt.Println("um")\n\ty = 8\n\tf()\n}\n';
      const conta = (v: number) => struct('conta', 'main.Conta', `saldo: *${v}`, [{ ...p('saldo', `*${v}`), evaluateName: 'conta.saldo' }]);
      const antes = { evaluate: { ...PILHA, 'uintptr(conta.saldo)': at(N), 'uintptr(&y)': at(N) } };
      const depois = (v: number) => ({ evaluate: { ...NOVA, 'uintptr(conta.saldo)': at(N), 'uintptr(&y)': at(moved(N)), [novo('*int')]: p('', `*${v}`) } });
      const said = await story(source, [[7, [n(7, 'y')]], [8, [n(7, 'y'), conta(7)], antes], [9, [n(7, 'y'), conta(7)], depois(7)], [10, [n(8, 'y'), conta(7)], depois(8)]]);
      assert.deepEqual(said.slice(1), [semNovidade, 'y avançou de 7 para 8.']);
    });

    it('apontar mesmo para outro lugar continua sendo notícia', async () => {
      const source = main('x := 3', 'p := &x', 'p = new(int)', 'f()');
      const x = raw('x', '3', 'int');
      const said = await story(source, [[5, [x]], [6, [x, p('p', '*3')], { evaluate: { ...PILHA, 'uintptr(p)': at(N), 'uintptr(&x)': at(N) } }], [7, [x, p('p', '*0')], { evaluate: { ...NOVA, 'uintptr(p)': at(0xc0000a0000), 'uintptr(&x)': at(moved(N)), [novo('*int')]: p('', '*3') } }]]);
      assert.deepEqual(said, ['p foi criada valendo &x.', 'p mudou de &x para 0xc0000a0000.']);
    });

    it('cada volta do for cria outra variável: sem a pilha mudar, o ponteiro ficou na de antes', async () => {
      const source = main('var p *int', 'for i := 0; i < 2; i++ {', '\tp = &i', '\tg(i)', '}', 'f(p)');
      const i = (v: number) => raw('i', String(v), 'int');
      const said = await story(source, [[7, [i(0), p('p', '*0')], { evaluate: { ...PILHA, 'uintptr(p)': at(N), 'uintptr(&i)': at(N) } }], [6, [i(1), p('p', '*0')], { evaluate: { ...PILHA, 'uintptr(p)': at(N), 'uintptr(&i)': at(Y) } }]]);
      assert.match(said[0], new RegExp(`p mudou de &i para 0x${N.toString(16)}`));
    });
  });

  it('num campo, e o que não é valor simples continua como estava', async () => {
    const source = 'package main\n\ntype Conta struct{ saldo *int }\n\nfunc main() {\n\tf()\n}\n';
    const conta = struct('conta', 'main.Conta', 'saldo: *40', [{ ...p('saldo', '*40'), evaluateName: 'conta.saldo' }]);
    assert.deepEqual(await shows([conta, n(40, 'y')], source, { line: 6, evaluate: { 'uintptr(conta.saldo)': at(Y), 'uintptr(&y)': at(Y) } }), { y: 40, conta: { Conta: { saldo: '&y' } } });
    assert.equal(goAdapter.pointerTo?.(dap(pointer('wg', 'sync.WaitGroup', 'noCopy: sync.noCopy {}', []))), undefined);
    assert.equal(goAdapter.pointerTo?.(dap(raw('p', '*int nil', '*int'))), undefined);
    assert.equal(goAdapter.pointerTo?.(dap(raw('t', '*time.Time(2026-01-02T00:00:00Z){wall: 0}', '*time.Time', []))), undefined);
  });
});
