-- Uma conta, uma busca, um dicionário e uma pilha. Breakpoint sugerido: linha 37.
local Conta = {}
Conta.__index = Conta

function Conta.nova()
  local nova = { saldo = 0, movimentos = {} }
  return setmetatable(nova, Conta)
end

function Conta:depositar(valor)
  self.saldo = self.saldo + valor
  table.insert(self.movimentos, valor)
  return self.saldo
end

local function busca(numeros, alvo)
  for i, numero in ipairs(numeros) do
    if numero == alvo then
      return i
    elseif numero > alvo then
      return -1
    end
  end
  return -1
end

local function fatorial(n)
  if n <= 1 then
    return 1
  end
  return n * fatorial(n - 1)
end

local function principal()
  local vazio = nil
  local nome = "Ana"
  local conta = Conta.nova()
  conta:depositar(10)
  local posicao = busca({ 3, 4, 5 }, 4)
  local f = fatorial(3)
  local idades = { Ana = 20, Bia = 31 }
  idades.Caio = 18
  local pratos = {}
  table.insert(pratos, 1)
  table.insert(pratos, 2)
  local topo = table.remove(pratos)
  local total = 0
  repeat
    total = total + 1
  until total == 2
  print(nome, posicao, f, topo, total)
end

principal()
