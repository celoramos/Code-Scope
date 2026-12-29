import multiprocessing
import sys
import threading


def dobro(n):
    resultado = n * 2
    print(resultado)


def espera(outra):
    outra.start()
    outra.join()


if __name__ == '__main__':
    Outra = threading.Thread if sys.argv[1] == 'thread' else multiprocessing.Process
    total = 1
    espera(Outra(target=dobro, args=(3,)))
    total = total + 1
    print(total)
