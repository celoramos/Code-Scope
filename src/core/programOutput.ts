/*
 * O que o programa escreve na tela entre uma parada e outra. O debugger manda aos pedaços ("Olá," e
 * depois " Ana") e mistura avisos dele: só o stdout é do programa.
 */

/** Texto guardado por passo: um laço que escreve sem parar não pode encher a sessão. */
const MAX_TEXT = 4000;
/** Um traceback inteiro cabe; o que interessa é o fim dele. */
const MAX_ERRORS = 8000;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export class ProgramOutput {
  private text = '';
  private failure = '';

  /** true quando o pedaço é do programa. */
  add(category: string | undefined, text: string | undefined): boolean {
    if (category === 'stderr' && text) this.failure = (this.failure + text.replace(ANSI, '').replace(/\r\n/g, '\n')).slice(-MAX_ERRORS);
    if (category !== 'stdout' || !text) return false;
    this.text = (this.text + text.replace(ANSI, '').replace(/\r\n/g, '\n')).slice(-MAX_TEXT);
    return true;
  }

  /** O que chegou desde a última vez. */
  take(): string | undefined {
    const text = this.text;
    this.text = '';
    return text || undefined;
  }

  /** A linha que ficou aberta: a pergunta do input("Nome? "). */
  get question(): string | undefined {
    return this.text.slice(this.text.lastIndexOf('\n') + 1).trim() || undefined;
  }

  /** As mensagens de erro da linguagem, que não são da tela do programa. */
  get errors(): string {
    return this.failure;
  }

  clear(): void {
    this.text = '';
    this.failure = '';
  }
}
