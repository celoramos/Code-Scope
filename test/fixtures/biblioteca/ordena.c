#include <stdio.h>
#include <stdlib.h>

int antes(const void *a, const void *b) {
    int x = *(const int *)a;
    int y = *(const int *)b;
    return x - y;
}

int main(void) {
    int notas[] = {7, 3, 5};
    qsort(notas, 3, sizeof(int), antes);
    printf("%d\n", notas[0]);
    return 0;
}
