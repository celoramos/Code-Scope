import * as assert from 'node:assert/strict';
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import { sameStop } from '../../src/model/sameStop';
import type { Snapshot } from '../../src/model/snapshot';
import { api, debugFile, invisibleDetails, lastRunEnded, samplesRoot } from './helpers';

/*
 * PHP, Ruby, Rust, Dart e Lua nos debuggers reais, com o mesmo programa em cada uma. As extensões de
 * debug e as ferramentas (php com o Xdebug, ruby, rustc, dart) vêm de fora: o job "Outras linguagens" do
 * CI instala tudo, e aqui a linguagem que faltar é pulada. CODE_SCOPE_LANGUAGES diz quais não podem faltar.
 */

interface Language {
  name: string;
  dir: string;
  file: string;
  extension: string;
  tool?: string;
  /** A primeira linha é a do main; as outras ficam dentro de depositar, busca e fatorial. */
  lines: [number, ...number[]];
  /** O rdbg pula linhas no F10 depois de um breakpoint dentro de uma função. */
  step?: 'stepInto';
  /** O nome do objeto dono do método. */
  self: string;
  /** Em Lua, a primeira posição é a 1. */
  first?: 1;
  config: (file: string) => Omit<vscode.DebugConfiguration, 'name' | 'request'>;
  before?: (file: string) => Promise<void>;
  /** Só roda quando CODE_SCOPE_LANGUAGES pede. O debugger não informa tudo: vale que o painel não mostre nada errado. */
  partial?: true;
  /** O último comando do main, de onde o programa segue sem parar. Sem isto, o F10 vai até o fim. */
  last?: RegExp;
}

const exe = process.platform === 'win32' ? '.exe' : '';
/** Sem travar o editor enquanto compila: com o extension host parado, a conexão do debugger anterior cai. */
const rust = (toolchain?: string) => {
  const program = path.resolve(__dirname, `conta-rust${toolchain ? '-msvc' : ''}${exe}`);
  return {
    dir: 'rust',
    file: 'conta.rs',
    extension: 'vadimcn.vscode-lldb',
    tool: 'rustc',
    lines: [41, 11, 19, 31] as [number, ...number[]],
    self: 'self',
    config: () => ({ type: 'lldb', program, sourceLanguages: ['rust'] }),
    // Depois do main o CodeLLDB para no código de máquina, e no Windows (MSVC) ele caiu ao mostrá-lo.
    last: /^println!/,
    before: async (file: string) => void (await promisify(cp.execFile)(find('rustc') as string, [...(toolchain ? [`+${toolchain}`] : []), '-g', '--edition', '2021', '-o', program, file])),
  };
};

function find(name: string): string | undefined {
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const ext of ['.exe', '.bat', '.cmd', '']) {
      const p = path.join(d, name + ext);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
  }
  return undefined;
}

/** Antes de achar o SDK, a extensão do Dart recusa o debug ("Unknown debuggerType"), e ela não diz quando achou. */
async function dartReady() {
  await vscode.extensions.getExtension('dart-code.dart-code')?.activate();
  await new Promise((r) => setTimeout(r, 4000));
}

const LANGUAGES: Language[] = [
  {
    name: 'PHP',
    dir: 'php',
    file: 'conta.php',
    extension: 'xdebug.php-debug',
    tool: 'php',
    lines: [35, 8, 15, 26],
    self: '$this',
    config: (program) => ({
      type: 'php',
      program,
      port: 0,
      runtimeExecutable: find('php'),
      runtimeArgs: ['-dxdebug.start_with_request=yes'],
      env: { XDEBUG_MODE: 'debug,develop', XDEBUG_CONFIG: 'client_port=${port}' },
      xdebugSettings: { breakpoint_include_return_value: 0 },
    }),
  },
  {
    name: 'Ruby',
    dir: 'ruby',
    file: 'conta.rb',
    extension: 'koichisasada.vscode-rdbg',
    tool: 'rdbg',
    lines: [36],
    step: 'stepInto',
    self: 'self',
    // Só o nome do arquivo: a extensão corta o comando nos espaços, e o caminho pode ter um.
    config: (file) => ({ type: 'rdbg', script: path.basename(file), useBundler: false, useTerminal: false, askParameters: false, rdbgPath: find('rdbg') }),
  },
  { name: 'Rust', ...rust() },
  { name: 'Rust (MSVC)', ...rust('stable-x86_64-pc-windows-msvc'), partial: true },
  { name: 'Dart', dir: 'dart', file: 'conta.dart', extension: 'dart-code.dart-code', tool: 'dart', lines: [34, 7, 14, 25], self: 'this', config: (program) => ({ type: 'dart', program }), before: dartReady },
  { name: 'Lua', dir: 'lua', file: 'conta.lua', extension: 'actboy168.lua-debug', lines: [37, 11, 17, 28], self: 'self', first: 1, config: (program) => ({ type: 'lua', program, console: 'internalConsole', stopOnEntry: false }) },
];

const required = new Set((process.env.CODE_SCOPE_LANGUAGES ?? '').split(',').filter(Boolean));
/** No PHP, as variáveis levam cifrão. */
const plain = (name: string) => name.replace(/^\$/, '');

describe('Outras linguagens real', function () {
  this.timeout(180_000);

  for (const l of LANGUAGES) {
    if (l.partial && !required.has(l.name)) continue;
    it(`${l.name}: objeto, busca, recursão, dicionário, pilha e laço`, async function () {
      const missing = !vscode.extensions.getExtension(l.extension) ? l.extension : l.tool && !find(l.tool) ? l.tool : undefined;
      if (missing) {
        assert.ok(!required.has(l.name), `${l.name}: falta ${missing}`);
        return this.skip();
      }
      const file = path.join(samplesRoot, l.dir, l.file);
      const errors: string[] = [];
      (await api()).onPost((m) => m.type === 'error' && errors.push(m.text));
      const snaps = await debugFile({
        file,
        breakpointLine: l.lines[0],
        moreBreakpoints: l.lines.slice(1),
        steps: 120,
        step: l.step,
        until: l.last && ((s) => (l.last as RegExp).test(s.code ?? '')),
        config: { name: l.name, request: 'launch', cwd: path.dirname(file), ...l.config(file) } as unknown as vscode.DebugConfiguration,
        before: l.before && (() => (l.before as NonNullable<Language['before']>)(file)),
        dump: `linguagem-${l.dir}${l.partial ? '-msvc' : ''}`,
      });
      const seen = (name: string) => snaps.map((s) => valueOf(s, name)).filter((v) => v !== undefined);
      const context = () => `\n${snaps.map((s) => `L${s.line} ${s.code} | ${JSON.stringify([s.pointers, s.scalars, s.unread])}`).join('\n').slice(0, 4000)}\n${[...invisibleDetails].join('\n').slice(0, 1500)}`;

      // O objeto aparece dentro do método, muda lá e continua o mesmo quando o método volta.
      const inside = snaps.filter((s) => s.calls?.at(-1)?.name === 'depositar');
      assert.ok(inside.some((s) => fieldOf(s, l.self, 'saldo') === '0') && inside.some((s) => fieldOf(s, l.self, 'saldo') === '10'), `saldo dentro de depositar${context()}`);
      assert.equal(fieldOf(snaps.at(-1), 'conta', 'saldo'), '10', `conta no fim${context()}`);

      assert.deepEqual([seen('posicao').at(-1), seen('f').at(-1), seen('nome').at(-1)], [l.first ? '2' : '1', '6', 'Ana'], context());
      const idades = snaps.flatMap((s) => (s.maps ?? []).filter((m) => plain(m.name) === 'idades')).at(-1);
      assert.deepEqual(idades?.entries.map((e) => `${unquoted(e.key)}=${e.value}`).sort(), ['Ana=20', 'Bia=31', 'Caio=18'], `idades${context()}`);
      const pratos = snaps.flatMap((s) => s.arrays.filter((a) => plain(a.name) === 'pratos'));
      assert.ok(pratos.some((a) => a.kind === 'stack' && a.values.join() === '1,2'), `pratos: ${JSON.stringify(pratos)}`);
      assert.deepEqual([...new Set(seen('total'))], ['0', '1', '2'], context());

      assert.deepEqual(errors, [], 'erros mostrados no painel');
      assert.doesNotMatch(JSON.stringify(snaps), /not available|failed to evaluate/, 'texto do debugger no lugar de um valor');
      if (l.partial) return;

      // A condição diz antes o que vai acontecer: 3 não é o alvo, 4 é.
      const tests = snaps.filter((s) => s.calls?.at(-1)?.name !== 'fatorial' && /^if\b.*alvo/.test(s.code ?? '')).map((s) => s.condition?.result);
      assert.deepEqual(tests, [false, true], `as condições da busca${context()}`);
      assert.ok(snaps.some((s) => s.calls?.filter((c) => c.name === 'fatorial').length === 3), `a recursão não chegou a 3 chamadas${context()}`);

      assert.deepEqual(snaps.flatMap((s) => [...(s.unread ?? []), ...(s.missing ?? [])]), [], 'variáveis que o painel não soube ler');
      const repeated = snaps.filter((s, k) => sameStop(snaps[k - 1], s)).map((s) => s.line);
      assert.deepEqual(repeated, [], 'paradas repetidas na mesma linha');
      assert.ok(lastRunEnded, 'o programa não chegou ao fim');
    });
  }
});

const unquoted = (text: string) => text.replace(/^(["'])(.*)\1$/, '$2');

function valueOf(s: Snapshot, name: string): string | undefined {
  const v = s.pointers.find((p) => plain(p.name) === name)?.value ?? s.scalars?.find((x) => plain(x.name) === name)?.value;
  return v === undefined ? undefined : unquoted(String(v));
}

/** O campo de um objeto; no Ruby ele leva um @. */
function fieldOf(s: Snapshot | undefined, variable: string, field: string): string | undefined {
  const ref = s?.refs?.find((r) => r.name === variable || plain(r.name) === variable)?.ref;
  return s?.heap?.find((o) => o.id === ref)?.fields.find((f) => f.name.replace(/^@/, '') === field)?.value;
}
