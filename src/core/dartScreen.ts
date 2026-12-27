/**
 * No terminal, o debugger do Dart não conta o que o programa escreve. A máquina virtual conta, a quem pedir: o
 * endereço dela vem num evento do debugger, e a conversa é JSON-RPC por WebSocket, só dentro desta máquina.
 */
export function listenDart(uri: string, printed: (text: string) => void): () => void {
  const local = /^(?:ws|http):\/\/(?:127\.0\.0\.1|localhost|\[::1\])[:/]/.test(uri);
  // O WebSocket veio com o Node 22: num editor mais antigo, o texto fica só no terminal.
  if (!local || typeof WebSocket === 'undefined') return () => undefined;
  const socket = new WebSocket(uri.replace(/^http/, 'ws'));
  const decoder = new TextDecoder();
  socket.onopen = () => socket.send(JSON.stringify({ jsonrpc: '2.0', id: '1', method: 'streamListen', params: { streamId: 'Stdout' } }));
  socket.onmessage = (message) => {
    const text = dartWrote(String(message.data), decoder);
    if (text) printed(text);
  };
  return () => socket.close();
}

/** O texto de um aviso "WriteEvent"; as outras mensagens não têm bytes. */
export function dartWrote(message: string, decoder = new TextDecoder()): string {
  const { params } = JSON.parse(message) as { params?: { event?: { bytes?: string } } };
  const bytes = params?.event?.bytes;
  return bytes ? decoder.decode(Buffer.from(bytes, 'base64'), { stream: true }) : '';
}
