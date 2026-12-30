import { dotted, literal, NAME_END, NAME_START, usesName } from './names';

/*
 * A linha que rodou fez o nome apontar para outra lista, ou mexeu na que ele já tinha? Os debuggers do
 * JavaScript e do Python não mostram a identidade das listas, então quem responde é o código:
 * "for vs in g.values()" e "linha = m[i]" trocam de lista, "vs[0] = 3" e "vs.append(3)" mudam a mesma.
 */

/** O que vem entre o for e o "in", "of", ":" ou "range": as variáveis que cada volta preenche. */
const FOR_EACH = /\b(?:for|foreach)\b\s*(?:await\s*)?\(?\s*([^;]*?)\s*(?:\bof\b|\bin\b|:?=\s*range\b|(?<!:):(?![:=]))/gu;
/** Nestas, a = b copia os itens para dentro da lista que já existia. */
const COPIES = /\.(?:c|cc|cpp|cxx|h|hpp|go)$/i;

export function rebinds(line: string | undefined, name: string, file: string): boolean {
  const code = line && dotted(line, file);
  if (!code || !usesName(code, name)) return false;
  if ([...code.matchAll(FOR_EACH)].some((m) => usesName(m[1], name))) return true;
  if (COPIES.test(file)) return false;
  // "vs = g[u]", com ou sem tipo. "vs == x", "vs => x", "self.vs = x" e "f(vs=x)" não são isso.
  const assignment = new RegExp(`(?<!\\.)${NAME_START}${literal(name)}${NAME_END}\\s*(?::\\s*[^=;(){}]+)?=(?![=>])\\s*([^;]*)`, 'gu');
  // "p = p.prox" e "n = n[c] ||= {}": o que está guardado num caminho dela é outra coisa. "v = v[1:]" e
  // "v = v.slice(1)" também criam outra lista, mas ali o que saiu da antiga é o que ajuda a entender.
  const path = new RegExp(`^\\(?${literal(name)}(?:\\.[\\p{L}_$][\\p{L}\\p{N}_$]*|\\[[^\\]:]+\\])+\\s*(?:$|[)}]|\\|\\||\\?\\?)`, 'u');
  return [...code.matchAll(assignment)].some((m) => depth(code.slice(0, m.index)) === 0 && (!usesName(m[1], name) || path.test(m[1].trim())));
}

function depth(code: string): number {
  return (code.match(/\(/g) ?? []).length - (code.match(/\)/g) ?? []).length;
}
