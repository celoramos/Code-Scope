/*
 * Ponte com uma IDE que não é o VS Code (o plugin JetBrains). A IDE injeta
 * window.__codeScopeSend, que leva uma requisição em JSON para o lado dela e
 * responde por callback; aqui ela vira uma Promise.
 */

/** Requisições que o painel faz para a IDE. */
export type HostRequest =
  /** O script do painel começou a rodar: a IDE pode mandar os eventos. */
  | { kind: 'ready' }
  /** Uma requisição do Debug Adapter Protocol, respondida pela IDE a partir do depurador dela. */
  | { kind: 'dap'; command: string; args?: unknown }
  /** Texto do arquivo-fonte. */
  | { kind: 'source'; file: string }
  /** Texto dos arquivos do projeto com essas extensões (até um limite), para achar classes de outros arquivos. */
  | { kind: 'project-sources'; extensions: string[] }
  /** Compila o arquivo e o abre parado na primeira linha do main; a resposta é um RunAnswer. */
  | { kind: 'run'; file: string }
  /** Um passo no programa parado; a resposta é false quando não havia o que andar. */
  | { kind: 'step'; into: boolean }
  /** A resposta para o programa que lê do teclado. */
  | { kind: 'type'; line: string }
  /** Encerra o programa que o painel abriu. */
  | { kind: 'stop' }
  /** Abre o arquivo com o cursor no fim da linha. */
  | { kind: 'go-to'; file: string; line: number }
  /** Uma lista para a pessoa escolher; a resposta é a posição, ou null se ela desistir. */
  | { kind: 'pick'; title: string; items: { label: string; description?: string }[] }
  | { kind: 'confirm'; text: string; yes: string }
  /** Cria o arquivo da lição, se ainda não existe, e abre no editor. */
  | { kind: 'open-lesson'; folder: string; name: string; source: string }
  /** Troca o texto do arquivo da lição. */
  | { kind: 'restore'; file: string; source: string }
  /** Guarda o progresso das lições; sem value, devolve o que está guardado. */
  | { kind: 'progress'; value?: string }
  /** A página que recebe a execução no "Salvar página". */
  | { kind: 'viewer' }
  /** Depois do palpite, o foco volta ao editor. */
  | { kind: 'focus-editor' }
  /** A pessoa trocou o idioma no painel: "pt-br" ou "en". */
  | { kind: 'language'; value: string }
  /** Arquivo em base64 para a IDE salvar: imagem, GIF, página ou sessão. */
  | { kind: 'save-file'; data: string; name: string; ext: string }
  /** Abre um endereço no navegador da pessoa. */
  | { kind: 'open-url'; url: string }
  /** Pede um arquivo .json à pessoa; a resposta é o texto dele, ou null. */
  | { kind: 'open-file' }
  /** O CSS do painel, para montar a imagem do passo. */
  | { kind: 'css' }
  | { kind: 'log'; level: 'debug' | 'error'; text: string };

/** O que aconteceu com o "Ver rodando": abriu, o javac achou erros ou nem dava para tentar. */
export type RunAnswer = { started: true } | { problems: string } | { failure: 'no-main' | 'no-jdk' };

/** Eventos que a IDE manda para o painel, chamando window.codeScope.receive. */
export type HostEvent =
  | { type: 'session-start' }
  /** exitCode: 0 quando o programa chegou ao fim sozinho. */
  | { type: 'session-end'; exitCode?: number }
  /** O programa voltou a andar, pelo painel ou pelas teclas da IDE. */
  | { type: 'resumed' }
  | { type: 'output'; category: 'stdout' | 'stderr' | 'console'; text: string }
  /** O arquivo que está no editor. */
  | { type: 'program'; file?: string }
  /** Um comando do menu da IDE. */
  | { type: 'command'; command: 'run' | 'trail' }
  /** stepped: foi um F7 ou um F8, que param na linha seguinte. O Shift+F8 e o F9 podem ter passado por várias. */
  | { type: 'stopped'; threadId?: number; reason?: string; stepped?: boolean; debugType: string }
  | { type: 'present'; on: boolean }
  | { type: 'settings'; animationSpeed?: string; maxElements?: number; beginnerMode?: boolean };

type Send = (request: string, onSuccess: (response: string) => void, onFailure: (code: number, message: string) => void) => void;

declare global {
  interface Window {
    __codeScopeSend?: Send;
  }
}

export function request(req: HostRequest): Promise<unknown> {
  const send = window.__codeScopeSend;
  if (!send) return Promise.reject(new Error('IDE não conectada'));
  return new Promise((resolve, reject) =>
    send(
      JSON.stringify(req),
      (res) => resolve(res ? JSON.parse(res) : undefined),
      (_code, message) => reject(new Error(message)),
    ),
  );
}
