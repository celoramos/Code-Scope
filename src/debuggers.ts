/*
 * Sem o debugger da linguagem, o F5 não tem como rodar e o painel fica vazio sem
 * dizer por quê. Aqui mora qual extensão cada tipo de arquivo precisa; JavaScript
 * e TypeScript ficam de fora porque o debugger já vem no editor.
 */

export interface DebuggerNeed {
  extensions: readonly string[];
  /** Qualquer uma destas resolve (nos forks, as abertas substituem as da Microsoft). */
  ids: readonly string[];
  /** O que sugerir para instalar. */
  install: string;
  label: string;
}

export const DEBUGGERS: readonly DebuggerNeed[] = [
  { extensions: ['.java'], ids: ['vscjava.vscode-java-debug'], install: 'vscjava.vscode-java-pack', label: 'Extension Pack for Java' },
  { extensions: ['.py'], ids: ['ms-python.debugpy'], install: 'ms-python.python', label: 'Python' },
  { extensions: ['.cs'], ids: ['ms-dotnettools.csharp', 'muhammad-sammy.csharp'], install: 'ms-dotnettools.csharp', label: 'C#' },
  { extensions: ['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp'], ids: ['ms-vscode.cpptools', 'vadimcn.vscode-lldb'], install: 'ms-vscode.cpptools', label: 'C/C++' },
  { extensions: ['.go'], ids: ['golang.go'], install: 'golang.go', label: 'Go' },
  { extensions: ['.php'], ids: ['xdebug.php-debug'], install: 'xdebug.php-debug', label: 'PHP Debug' },
  { extensions: ['.rb'], ids: ['koichisasada.vscode-rdbg'], install: 'koichisasada.vscode-rdbg', label: 'VSCode rdbg Ruby Debugger' },
  { extensions: ['.rs'], ids: ['vadimcn.vscode-lldb'], install: 'vadimcn.vscode-lldb', label: 'CodeLLDB' },
  { extensions: ['.dart'], ids: ['dart-code.dart-code'], install: 'dart-code.dart-code', label: 'Dart' },
  { extensions: ['.lua'], ids: ['actboy168.lua-debug'], install: 'actboy168.lua-debug', label: 'Lua Debug' },
];

/**
 * No macOS não há gdb, e o lldb que vem na extensão C/C++ não responde quando a função tem um std::vector ou outra
 * coleção que ainda não foi criada: as variáveis não aparecem nem no próprio editor. Em C ela funciona.
 */
const ON_MACOS: readonly DebuggerNeed[] = [
  { extensions: ['.cpp', '.cc', '.cxx', '.hpp'], ids: ['vadimcn.vscode-lldb'], install: 'vadimcn.vscode-lldb', label: 'CodeLLDB' },
  { extensions: ['.c', '.h'], ids: ['vadimcn.vscode-lldb', 'ms-vscode.cpptools'], install: 'vadimcn.vscode-lldb', label: 'CodeLLDB' },
];

/** O debugger que falta para este arquivo, se faltar. */
export function missingDebugger(file: string, isInstalled: (id: string) => boolean, platform: string = process.platform): DebuggerNeed | undefined {
  const lower = file.toLowerCase();
  const need = [...(platform === 'darwin' ? ON_MACOS : []), ...DEBUGGERS].find((d) => d.extensions.some((ext) => lower.endsWith(ext)));
  return need && !need.ids.some(isInstalled) ? need : undefined;
}
