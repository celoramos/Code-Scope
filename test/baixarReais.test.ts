import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { baixar } from './reais/baixar';

/** Servidor local que dá uma resposta da lista a cada pedido ("corta" fecha a conexão) e repete a última. */
async function servidor(respostas: (number | 'corta')[], usar: (url: string, pedidos: () => number) => Promise<void>) {
  let pedidos = 0;
  const server = http.createServer((req, res) => {
    const resposta = respostas[Math.min(pedidos++, respostas.length - 1)];
    if (resposta === 'corta') req.socket.destroy();
    else res.writeHead(resposta).end(resposta === 200 ? 'print("oi")' : '');
  });
  await new Promise<void>((pronto) => server.listen(0, '127.0.0.1', pronto));
  try {
    await usar(`http://127.0.0.1:${(server.address() as AddressInfo).port}/sorts/bubble_sort.py`, () => pedidos);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

describe('programas reais: baixar os arquivos', () => {
  it('o GitHub fora do ar por um instante: tenta de novo', () =>
    servidor([503, 'corta', 200], async (url, pedidos) => {
      assert.equal(await baixar(url, 1), 'print("oi")');
      assert.equal(pedidos(), 3);
    }));

  it('arquivo que não existe: diz qual, sem repetir', () =>
    servidor([404], async (url, pedidos) => {
      await assert.rejects(baixar(url, 1), /bubble_sort\.py: HTTP 404/);
      assert.equal(pedidos(), 1);
    }));

  it('continua fora do ar: desiste depois de 4 vezes', () =>
    servidor([503], async (url, pedidos) => {
      await assert.rejects(baixar(url, 1), /bubble_sort\.py: HTTP 503/);
      assert.equal(pedidos(), 4);
    }));
});
