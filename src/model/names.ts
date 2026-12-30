/*
 * Nomes do código do aluno, com acento: quem aprende em português escreve class Nó,
 * início, posição e índices. O \w e o \b do JavaScript só conhecem letras sem acento:
 * "posição" virava "posi", "índices" não começava num \b e "pilhaé" tinha um no meio.
 * Todos pedem a flag u na expressão.
 */

/** Nome de classe ou variável. */
export const IDENT = '[\\p{L}_$][\\p{L}\\p{N}_$]*';

/** Um nome ou o caminho até um campo: notas, this.notas, @notas. */
export const FIELD_PATH = `@?${IDENT}(?:\\.@?${IDENT})*`;

/** Letra que pode estar num nome. */
export const NAME_CHAR = '[\\p{L}\\p{N}_$]';

/** No lugar de \b antes de um nome: o caractere anterior não é parte de outro nome. */
export const NAME_START = '(?<![\\p{L}\\p{N}_$])';

/** No lugar de \b depois de um nome. */
export const NAME_END = '(?![\\p{L}\\p{N}_$])';

/** O nome (ou o caminho: this.itens, turma[0].notas) como texto comum dentro de uma expressão. */
export const literal = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Onde o nome aparece no código, inteiro; -1 quando não aparece. */
export function whereNamed(code: string, name: string): number {
  return code.search(new RegExp(`${NAME_START}${literal(name)}${NAME_END}`, 'u'));
}

export const usesName = (code: string, name: string): boolean => whereNamed(code, name) >= 0;

/** O código com os campos escritos como nas frases do painel: $this->itens e p->itens viram $this.itens e p.itens. */
export const dotted = (code: string, file: string): string => (/\.(?:php|c|cc|cpp|cxx|h|hh|hpp)$/i.test(file) ? code.replace(/\??->/g, '.') : code);
