const TENTATIVAS = 4;

/**
 * Texto de um arquivo na internet. O GitHub às vezes responde 503 ou corta a conexão, e um arquivo só derrubava
 * os testes de uma linguagem inteira: tenta de novo, com espera. Endereço errado (404) falha na hora.
 */
export async function baixar(url: string, espera = 15_000): Promise<string> {
  for (let tentativa = 1; ; tentativa++) {
    const { texto, erro, passageiro } = await pedir(url);
    if (texto !== undefined) return texto;
    if (!passageiro || tentativa === TENTATIVAS) throw new Error(`${url}: ${erro}`);
    console.log(`${url}: ${erro}; tentativa ${tentativa + 1} em ${(tentativa * espera) / 1000} s.`);
    await new Promise((r) => setTimeout(r, tentativa * espera));
  }
}

async function pedir(url: string): Promise<{ texto?: string; erro?: string; passageiro?: boolean }> {
  try {
    const resposta = await fetch(url);
    if (resposta.ok) return { texto: await resposta.text() };
    return { erro: `HTTP ${resposta.status}`, passageiro: resposta.status >= 500 || resposta.status === 429 };
  } catch (err) {
    // O fetch só diz "fetch failed"; o motivo vem na causa.
    const { message, cause } = err as Error;
    return { erro: cause instanceof Error ? cause.message : message, passageiro: true };
  }
}
