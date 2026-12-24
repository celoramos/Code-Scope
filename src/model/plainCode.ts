/** A linha sem o conteúdo dos textos e sem o comentário do fim: sobra só o que roda. */
export function plainCode(line: string, python: boolean): string {
  const text = line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  return python ? text.replace(/#.*$/, '') : text.replace(/\/\*.*?\*\//g, ' ').replace(/\/\/.*$/, '');
}
