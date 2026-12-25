#include <iostream>
#include <map>
#include <stack>
#include <string>
#include <vector>

int main() {
    // As coleções são criadas antes do breakpoint: o gdb pode travar ao ler um std::map que ainda não existe.
    std::vector<int> notas;
    std::map<std::string, int> contagem;
    std::stack<int> pilha;
    // Coloque um breakpoint na linha abaixo e use F10 (step over).
    notas.push_back(7);
    notas.push_back(9);
    notas.push_back(6);
    contagem["sol"] = 1;
    contagem["mar"] = 1;
    contagem["sol"] = 2;
    pilha.push(1);
    pilha.push(2);
    pilha.pop();
    std::cout << notas.size() << " " << contagem.size() << " " << pilha.size() << std::endl;
    return 0;
}
