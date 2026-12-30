package main

import (
	"fmt"
	"strconv"
)

type Dia int

const (
	Dom Dia = iota
	Seg
)

type Pessoa struct {
	nome  string
	idade int
}

func main() {
	hoje := Seg
	n, err := strconv.Atoi("12x")
	p := &n
	*p = 40
	ana := Pessoa{"Ana", 20}
	q := &ana
	q.idade = 21
	fila := make(chan int, 2)
	fila <- 7
	fmt.Println("aqui a pilha cresce e muda de lugar")
	n = 41
	ana.idade = 22
	fmt.Println(hoje, err, n, ana, len(fila))
}
