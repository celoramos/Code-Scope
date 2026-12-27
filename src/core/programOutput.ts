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

const afterBreak = (text: string) => text.slice(text.lastIndexOf('\n') + 1);

export class ProgramOutput {
  private text = '';
  /** A linha que ainda não acabou, mesmo que já tenha entrado num passo. */
  private line = '';
  private failure = '';

  /** true quando o pedaço é do programa. */
  add(category: string | undefined, text: string | undefined): boolean {
    if (category === 'stderr' && text) this.failure = (this.failure + text.replace(ANSI, '').replace(/\r\n/g, '\n')).slice(-MAX_ERRORS);
    if (category !== 'stdout' || !text) return false;
    const plain = text.replace(ANSI, '').replace(/\r\n/g, '\n');
    this.text = (this.text + plain).slice(-MAX_TEXT);
    this.line = afterBreak(this.line + plain).slice(-MAX_TEXT);
    return true;
  }

  /** O que chegou desde a última vez. */
  take(): string | undefined {
    const text = this.text;
    this.text = '';
    return text || undefined;
  }

  /** A linha que ficou aberta: a pergunta do input("Nome? "), ou do print que veio antes dele. */
  get question(): string | undefined {
    return this.line.trim() || undefined;
  }

  /** O texto deste passo deixou uma linha aberta. */
  get leftOpen(): boolean {
    return afterBreak(this.text).trim() !== '';
  }

  /** As mensagens de erro da linguagem, que não são da tela do programa. */
  get errors(): string {
    return this.failure;
  }

  clear(): void {
    this.text = this.line = '';
    this.failure = '';
  }
}
