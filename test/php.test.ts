import * as assert from 'node:assert/strict';
import { seen, snapshotOf, stepOf, type FakeProgram, type Raw } from './debuggerFalso';

/*
 * PHP pelo php-debug (xdebug.php-debug 1.40, PHP 8.5): formatos copiados da sessão real.
 * O adaptador ignora filter e count e devolve páginas de 100 (start / 100).
 */

const int = (name: string, n: number, extra: Partial<Raw> = {}): Raw => ({ name, value: String(n), type: 'int', evaluateName: name, ...extra });
const text = (name: string, s: string, extra: Partial<Raw> = {}): Raw => ({ name, value: `"${s}"`, type: 'string', evaluateName: name, ...extra });
const array = (name: string, entries: Raw[], extra: Partial<Raw> = {}): Raw => ({
  name,
  value: `array(${entries.length})`,
  type: 'array',
  evaluateName: name,
  ...(entries.length > 0 ? { indexedVariables: entries.length } : {}),
  kids: entries,
  ...extra,
});
const object = (name: string, type: string, fields: Raw[], extra: Partial<Raw> = {}): Raw => ({ name, value: type, type: 'object', evaluateName: name, indexedVariables: fields.length, kids: fields, ...extra });
const pages = (v: Raw, page: { start?: number }) => {
  const from = Math.floor((page.start ?? 0) / 100) * 100;
  return (v.kids ?? []).slice(from, from + 100);
};

const php = (source: string, line: number, locals: Raw[], extra: Partial<FakeProgram> = {}): FakeProgram => ({
  type: 'php',
  file: '/x/notas.php',
  source,
  line,
  frame: '{main}',
  scopes: { Locals: locals, Superglobals: [array('$_GET', [])], 'User defined constants': [int('LIMITE', 3)] },
  pages,
  ...extra,
});

describe('PHP (formatos do php-debug real)', () => {
  it('lista, dicionário, texto, número e null', async () => {
    const s = await snapshotOf(
      php('<?php\n$notas = [7, 9];\necho 1;\n', 3, [
        array('$notas', [int('0', 7, { evaluateName: '$notas[0]' }), int('1', 9, { evaluateName: '$notas[1]' })]),
        array('$idade', [int('Ana', 20, { evaluateName: '$idade["Ana"]' }), int('Bia', 21, { evaluateName: '$idade["Bia"]' })]),
        array('$esparsa', [text('2', 'dois', { evaluateName: '$esparsa[2]' })]),
        text('$nome', 'Ana'),
        { name: '$media', value: '8.5', type: 'float' },
        { name: '$ok', value: 'true', type: 'bool' },
        { name: '$nada', value: 'null', type: 'null' },
        int('$i', 1),
      ]),
    );
    assert.deepEqual(seen(s), {
      $notas: ['7', '9'],
      $idade: { '"Ana"': '20', '"Bia"': '21' },
      $esparsa: { '2': '"dois"' },
      $nome: '"Ana"',
      $media: '8.5',
      $ok: 'true',
      $nada: 'null',
      $i: 1,
    });
    assert.equal(s.arrays[0].kind, 'list');
  });

  it('variável que ainda não recebeu valor e a cópia interna do debugger ficam de fora', async () => {
    const s = await snapshotOf(php('<?php\n$x = 1;\n', 2, [{ name: '$x', value: 'uninitialized', type: 'uninitialized' }, array('$eval_cache', [])]));
    assert.deepEqual(seen(s), {});
  });

  it('objeto da classe do aluno: os campos, e a lista ligada pelas referências', async () => {
    const source = '<?php\nclass No {\n  public $valor;\n  public $prox;\n}\n$a = new No(2);\necho 1;\n';
    const b = object('prox', 'No', [int('valor', 1, { evaluateName: '$a->prox->valor' }), { name: 'prox', value: 'null', type: 'null' }], { evaluateName: '$a->prox' });
    const s = await snapshotOf(php(source, 7, [object('$a', 'No', [int('valor', 2, { evaluateName: '$a->valor' }), b])], { evaluate: { '$a->prox === $a': 'false' } }));
    const a = s.heap?.find((o) => o.id === s.refs?.[0].ref);
    assert.deepEqual(a?.fields.map((f) => [f.name, f.value]), [
      ['valor', '2'],
      ['prox', 'No'],
    ]);
    assert.equal(s.heap?.length, 2);
    assert.equal(s.heap?.find((o) => o.id === a?.fields[1].ref)?.fields[1].ref, null);
  });

  it('lista de dicionários mostra os itens de cada um', async () => {
    const pessoa = (i: number, nome: string, nota: number) =>
      array(String(i), [text('nome', nome, { evaluateName: `$gente[${i}]["nome"]` }), int('nota', nota, { evaluateName: `$gente[${i}]["nota"]` })], { evaluateName: `$gente[${i}]` });
    const s = await snapshotOf(php('<?php\n$gente = [];\necho 1;\n', 3, [array('$gente', [pessoa(0, 'Ana', 9), pessoa(1, 'Bia', 7)])]));
    assert.deepEqual(seen(s).$gente, ['{"nome": "Ana", "nota": 9}', '{"nome": "Bia", "nota": 7}']);
  });

  it('matriz e grafo (dicionário de listas)', async () => {
    const linha = (i: number, ns: number[]) => array(String(i), ns.map((n, j) => int(String(j), n)), { evaluateName: `$m[${i}]` });
    const s = await snapshotOf(
      php('<?php\n$m = [];\necho 1;\n', 3, [
        array('$m', [linha(0, [1, 2]), linha(1, [3, 4])]),
        array('$grafo', [array('A', [text('0', 'B'), text('1', 'C')], { evaluateName: '$grafo["A"]' }), array('B', [], { evaluateName: '$grafo["B"]' })]),
      ]),
    );
    assert.deepEqual(seen(s).$m, [
      ['1', '2'],
      ['3', '4'],
    ]);
    assert.deepEqual(seen(s).$grafo, { '"A"': ['"B"', '"C"'], '"B"': '[]' });
  });

  it('array vazio usado com chave de texto nasce como dicionário', async () => {
    const source = '<?php\n$idade = [];\n$notas = [];\n$idade["Ana"] = 20;\n$notas[] = 7;\n';
    const s = await snapshotOf(php(source, 4, [array('$idade', []), array('$notas', [])]));
    assert.deepEqual(s.maps?.map((m) => m.name), ['$idade']);
    assert.deepEqual(s.arrays.map((a) => a.name), ['$notas']);
  });

  it('lê só as primeiras posições de um array grande, com o tamanho certo', async () => {
    const itens = Array.from({ length: 130 }, (_, i) => int(String(i), i + 1));
    const s = await snapshotOf(php('<?php\n$g = [];\necho 1;\n', 3, [array('$g', itens)]));
    assert.equal(s.arrays[0].length, 130);
    assert.equal(s.arrays[0].values.length, 50);
    assert.equal(s.arrays[0].values[49], '50');
  });

  it('SplStack, SplQueue e SplMinHeap viram pilha, fila e heap', async () => {
    const lista = (campo: string, itens: Raw[]) => array(campo, itens, { evaluateName: undefined });
    const s = await snapshotOf(
      php('<?php\n$p = new SplStack();\necho 1;\n', 3, [
        object('$p', 'SplStack', [int('*SplDoublyLinkedList*flags', 6), lista('*SplDoublyLinkedList*dllist', [int('0', 1), int('1', 2)])]),
        object('$f', 'SplQueue', [int('*SplDoublyLinkedList*flags', 4), lista('*SplDoublyLinkedList*dllist', [text('0', 'a')])]),
        object('$h', 'SplMinHeap', [int('*SplHeap*flags', 0), { name: '*SplHeap*isCorrupted', value: 'false', type: 'bool' }, lista('*SplHeap*heap', [int('0', 1), int('1', 3)])]),
        object('$v', 'SplQueue', [int('*SplDoublyLinkedList*flags', 4), lista('*SplDoublyLinkedList*dllist', [])]),
      ]),
    );
    assert.deepEqual(seen(s), { $p: { stack: ['1', '2'] }, $f: { queue: ['"a"'] }, $h: { heap: ['1', '3'] }, $v: { queue: [] } });
  });

  it('array_push com array_pop é pilha, e com array_shift é fila, inclusive com $v[] = x', async () => {
    const kinds = async (code: string) => {
      const s = await snapshotOf(php(`<?php\n${code}\necho 1;\n`, 3, [array('$v', [int('0', 1), int('1', 2)])]));
      return s.arrays[0]?.kind;
    };
    assert.equal(await kinds('array_push($v, 1); $x = array_pop($v);'), 'stack');
    assert.equal(await kinds('$v[] = 1; $x = array_pop( $v );'), 'stack');
    assert.equal(await kinds('$v[] = 1; $x = array_shift($v);'), 'queue');
    assert.equal(await kinds('$v[] = 1; $x = array_pop($vazio);'), 'list');
    assert.equal(await kinds('$x = array_pop($v);'), 'list');
  });

  it('enum do aluno aparece como a constante', async () => {
    const s = await snapshotOf(php('<?php\nenum Cor { case Azul; }\n$c = Cor::Azul;\necho 1;\n', 4, [object('$c', 'Cor', [text('name', 'Azul')])]));
    assert.deepEqual(seen(s), { $c: 'Cor::Azul' });
  });

  it('erro capturado: o tipo e a mensagem, inclusive de uma classe do aluno', async () => {
    const source = '<?php\nclass SemSaldo extends Exception {}\ntry {\n  saca();\n} catch (SemSaldo $e) {\n  echo $e->getMessage();\n}\n';
    const campos = [text('message', 'faltou'), text('*Exception*string', ''), int('code', 0), text('file', '/x/notas.php')];
    const s = await snapshotOf(php(source, 6, [object('$e', 'SemSaldo', campos)]));
    assert.deepEqual(s.caught, { name: '$e', type: 'SemSaldo', message: 'faltou' });
  });

  it('função guardada na variável e objeto de biblioteca', async () => {
    const s = await snapshotOf(
      php('<?php\n$soma = fn($x) => $x;\necho 1;\n', 3, [
        object('$soma', 'Closure', [text('name', '{closure}')]),
        object('$data', 'DateTime', [text('date', '2026-01-02 00:00:00.000000'), int('timezone_type', 3), text('timezone', 'UTC')]),
      ]),
    );
    assert.equal(s.scalars?.find((v) => v.name === '$soma')?.callable, true);
    assert.equal(seen(s).$data, '2026-01-02 00:00:00.000000');
  });

  it('dentro de um método: quem é o dono, os parâmetros e a constante que ele usa', async () => {
    const source = '<?php\nconst LIMITE = 3;\nclass Conta {\n  public $saldo = 0;\n  function depositar($v) {\n    $this->saldo += min($v, LIMITE);\n  }\n}\n$c = new Conta();\n$c->depositar(5);\n';
    const conta = object('$this', 'Conta', [int('saldo', 0, { evaluateName: '$this->saldo' })]);
    const p = php(source, 6, [conta, int('$v', 5)], {
      frames: [
        { name: 'Conta->depositar', line: 6 },
        { name: '{main}', line: 10 },
      ],
      below: [{ Locals: [object('$c', 'Conta', [int('saldo', 0)], { evaluateName: '$c' })], Superglobals: [], 'User defined constants': [int('LIMITE', 3)] }],
    });
    const s = await snapshotOf(p);
    assert.deepEqual(s.calls?.map((c) => [c.name, c.owner, c.program]), [
      ['<module>', undefined, true],
      ['depositar', 'Conta', undefined],
    ]);
    assert.equal(seen(s).LIMITE, 3);
    assert.deepEqual(seen(s).$this, { Conta: { saldo: '0' } });
    assert.deepEqual(s.calls?.[1].args, ['$v']);
  });

  it('dois arrays iguais não são o mesmo array: em PHP a atribuição copia', async () => {
    const { snapshot, asked } = await stepOf(php('<?php\n$b = $a;\necho 1;\n', 3, [array('$a', [int('0', 1)]), array('$b', [int('0', 1)])], { evaluate: { '$a === $b': 'true' } }));
    assert.equal(snapshot.arrays[0].id, undefined);
    assert.ok(!asked.some((a) => a.startsWith('evaluate')));
  });

  it('avisa a variável que não sabe desenhar, em vez de sumir com ela', async () => {
    const s = await snapshotOf(php('<?php\n$m = new SplObjectStorage();\necho 1;\n', 3, [object('$m', 'SplObjectStorage', [array('storage', [])]), int('$i', 1)]));
    assert.deepEqual(s.unread, [{ name: '$m', type: 'SplObjectStorage' }]);
  });
});
