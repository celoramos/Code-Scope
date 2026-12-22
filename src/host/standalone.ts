/*
 * O Code Scope inteiro dentro de um navegador embutido (o JCEF das IDEs
 * JetBrains): o painel, o histórico, o modelo e o coletor. A IDE só avisa as
 * paradas e responde as requisições do DAP lendo o depurador dela, então a
 * lógica é a mesma do VS Code, sem uma segunda cópia.
 */
import { onPanelMessage, postToPanel } from './shim';
import '../../media/src/main.js';
import { collectStep, toSource, type Declarations } from '../core/collectStep';
import { declaredClasses, declaredEnums } from '../debug/adapters/adapter';
import type { Session } from '../debug/dapCollector';
import { makeFrame, type FrameOptions } from '../model/frame';
import { History } from '../model/history';
import { parseSession, serializeSession, summarizeSession, type SessionSummary } from '../model/session';
import type { Language } from '../model/messages';
import { VALUE_NAMES } from '../model/pointers';
import { readAnimationSpeed } from '../animationSpeed';
import { FEEDBACK_URL, invalidSession, readError } from '../webview/strings';
import { StopSequence } from '../core/stopSequence';
import { request, type HostEvent } from './bridge';

const language: Language = document.documentElement.lang.startsWith('pt') ? 'pt' : 'en';
const frameOptions: FrameOptions = { valueNames: VALUE_NAMES, beginnerMode: true, language };
let maxElements = 50;
let animationSpeed = readAnimationSpeed(undefined);

const history = new History();
let state: 'idle' | 'running' | 'ended' = 'idle';
/** Cada parada ganha um número; uma coleta só publica se ainda for a mais recente. */
const stops = new StopSequence();
/** Sessão salva ao lado da atual, depois de "Comparar". */
let compared: SessionSummary | undefined;
/** Classes dos outros arquivos do projeto (No.java ao lado do Main.java), lidas uma vez por sessão. */
let declarations: Promise<Declarations> | undefined;

async function readDeclarations(extensions: readonly string[]): Promise<Declarations> {
  const texts = ((await request({ kind: 'project-sources', extensions: [...extensions] })) as string[] | null) ?? [];
  const classes = new Set<string>();
  const enums = new Set<string>();
  for (const text of texts) {
    declaredClasses(text).forEach((c) => classes.add(c));
    declaredEnums(text).forEach((e) => enums.add(e));
  }
  return { classes, enums };
}

const session: Session = {
  customRequest: (command: string, args?: unknown) => request({ kind: 'dap', command, args }),
};

function showCurrent() {
  const step = history.current();
  if (!step) return;
  const compare = compared && { current: summarizeSession(history.all()), saved: compared };
  postToPanel({ type: 'render', frame: { ...makeFrame(step, frameOptions), ...(compare ? { compare } : {}) } });
}

function setState(s: typeof state) {
  state = s;
  postToPanel({ type: 'session', state: s });
}

async function onStopped(threadId: number | undefined, reason: string | undefined, debugType: string) {
  const gen = stops.start();
  try {
    const step = await collectStep(session, threadId, {
      debugType,
      limits: { maxElements, maxArrays: 20 },
      readSource: async (file) => {
        const text = (await request({ kind: 'source', file })) as string | null;
        return text == null ? undefined : toSource(text);
      },
      projectDeclarations: (_file, extensions) => (declarations ??= readDeclarations(extensions).catch(() => ({ classes: new Set(), enums: new Set() }))),
      previous: history.last(),
      missed: stops.missed,
      reason,
    });
    if (!step || !stops.isCurrent(gen)) return;
    const lost = stops.takeLost();
    if (lost > 0) step.snapshot.skipped = lost;
    void request({ kind: 'log', level: 'debug', text: `snapshot ${JSON.stringify(step.snapshot)}` });
    history.push(step.snapshot);
    showCurrent();
  } catch (err) {
    if (!stops.isCurrent(gen)) return;
    void request({ kind: 'log', level: 'error', text: String(err instanceof Error ? err.stack : err) });
    postToPanel({ type: 'error', text: readError(language, err) });
  } finally {
    stops.finish(gen);
  }
}

function receive(event: HostEvent) {
  switch (event.type) {
    case 'session-start':
      history.clear();
      declarations = undefined;
      postToPanel({ type: 'reset' });
      setState('running');
      break;
    case 'session-end':
      stops.reset();
      setState('ended');
      break;
    case 'stopped':
      void onStopped(event.threadId, event.reason, event.debugType);
      break;
    case 'present':
      document.documentElement.classList.toggle('is-present', event.on);
      break;
    case 'settings':
      if (event.maxElements) maxElements = Math.min(Math.max(Math.round(event.maxElements), 1), 500);
      if (event.animationSpeed) animationSpeed = readAnimationSpeed(event.animationSpeed);
      if (event.beginnerMode !== undefined) frameOptions.beginnerMode = event.beginnerMode;
      postToPanel({ type: 'settings', animationSpeed });
      showCurrent();
      break;
  }
}

/** Abre uma sessão salva para rever, ou só para comparar com a atual. */
async function openSession(compare: boolean) {
  const text = (await request({ kind: 'open-file' })) as string | null;
  if (text == null) return;
  const snapshots = parseSession(text);
  if (!snapshots) {
    postToPanel({ type: 'error', text: invalidSession(language) });
    return;
  }
  if (compare) {
    compared = summarizeSession(snapshots);
  } else {
    stops.reset();
    history.load(snapshots);
    postToPanel({ type: 'reset' });
    setState('ended');
  }
  showCurrent();
}

/** Texto em base64, como a ponte leva os arquivos. */
function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

(window as unknown as { codeScope: unknown }).codeScope = { receive };
// A IDE espera este aviso para mandar os eventos guardados (início da sessão, paradas).
void request({ kind: 'ready' }).catch(() => {});

onPanelMessage((msg) => {
  switch (msg.type) {
    case 'ready':
      postToPanel({ type: 'settings', animationSpeed });
      postToPanel({ type: 'session', state });
      showCurrent();
      break;
    case 'back':
      if (history.back()) showCurrent();
      break;
    case 'forward':
      if (history.forward()) showCurrent();
      break;
    case 'goto':
      if (history.goto(msg.step)) showCurrent();
      break;
    case 'focus-editor':
      void request({ kind: 'focus-editor' });
      break;
    case 'export-css':
      // O CSS já está na página, num <style>: a imagem leva o mesmo.
      postToPanel({ type: 'css', text: document.getElementById('cs-css')?.textContent ?? '' });
      break;
    case 'save-image':
      void request({ kind: 'save-file', data: msg.data, name: `code-scope-passo-${msg.step}.png`, ext: 'png' });
      break;
    case 'save-gif':
      void request({ kind: 'save-file', data: msg.data, name: 'code-scope.gif', ext: 'gif' });
      break;
    case 'save-session':
      void request({ kind: 'save-file', data: toBase64(serializeSession(history.all())), name: 'code-scope.session.json', ext: 'json' });
      break;
    case 'open-session':
      void openSession(msg.compare);
      break;
    case 'compare-close':
      compared = undefined;
      showCurrent();
      break;
    case 'feedback':
      void request({ kind: 'open-url', url: FEEDBACK_URL });
      break;
    case 'find':
      if (history.find(msg.query, msg.dir)) showCurrent();
      else postToPanel({ type: 'find-miss', query: msg.query });
      break;
  }
});
