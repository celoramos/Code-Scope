// Uma conta, uma busca, um dicionário e uma pilha. Breakpoint sugerido: linha 34.
class Conta {
  int saldo = 0;
  List<int> movimentos = [];

  int depositar(int valor) {
    saldo += valor;
    movimentos.add(valor);
    return saldo;
  }
}

int busca(List<int> numeros, int alvo) {
  for (var i = 0; i < numeros.length; i++) {
    if (numeros[i] == alvo) {
      return i;
    } else if (numeros[i] > alvo) {
      return -1;
    }
  }
  return -1;
}

int fatorial(int n) {
  if (n <= 1) {
    return 1;
  }
  return n * fatorial(n - 1);
}

void main() {
  int? vazio;
  var nome = 'Ana';
  var conta = Conta();
  conta.depositar(10);
  var posicao = busca([3, 4, 5], 4);
  var f = fatorial(3);
  var idades = {'Ana': 20, 'Bia': 31};
  idades['Caio'] = 18;
  var pratos = <int>[];
  pratos.add(1);
  pratos.add(2);
  var topo = pratos.removeLast();
  var total = 0;
  while (total < 2) {
    total++;
  }
  print('$vazio $nome $posicao $f $topo $total');
}
