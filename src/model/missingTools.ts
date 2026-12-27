import type { Language } from './messages';
import type { BrokenView } from './syntaxErrors';

/*
 * A extensão de debug está instalada, e falta a própria linguagem, ou a parte dela que para o programa em cada
 * linha. Sem isto, o painel ficava em "Abrindo o programa..." ou o programa rodava inteiro sem parar.
 */

export type Tool = 'php' | 'xdebug' | 'ruby' | 'rdbg' | 'rustc' | 'cargo' | 'linker' | 'dart';

/** Quem é a própria linguagem, e onde ela se baixa. */
const LANGUAGES = { php: ['PHP', 'php.net/downloads'], ruby: ['Ruby', 'ruby-lang.org'], rustc: ['Rust', 'rustup.rs'], cargo: ['Cargo', 'rustup.rs'], dart: ['Dart', 'dart.dev/get-dart'] } as const;

/** O ligador vem com as ferramentas de C de cada sistema. */
const LINKER_PT: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'Instale o Build Tools do Visual Studio (visualstudio.microsoft.com/downloads) com a opção Desenvolvimento para desktop com C++ e rode de novo.',
  darwin: 'No terminal, rode xcode-select --install. Depois, rode o programa de novo.',
};
const LINKER_EN: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'Install the Visual Studio Build Tools (visualstudio.microsoft.com/downloads) with the Desktop development with C++ option and run it again.',
  darwin: 'In the terminal, run xcode-select --install. Then run the program again.',
};

export function explainMissingTool(tool: Tool, file: string, language: Language, platform = process.platform): BrokenView {
  const pt = language === 'pt';
  const view = (title: string, sentence: string, fix: string): BrokenView => ({ file, line: 1, title, sentences: [sentence], fix, raw: '' });
  if (tool === 'xdebug')
    return pt
      ? view('Falta o Xdebug.', 'O PHP está instalado, mas quem faz o programa parar em cada linha é o Xdebug, uma parte que se instala separada.', 'Siga os passos de xdebug.org/wizard, que diz o que baixar para o seu PHP, e rode de novo.')
      : view('Xdebug is missing.', 'PHP is installed, but what makes the program stop at each line is Xdebug, a part that is installed separately.', 'Follow the steps at xdebug.org/wizard, which tells you what to download for your PHP, and run it again.');
  if (tool === 'rdbg')
    return pt
      ? view('Falta o debug do Ruby.', 'O Ruby está instalado, mas quem faz o programa parar em cada linha é a gem debug, na versão 1.7.2 ou mais nova.', 'No terminal, rode gem install debug. Depois, rode o programa de novo.')
      : view('The Ruby debug gem is missing.', 'Ruby is installed, but what makes the program stop at each line is the debug gem, version 1.7.2 or newer.', 'In the terminal, run gem install debug. Then run the program again.');
  if (tool === 'linker')
    return pt
      ? view('Falta o programa que monta o executável.', 'O Rust está instalado, mas ele usa as ferramentas de C do sistema para juntar as partes do programa, e elas não estão neste computador.', LINKER_PT[platform] ?? 'Instale as ferramentas de C (no Ubuntu e no Debian, sudo apt install build-essential) e rode de novo.')
      : view('The program that builds the executable is missing.', 'Rust is installed, but it uses the C tools of the system to join the parts of the program, and they are not on this computer.', LINKER_EN[platform] ?? 'Install the C tools (on Ubuntu and Debian, sudo apt install build-essential) and run it again.');
  const [name, site] = LANGUAGES[tool];
  return pt
    ? view(`Falta instalar o ${name}.`, `A extensão do editor está pronta, mas quem roda o programa é o ${name}, e ele não foi encontrado neste computador.`, `Instale em ${site}, feche e abra o editor e rode de novo.`)
    : view(`${name} is not installed.`, `The editor extension is ready, but ${name} is what runs the program, and it was not found on this computer.`, `Install it from ${site}, close and reopen the editor and run it again.`);
}

/** A ferramenta respondeu com um erro que não é de uma linha do código. raw: o que ela disse. */
export function explainFailed(raw: string, file: string, language: Language): BrokenView {
  return language === 'pt'
    ? { file, line: 1, title: 'O programa não abriu.', sentences: [raw ? 'O erro não está em uma linha do código. A mensagem abaixo é a da ferramenta que prepara o programa.' : 'A ferramenta que roda o programa não respondeu.'], fix: 'Se a mensagem não ajudar, copie e pesquise na internet: outras pessoas já passaram por ela.', raw }
    : { file, line: 1, title: 'The program did not open.', sentences: [raw ? 'The error is not on a line of the code. The message below comes from the tool that prepares the program.' : 'The tool that runs the program did not answer.'], fix: 'If the message does not help, copy it and search for it online: other people have seen it before.', raw };
}
