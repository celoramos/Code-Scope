/*
 * Uma execução dentro de um endereço. Vai depois do #, que o navegador não manda ao servidor: quem hospeda
 * a página não recebe nem o código nem os passos.
 */
import { deflateRawSync } from 'node:zlib';
import { MARK } from './openLink';

export { openLink } from './openLink';

export function linkFor(page: string, session: string): string {
  return `${page}#${MARK}${deflateRawSync(session, { level: 9 }).toString('base64url')}`;
}
