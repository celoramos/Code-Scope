interface Editor {
  document: { isUntitled: boolean; uri: { scheme: string; toString(): string } };
}

const isFile = ({ document }: Editor) => document.isUntitled || document.uri.scheme === 'file';

/**
 * O editor do arquivo que a pessoa está vendo. Com a aba Saída aberta (muita extensão abre sozinha), o VS Code
 * dá ela como o editor ativo, mesmo depois de um clique num arquivo do Explorador: aí vale o arquivo da aba.
 */
export function seenEditor<E extends Editor>(active: E | undefined, visible: readonly E[], tab: string | undefined): E | undefined {
  if (active && isFile(active)) return active;
  return tab === undefined ? undefined : visible.find((e) => isFile(e) && e.document.uri.toString() === tab);
}
