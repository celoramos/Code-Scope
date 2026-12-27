import * as fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

/** O painel guarda bem menos que isto por passo. */
const MAX_READ = 64 * 1024;

/**
 * O arquivo em que o programa escreve, quando o debugger não conta ao painel a saída dele. A leitura é síncrona:
 * o que o programa escreveu antes de parar entra no passo daquela parada.
 */
export class ScreenFile {
  private seen = 0;
  private decoder = new StringDecoder('utf8');

  constructor(readonly file: string) {}

  /** O que chegou desde a última leitura. */
  read(): string {
    let fd: number | undefined;
    try {
      fd = fs.openSync(this.file, 'r');
      const size = fs.fstatSync(fd).size;
      if (size - this.seen > MAX_READ) {
        this.seen = size - MAX_READ;
        this.decoder = new StringDecoder('utf8');
      }
      const bytes = Buffer.alloc(size - this.seen);
      const count = fs.readSync(fd, bytes, 0, bytes.length, this.seen);
      this.seen += count;
      return this.decoder.write(bytes.subarray(0, count));
    } catch {
      return ''; // O programa ainda não abriu o arquivo.
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
}
