# Uma conta, uma busca, um dicionário e uma pilha. Breakpoint sugerido: linha 36.
class Conta
  attr_reader :saldo

  def initialize
    @saldo = 0
    @movimentos = []
  end

  def depositar(valor)
    @saldo += valor
    @movimentos << valor
    @saldo
  end
end

def busca(numeros, alvo)
  numeros.each_with_index do |numero, i|
    if numero == alvo
      return i
    elsif numero > alvo
      return -1
    end
  end
  -1
end

def fatorial(n)
  return 1 if n <= 1
  n * fatorial(n - 1)
end

def principal
  vazio = nil
  nome = "Ana"
  conta = Conta.new
  conta.depositar(10)
  posicao = busca([3, 4, 5], 4)
  f = fatorial(3)
  idades = { "Ana" => 20, "Bia" => 31 }
  idades["Caio"] = 18
  pratos = []
  pratos.push(1)
  pratos.push(2)
  topo = pratos.pop
  total = 0
  until total == 2
    total += 1
  end
  puts "#{nome} #{posicao} #{f} #{topo} #{total}"
end

principal
