<?php
// Bubble sort: a lista vai ficando ordenada, troca a troca.
// Breakpoint sugerido: linha 23 (a primeira comparação).

function trocar(&$numeros, $i, $j) {
    $temporario = $numeros[$i];
    $numeros[$i] = $numeros[$j];
    $numeros[$j] = $temporario;
}

function bubbleSort($numeros) {
    $n = count($numeros);
    for ($passada = 0; $passada < $n - 1; $passada++) {
        $trocou = false;
        for ($i = 0; $i < $n - 1 - $passada; $i++) {
            if ($numeros[$i] > $numeros[$i + 1]) {
                trocar($numeros, $i, $i + 1);
                $trocou = true;
            }
        }
        if (!$trocou) {
            break;
        }
    }
    return $numeros;
}

$notas = [7, 3, 9, 1, 8, 2];
$ordenadas = bubbleSort($notas);
$menor = $ordenadas[0];
$maior = $ordenadas[count($ordenadas) - 1];
echo implode(" ", $ordenadas) . "\n";
echo "menor $menor, maior $maior\n";
