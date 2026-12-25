// Uma conta, uma busca, um dicionário e uma pilha. Breakpoint sugerido: linha 41.
use std::collections::HashMap;

struct Conta {
    saldo: i32,
    movimentos: Vec<i32>,
}

impl Conta {
    fn depositar(&mut self, valor: i32) -> i32 {
        self.saldo += valor;
        self.movimentos.push(valor);
        self.saldo
    }
}

fn busca(numeros: &Vec<i32>, alvo: i32) -> i32 {
    let mut i = 0;
    while i < numeros.len() {
        if numeros[i] == alvo {
            return i as i32;
        } else if numeros[i] > alvo {
            return -1;
        }
        i += 1;
    }
    -1
}

fn fatorial(n: u64) -> u64 {
    if n <= 1 {
        return 1;
    }
    n * fatorial(n - 1)
}

fn main() {
    let vazio: Option<i32> = None;
    let nome = "Ana";
    let numeros = vec![3, 4, 5];
    let mut conta = Conta { saldo: 0, movimentos: Vec::new() };
    conta.depositar(10);
    let posicao = busca(&numeros, 4);
    let f = fatorial(3);
    let mut idades = HashMap::from([("Ana", 20), ("Bia", 31)]);
    idades.insert("Caio", 18);
    let mut pratos: Vec<i32> = Vec::new();
    pratos.push(1);
    pratos.push(2);
    let topo = pratos.pop();
    let mut total = 0;
    while total < 2 {
        total += 1;
    }
    println!("{:?} {} {} {} {:?} {} {}", vazio, nome, posicao, f, topo, total, idades.len());
}
