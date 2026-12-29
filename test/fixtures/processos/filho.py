import multiprocessing


def dobro(n):
    print(n * 2)


if __name__ == '__main__':
    total = 1
    filho = multiprocessing.Process(target=dobro, args=(3,))
    filho.start()
    filho.join()
    total = total + 1
    print(total)
