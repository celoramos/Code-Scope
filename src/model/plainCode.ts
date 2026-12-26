/** O comentário de linha de quem não usa só o //. */
const COMMENTS: [files: RegExp, comment: RegExp][] = [
  [/\.rb$/i, /#.*$/],
  [/\.php$/i, /(?:#|\/\/).*$/],
  [/\.lua$/i, /--.*$/],
];

/** A linha sem o conteúdo dos textos e sem o comentário do fim: sobra só o que roda. */
export function plainCode(line: string, python: boolean, file = ''): string {
  const text = line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  const comment = python ? /#.*$/ : COMMENTS.find(([files]) => files.test(file))?.[1];
  return comment ? text.replace(comment, '') : text.replace(/\/\*.*?\*\//g, ' ').replace(/\/\/.*$/, '');
}
