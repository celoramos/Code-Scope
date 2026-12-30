#include <algorithm>
#include <cstdio>

bool antes(int a, int b) {
    bool menor = a < b;
    return menor;
}

int main() {
    int notas[] = {7, 3, 5};
    std::sort(notas, notas + 3, antes);
    std::printf("%d\n", notas[0]);
    return 0;
}
