package main

import (
	"fmt"
	"sort"
)

func main() {
	notas := []int{7, 3, 5}
	sort.Slice(notas, func(i, j int) bool {
		menor := notas[i] < notas[j]
		return menor
	})
	fmt.Println(notas[0])
}
