import * as assert from 'node:assert/strict';
import { pickAdapter } from '../src/debug/adapters';
import { seen, snapshotOf, stepOf, type FakeProgram, type Paging, type Raw } from './debuggerFalso';

/*
 * Rust pelo CodeLLDB (vadimcn.vscode-lldb 1.12, sessão "lldb"): formatos copiados da sessão real, com o
 * rustc no PATH (é de onde o CodeLLDB tira os leitores de Vec, HashMap e String).
 */

let address = 0x1000;
const raw = (type: string): Raw => ({ name: '[raw]', value: type, kids: [] });
const at = (name: string, type: string, value: string, extra: Partial<Raw> = {}): Raw => ({ name, type, value, evaluateName: name, memoryReference: `0x${(address += 64).toString(16)}`, ...extra });
const int = (name: string, n: number) => at(name, 'int', String(n));
const text = (name: string, s: string) => at(name, 'alloc::string::String', `"${s}"`, { kids: [at('[0]', 'unsigned char', "'a'")] });
const seq = (name: string, type: string, items: Raw[]): Raw => at(name, type, `size=${items.length}`, { kids: [...items.map((v, i) => ({ ...v, name: `[${i}]`, evaluateName: `${name}[${i}]` })), raw(type)] });
const vec = (name: string, items: Raw[]) => seq(name, 'alloc::vec::Vec<int, alloc::alloc::Global>', items);
const map = (name: string, entries: [Raw, Raw][]) =>
  seq(
    name,
    'std::collections::hash::map::HashMap<alloc::string::String, int, std::hash::random::RandomState, alloc::alloc::Global>',
    entries.map(([k, v]) => at('', '(alloc::string::String, i32)', `(${k.value}, ${v.value})`, { kids: [{ ...k, name: '0' }, { ...v, name: '1' }] })),
  );
const none = (name: string, of = 'i32') => at(name, `core::option::Option<${of}>`, 'None', { kids: [raw('Option')] });
const some = (name: string, inner: Raw, of = 'i32') => at(name, `core::option::Option<${of}>`, `Some(${inner.value})`, { kids: [{ ...inner, name: '0', evaluateName: `${name}.0` }, raw('Option')] });
const struct = (name: string, type: string, fields: Raw[], extra: Partial<Raw> = {}): Raw => at(name, type, `{${fields.map((f) => `${f.name}:${f.value}`).join(', ')}}`, { kids: fields.map((f) => ({ ...f, evaluateName: `${name}.${f.name}` })), ...extra });

const rust = (source: string, line: number, locals: Raw[], extra: Partial<FakeProgram> = {}): FakeProgram => ({
  type: 'lldb',
  file: '/x/notas.rs',
  source,
  line,
  frame: 'notas::main',
  scopes: { Local: locals, Static: [], Global: [], Registers: [{ name: 'General Purpose Registers', value: '', kids: [] }] },
  pages: (v: Raw, p: Paging) => (v.kids ?? []).slice(p.start ?? 0, p.count ? (p.start ?? 0) + p.count : undefined),
  ...extra,
});
const MAIN = 'fn main() {\n    println!("oi");\n}\n';

describe('Rust (formatos do CodeLLDB real)', () => {
  it('o mesmo debugger serve ao C e ao Rust: quem decide é o arquivo', () => {
    assert.equal(pickAdapter('lldb', '/x/main.rs').id, 'rust');
    assert.equal(pickAdapter('cppvsdbg', '/x/main.rs').id, 'rust');
    assert.equal(pickAdapter('lldb', '/x/main.c').id, 'c');
    assert.equal(pickAdapter('cppdbg', '/x/main').id, 'c');
  });

  it('Vec, HashMap, HashSet, VecDeque, fatia, texto e números', async () => {
    const s = await snapshotOf(
      rust(MAIN, 2, [
        vec('notas', [int('', 7), int('', 9)]),
        vec('vazia', []),
        seq('fatia', '&[i32]', [int('', 1)]),
        at('fixo', 'int[3]', '{1, 2, 3}', { indexedVariables: 3, kids: [int('[0]', 1), int('[1]', 2), int('[2]', 3)] }),
        map('idade', [[text('', 'Ana'), int('', 20)]]),
        map('vazio', []),
        seq('vistos', 'std::collections::hash::set::HashSet<int, std::hash::random::RandomState, alloc::alloc::Global>', [int('', 1), int('', 2)]),
        text('nome', 'Ana'),
        at('fixa', '&str', '"oi"', { kids: [] }),
        at('media', 'double', '8.5'),
        at('ok', 'bool', 'true'),
        at('letra', 'char32_t', "U+0078 'x'"),
        at('grande', 'unsigned long long', '4'),
        at('fecha', 'notas::main::{closure_env#0}', '{}'),
        int('i', 1),
      ]),
    );
    assert.deepEqual(seen(s), {
      notas: ['7', '9'],
      vazia: [],
      fatia: ['1'],
      fixo: ['1', '2', '3'],
      idade: { '"Ana"': '20' },
      vazio: {},
      vistos: { set: ['1', '2'] },
      nome: '"Ana"',
      fixa: '"oi"',
      media: '8.5',
      ok: 'true',
      letra: "'x'",
      grande: 4,
      fecha: 'function',
      i: 1,
    });
  });

  it('Option, Result, tupla, enum e referência para um número', async () => {
    const source = 'enum Forma { Circulo(f64), Nada }\nfn main() {\n    println!("oi");\n}\n';
    const s = await snapshotOf(
      rust(source, 3, [
        none('nada'),
        some('algo', int('', 2)),
        at('r', 'core::result::Result<i32, alloc::string::String>', 'Err("zero")', { kids: [text('0', 'zero'), raw('Result')] }),
        at('par', '(i32, &str)', '(1, "um")', { kids: [int('0', 1), at('1', '&str', '"um"')] }),
        at('f', 'notas::Forma', 'Circulo(1.5)', { kids: [at('0', 'double', '1.5'), raw('Forma')] }),
        at('g', 'notas::Forma', 'Nada', { kids: [raw('Forma')] }),
        at('n', 'int *', '0', { kids: [int('*n', 0)] }),
        some('maybe', vec('', [int('', 1), int('', 2)]), 'Vec'),
      ]),
    );
    assert.deepEqual(seen(s), { nada: 'None', algo: 'Some(2)', r: 'Err("zero")', par: '(1, "um")', f: 'Circulo(1.5)', g: 'Nada', n: 0, maybe: 'Some([1, 2])' });
  });

  it('struct do aluno, Box dentro de Option e a referência para o mesmo objeto', async () => {
    const source = 'struct Arv { valor: i32, esq: Option<Box<Arv>>, dir: Option<Box<Arv>> }\nfn main() {\n    println!("oi");\n}\n';
    const BOX = 'alloc::boxed::Box<notas::Arv, alloc::alloc::Global>';
    const filho = struct('arv.esq.0', 'notas::Arv *', [int('valor', 3), none('esq', BOX), none('dir', BOX)]);
    const arv = struct('arv', 'notas::Arv', [some('esq', filho, BOX), none('dir', BOX), int('valor', 5)], { memoryReference: '0x9000' });
    // O primeiro campo mora no mesmo endereço do objeto: o tipo é que separa os dois.
    (arv.kids as Raw[])[0].memoryReference = '0x9000';
    const no: Raw = { ...arv, name: 'no', evaluateName: 'no', type: 'notas::Arv *' };
    const s = await snapshotOf(rust(source, 3, [arv, no]));
    assert.equal(s.heap?.length, 2);
    assert.deepEqual(s.heap?.[0].fields.map((f) => [f.name, f.value]), [
      ['esq', 'Arv'],
      ['dir', 'None'],
      ['valor', '5'],
    ]);
    assert.equal(s.heap?.[0].fields[0].ref, s.heap?.[1].id);
    assert.equal(s.heap?.[0].fields[1].ref, null);
    const [a, b] = s.refs ?? [];
    assert.equal(a.ref, b.ref);
  });

  it('Rc: duas variáveis no mesmo objeto; RefCell mostra o que guarda', async () => {
    const source = 'struct Viz { nome: String, itens: RefCell<Vec<i32>> }\nfn main() {\n    println!("oi");\n}\n';
    const cell = at('itens', 'core::cell::RefCell<alloc::vec::Vec<i32, alloc::alloc::Global> >', 'borrow=0', { kids: [vec('value', [int('', 1)]), raw('RefCell')] });
    const rc = (name: string): Raw => at(name, 'alloc::rc::Rc<notas::Viz, alloc::alloc::Global>', 'strong=2, weak=0', { kids: [struct('value', 'notas::Viz', [text('nome', 'a'), cell], { memoryReference: '0x7000' }), raw('Rc')] });
    const s = await snapshotOf(rust(source, 3, [rc('a'), rc('b')]));
    assert.deepEqual(seen(s), { a: { Viz: { nome: '"a"', itens: '[1]' } }, b: { Viz: { nome: '"a"', itens: '[1]' } } });
    assert.equal(s.refs?.[0].ref, s.refs?.[1].ref);
    assert.equal(s.heap?.length, 1);
  });

  it('nomes das chamadas, sem o módulo; static usado pela função', async () => {
    const source = 'static TOTAL: i32 = 10;\nstruct Conta { saldo: i32 }\nimpl Conta {\n    fn deposita(&mut self, v: i32) -> i32 {\n        self.saldo += v + TOTAL;\n        self.saldo\n    }\n}\nfn main() {\n    let mut c = Conta { saldo: 0 };\n    c.deposita(5);\n}\n';
    const conta = (name: string, type: string) => struct(name, type, [int('saldo', 0)], { memoryReference: '0x8000' });
    const s = await snapshotOf(
      rust(source, 5, [], {
        frames: [
          { name: '<notas::Conta>::deposita', line: 5 },
          { name: 'notas::main', line: 11 },
          { name: 'core::ops::function::FnOnce::call_once', line: 6, presentationHint: 'subtle', source: { name: '@core', sourceReference: 1002 } } as never,
        ],
        scopes: { Local: [conta('self', 'notas::Conta *'), int('v', 5)], Static: [{ ...int('TOTAL', 10), name: 'notas::TOTAL', evaluateName: 'notas::TOTAL' }, at('<hashbrown::raw as core>::{vtable}', 'x', '{}', { kids: [] })], Global: [] },
        below: [{ Local: [conta('c', 'notas::Conta')] }],
      }),
    );
    assert.deepEqual(seen(s), { self: { Conta: { saldo: '0' } }, v: 5, TOTAL: 10 });
    assert.deepEqual(
      s.calls?.map((c) => [c.name, c.owner, c.args]),
      [
        ['main', undefined, []],
        ['deposita', 'Conta', ['v']],
      ],
    );
  });

  it('depois do fim do main não há passo', async () => {
    const p = rust(MAIN, 6, [], { frames: [{ name: 'core::ops::function::FnOnce::call_once', line: 6, presentationHint: 'subtle', source: { name: '@core', sourceReference: 1002 } } as never] });
    await assert.rejects(stepOf(p), /não virou passo/);
  });

  it('coleção que o CodeLLDB não sabe abrir entra no aviso', async () => {
    const s = await snapshotOf(rust(MAIN, 2, [at('ord', 'alloc::collections::btree::map::BTreeMap<alloc::string::String, int, alloc::alloc::Global>', '{root:Some({height:0}), length:1}', { kids: [at('root', 'x', 'y', { kids: [] })] })]));
    assert.deepEqual(s.unread, [{ name: 'ord', type: 'BTreeMap' }]);
  });

  it('push com pop é pilha; VecDeque com pop_front é fila', async () => {
    const source = 'fn main() {\n    p.push(1);\n    p.pop();\n    f.push_back(1);\n    f.pop_front();\n    println!("oi");\n}\n';
    const s = await snapshotOf(rust(source, 6, [vec('p', [int('', 1)]), seq('f', 'alloc::collections::vec_deque::VecDeque<int, alloc::alloc::Global>', [int('', 1)])]));
    assert.deepEqual(seen(s), { p: { stack: ['1'] }, f: { queue: ['1'] } });
  });

  it('while sem parênteses: o corpo e a condição', async () => {
    const source = 'fn main() {\n    while k < 2 {\n        k += 1;\n    }\n}\n';
    const s = await snapshotOf(rust(source, 2, [int('k', 0)], { evaluate: { 'k < 2': 'true' } }));
    assert.deepEqual(s.block, { from: 3, to: 4 });
    assert.equal(s.condition?.keyword, 'while');
    assert.equal(s.condition?.result, true);
  });
});
