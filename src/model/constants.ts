import { replaceNames } from './forHeader';
import { IDENT } from './names';

/*
 * Nomes que só existem antes de o C compilar: NULL, true e as constantes do #define. O programa pronto não
 * tem mais nenhum deles, então o gdb responde "No symbol N in current context" a uma pergunta como v < N.
 */

const DEFINE = new RegExp(`^[ \\t]*#[ \\t]*define[ \\t]+(${IDENT})[ \\t]+(.+?)[ \\t]*$`, 'gmu');
/** Conta só com números e outras constantes: o que tem chamada, texto ou comando fica de fora. */
const ARITHMETIC = /^[\d.\s()+\-*/%<>&|^~xXa-fA-FuUlL]+$/;
const NUMBER = /^\d+(?:\.\d+)?$/;

/** As constantes do #define que valem um número: "N" => "4", "MAXIMO" => "(4 * 2)". */
export function definedConstants(source: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, name, body] of source.matchAll(DEFINE)) {
    const value = replaceNames(body.replace(/\/\/.*$|\/\*.*?\*\//g, '').trim(), out);
    out.delete(name);
    if (!/\d/.test(value) || !ARITHMETIC.test(value)) continue;
    out.set(name, NUMBER.test(value) || /^\([^()]*\)$/.test(value) ? value : `(${value})`);
  }
  return out;
}

/** Tudo que é preciso trocar para perguntar ao gdb: as constantes do arquivo e as que a linguagem traz. */
export function cConstants(source: string): Map<string, string> {
  return new Map([['NULL', '0'], ['nullptr', '0'], ['true', '1'], ['false', '0'], ...definedConstants(source)]);
}
