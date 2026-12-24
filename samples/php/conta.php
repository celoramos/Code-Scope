<?php
// Uma conta, uma busca, um dicionário e uma pilha. Breakpoint sugerido: linha 35.
class Conta {
    public $saldo = 0;
    public $movimentos = [];

    function depositar($valor) {
        $this->saldo += $valor;
        $this->movimentos[] = $valor;
        return $this->saldo;
    }
}

function busca($numeros, $alvo) {
    foreach ($numeros as $i => $numero) {
        if ($numero == $alvo) {
            return $i;
        } elseif ($numero > $alvo) {
            return -1;
        }
    }
    return -1;
}

function fatorial($n) {
    if ($n <= 1) {
        return 1;
    }
    return $n * fatorial($n - 1);
}

function principal() {
    $vazio = null;
    $nome = "Ana";
    $conta = new Conta();
    $conta->depositar(10);
    $posicao = busca([3, 4, 5], 4);
    $f = fatorial(3);
    $idades = ["Ana" => 20, "Bia" => 31];
    $idades["Caio"] = 18;
    $pratos = [];
    array_push($pratos, 1);
    array_push($pratos, 2);
    $topo = array_pop($pratos);
    $total = 0;
    while ($total < 2) {
        $total++;
    }
    echo "$nome $posicao $f $topo $total\n";
}

principal();
