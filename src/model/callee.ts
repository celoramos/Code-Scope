import { braceFunctions } from './functionAt';
import { IDENT, NAME_START } from './names';
import { parseClasses } from './classes';
import { plainCode } from './plainCode';

/*
 * A função do próprio arquivo que a linha chama. O F10 roda ela inteira de uma vez, e quem está
 * começando não sabe que o F11 existe: o painel oferece entrar.
 */

const DEFINES = {
  python: new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+(${IDENT})`, 'gmu'),
  arrow: new RegExp(`(?:const|let|var)\\s+(${IDENT})\\s*=\\s*(?:async\\s*)?(?:function\\b|\\([^()]*\\)\\s*=>|${IDENT}\\s*=>)`, 'gu'),
};
/** Começo de uma definição: a linha cria a função, não chama. */
const DEFINITION = /^\s*(?:export\s+)?(?:default\s+)?(?:pub\s+)?(?:local\s+)?(?:async\s+)?(?:def|class|function|func|fn)\b/;

let last: { source: string; names: Set<string> } | undefined;

function definedNames(source: string, python: boolean): Set<string> {
  if (last?.source === source) return last.names;
  const names = new Set<string>();
  if (python) for (const m of source.matchAll(DEFINES.python)) names.add(m[1]);
  else {
    for (const f of braceFunctions(source)) {
      // Em "notas.forEach(n -> {", o forEach é da biblioteca.
      if (f.unnamed !== undefined && !/=>\s*$/.test(f.header)) continue;
      const name = new RegExp(`(${IDENT})\\s*(?:<[^<>]*>\\s*)?\\(`, 'u').exec(f.header)?.[1];
      if (name) names.add(name);
    }
    for (const m of source.matchAll(DEFINES.arrow)) names.add(m[1]);
    for (const name of Object.keys(parseClasses(source))) names.add(name);
    names.delete('constructor');
    names.delete('function');
  }
  last = { source, names };
  return names;
}

export function ownCall(code: string | undefined, source: string, python: boolean): string | undefined {
  if (!code || DEFINITION.test(code)) return undefined;
  const names = definedNames(source, python);
  for (const m of plainCode(code, python).matchAll(new RegExp(`${NAME_START}(${IDENT})\\s*\\(`, 'gu'))) if (names.has(m[1])) return m[1];
  return undefined;
}
