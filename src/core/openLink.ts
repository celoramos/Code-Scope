/* A parte do link que roda no navegador; quem escreve o link é shareLink.ts, no editor. */

export const MARK = 's=';
/** Um endereço pequeno pode inflar para gigabytes: passou disso, não é uma execução. */
const MAX_BYTES = 20_000_000;

/** A sessão que está no endereço; undefined quando não há, ou quando ele chegou cortado. */
export async function openLink(hash: string): Promise<string | undefined> {
  const text = hash.replace(/^#/, '');
  if (!text.startsWith(MARK)) return undefined;
  try {
    const binary = atob(text.slice(MARK.length).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    // O erro de um endereço cortado aparece na leitura, logo abaixo.
    void writer.write(bytes).catch(() => {});
    void writer.close().catch(() => {});
    const reader = (stream.readable as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let out = '';
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out + decoder.decode();
      size += value.length;
      if (size > MAX_BYTES) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      out += decoder.decode(value, { stream: true });
    }
  } catch {
    return undefined;
  }
}
