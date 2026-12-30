import { parseStatements, type Statement } from './cStatements';
import { masked } from './cTypes';
import { braceFunctions } from './functionAt';
import type { Snapshot } from './snapshot';

/*
 * O gcc marca com a linha do } da função o código que cria e apaga os valores temporários do C++ (v.push_back({"Ana", 20})) e, no
 * fim, com a linha de um array de objetos o código que destrói cada um. O debugger passa por essas linhas no meio de outra, e
 * o programa não foi até lá: o painel continua onde estava, e diz por que a linha mostrada é aquela.
 */

export interface Detour {
  /** No meio de um comando, de volta a ele, ou com a função já terminada. */
  kind: 'command' | 'back' | 'end';
  /** A linha que o debugger mostra. */
  at: number;
}

/** O que se sabe da parada anterior da mesma chamada. */
export type Stopped = Pick<Snapshot, 'line' | 'code' | 'ends' | 'detour'>;

/**
 * Que desvio leva de uma parada a esta linha; undefined quando o programa chegou mesmo nela. earlier: a linha da parada antes
 * daquela, na mesma chamada.
 */
export function detourTo(source: string, line: number, before: Stopped, earlier?: number): Detour['kind'] | undefined {
  const fn = braceFunctions(source).find((f) => f.start <= Math.min(line, before.line) && f.end >= Math.max(line, before.line));
  if (!fn || fn.open === fn.end) return undefined;
  const code = new Body(source, fn);
  const left = LEAVES.test(before.code ?? '');
  const up = line < before.line;
  // Depois do return, só o } da função: subir é destruir o que ela criou.
  if (before.detour?.kind === 'end' ? line === fn.end || left || code.makesArray(line) : left && up) return 'end';
  if (before.ends) return !up ? undefined : earlier === line && code.at(line)?.includes('{') ? 'back' : code.makesArray(line) ? 'end' : undefined;
  if (before.detour?.kind === 'command' && line === before.line) return 'back';
  return line === fn.end && !up && !left && code.leadsOn(before.line) ? 'command' : undefined;
}

/** O programa está no } da função, mas a linha que o levou até lá cria valores temporários: ele ainda pode voltar para ela. */
export const mayGoBack = (prev: Snapshot, next: Snapshot): boolean => next.ends === true && prev.code?.includes('{') === true && /\.(?:cc|cpp|cxx)$/i.test(next.file);

/** Quem sai da função, ou pula para um lugar que só o programa sabe. */
const LEAVES = /\b(?:return|co_return|goto|throw)\b/;
/** Aluno turma[2] = {...}, e não turma[2] = a. */
const ARRAY = /^\s*(?:const\s+|static\s+)*[\p{L}_][\p{L}\p{N}_:]*(?:\s*<.*>)?\s+[\p{L}_][\p{L}\p{N}_]*\s*\[/su;
/** O que não vira código: um tipo, ou uma variável de número sem valor. */
const SILENT = /^\s*(?:$|(?:using|typedef|extern|static_assert)\b|(?:struct|class|union|enum)\b[^=(]*$)/;
const RUNS = /[=({]|\+\+|--|<<|>>|::|\b(?:break|continue|delete)\b/;

/** Por onde se sai de uma linha: pelo comando de baixo, por um break, ou só por outro lugar da função. */
type Exit = 'next' | 'break' | 'more';

/** Os comandos de uma função, com as linhas deles. */
class Body {
  private readonly list: Statement[];
  private readonly starts: number[] = [0];

  constructor(source: string, fn: { open: number; end: number; from: number; to: number }) {
    const text = masked(source);
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) this.starts.push(i + 1);
    const open = this.starts[fn.open - 1] + fn.from + 1;
    this.list = parseStatements(text.slice(open, this.starts[fn.end - 1] + fn.to), open);
  }

  private lineOf(at: number): number {
    return this.starts.filter((s) => s <= at).length;
  }

  private holds(s: Statement, line: number): boolean {
    return this.lineOf(s.from) <= line && this.lineOf(s.to - 1) >= line;
  }

  /** O comando simples desta linha. */
  at(line: number): string | undefined {
    const find = (list: readonly Statement[]): string | undefined => {
      const s = list.find((x) => this.holds(x, line));
      if (!s) return undefined;
      if (s.kind === 'simple') return s.code;
      return find(s.kind === 'block' ? s.body : s.kind === 'if' ? [s.then, ...(s.other ? [s.other] : [])] : [s.body]);
    };
    return find(this.list);
  }

  makesArray(line: number): boolean {
    return ARRAY.test(this.at(line) ?? '');
  }

  /** Depois desta linha a função ainda tem o que rodar, antes de chegar ao }? */
  leadsOn(line: number): boolean {
    const exits = this.exits(this.list, line);
    return exits.size > 0 && !exits.has('next');
  }

  private exits(list: readonly Statement[], line: number): Set<Exit> {
    const k = list.map((s) => this.holds(s, line)).lastIndexOf(true);
    if (k < 0) return new Set();
    const out = this.exitsOf(list[k], line);
    if (out.has('next') && list.slice(k + 1).some(runs)) {
      out.delete('next');
      out.add('more');
    }
    return out;
  }

  private exitsOf(s: Statement, line: number): Set<Exit> {
    switch (s.kind) {
      case 'simple':
        return new Set([/\bbreak\b/.test(s.code) ? 'break' : /\bcontinue\b/.test(s.code) ? 'more' : 'next']);
      case 'block':
        return this.exits(s.body, line);
      case 'if': {
        const sides = [s.then, ...(s.other ? [s.other] : [])];
        const out = new Set(sides.flatMap((side) => (this.holds(side, line) ? [...this.exitsOf(side, line)] : [])));
        // No cabeçalho: a condição falsa passa direto, se não houver else.
        if (this.lineOf(s.from) === line || out.size === 0) out.add(s.other && runs(s.other) ? 'more' : 'next');
        return out;
      }
      case 'loop':
      case 'each': {
        const inside = this.exitsOf(s.body, line);
        const out = new Set<Exit>([...inside].map((e) => (e === 'break' ? 'next' : 'more')));
        // O laço acaba no cabeçalho dele, e o do...while, na última linha.
        const test = s.kind === 'loop' && s.after ? this.lineOf(s.to - 1) : this.lineOf(s.from);
        if (test === line || inside.size === 0) out.add('next');
        return out;
      }
      case 'maybe': {
        const inside = this.exitsOf(s.body, line);
        return new Set<Exit>(inside.size === 0 ? ['next'] : [...inside].flatMap((e): Exit[] => (e === 'break' && s.word === 'switch' ? ['next'] : [e])));
      }
    }
  }
}

function runs(s: Statement): boolean {
  switch (s.kind) {
    case 'simple':
      return !SILENT.test(s.code) && (RUNS.test(s.code) || LEAVES.test(s.code));
    case 'block':
      return s.body.some(runs);
    case 'maybe':
      return s.word === 'switch';
    default:
      return true;
  }
}
