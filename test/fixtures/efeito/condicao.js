// Condições que mudam o programa. Se o painel avaliar uma delas antes da linha rodar, ela roda
// duas vezes e o resultado muda: 4 voltas e 3 itens lidos viram menos (test/integration/javascript.itest.ts).
const fila = [10, 20, 30];
function lê() {
  return fila.shift();
}
let n = 16;
let bits = 0;
while ((n >>= 1)) {
  bits++;
}
let lidos = 0;
while (lê() > 0) {
  lidos++;
}
const fim = [bits, lidos];
fila.push(...fim);
