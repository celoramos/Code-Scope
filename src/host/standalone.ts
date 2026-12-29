/*
 * O Code Scope inteiro dentro de um navegador embutido (o JCEF das IDEs
 * JetBrains): o painel, o histórico, o modelo e o coletor. A IDE só avisa as
 * paradas e responde as requisições do DAP lendo o depurador dela, então a
 * lógica é a mesma do VS Code, sem uma segunda cópia.
 */
import { onPanelMessage, postToPanel } from './shim';
import '../../media/src/main.js';
import { collectStep, toSource, type Declarations } from '../core/collectStep';
import { LessonTrail } from '../core/lessonTrail';
import { ProgramPanel } from '../core/programPanel';
import { declaredClasses, declaredEnums } from '../debug/adapters/adapter';
import type { Session } from '../debug/dapCollector';
import { frameOrLine, type FrameOptions } from '../model/frame';
import { History } from '../model/history';
import { explainJavac, explainNoStart, javacProblem } from '../model/javacErrors';
import { parseSession, serializeSession, summarizeSession, type SessionSummary } from '../model/session';
import type { Language } from '../model/messages';
import { VALUE_NAMES } from '../model/pointers';
import type { BrokenView } from '../model/syntaxErrors';
import type { TrailProgress } from '../model/trail';
import { readAnimationSpeed } from '../animationSpeed';
import { FEEDBACK_URL, invalidSession, readError } from '../webview/strings';
import { fillViewer } from '../webview/viewerSession';
import { LANGUAGE_SETTINGS } from '../language';
import { StopSequence } from '../core/stopSequence';
import { Threads } from '../core/threads';
import { request, type HostEvent, type RunAnswer } from './bridge';

const language: Language = document.documentElement.lang.startsWith('pt') ? 'pt' : 'en';
const frameOptions: FrameOptions = { valueNames: VALUE_NAMES, beginnerMode: true, language };
let maxElements = 50;
let animationSpeed = readAnimationSpeed(undefined);

const history = new History();
let state: 'idle' | 'running' | 'ended' = 'idle';
/** Cada parada ganha um número; uma coleta só publica se ainda for a mais recente. */
const stops = new StopSequence();
const threads = new Threads();
/** Sessão salva ao lado da atual, depois de "Comparar". */
let compared: SessionSummary | undefined;
/** Classes dos outros arquivos do projeto (No.java ao lado do Main.java), lidas uma vez por sessão. */
let declarations: Promise<Declarations> | undefined;

/** Texto dos arquivos por onde o programa passou. */
const sources = new Map<string, string>();
/** O arquivo que está no editor da IDE. */
let program: string | undefined;
let progress: TrailProgress = { done: [] };

const fileName = (file: string) => file.split(/[\\/]/).pop() ?? file;
/** O plugin só debuga Java. */
const runnable = () => (program && /\.java$/i.test(program) ? program : undefined);
/** Pedido em que a resposta não importa: se a IDE recusar, o painel segue como estava. */
const tell = (req: Parameters<typeof request>[0]) => void request(req).catch((err: unknown) => logError(err));

const panel = new ProgramPanel({
  history,
  running: () => state === 'running',
  post: postToPanel,
  show: showCurrent,
  speed: () => animationSpeed,
  program: () => {
    const file = runnable();
    return file && fileName(file);
  },
  step: (kind) => void step(kind === 'into'),
  source: (file) => sources.get(file),
  keyboard: () => Promise.resolve((line) => tell({ kind: 'type', line })),
  wait: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
});

const trail = new LessonTrail({
  languages: ['java'],
  language: () => language,
  progress: () => progress,
  save: async (p) => {
    progress = p;
    await request({ kind: 'progress', value: JSON.stringify(p) });
  },
  programFile: () => program,
  post: postToPanel,
  pick: async (title, items) => ((await request({ kind: 'pick', title, items })) as number | null) ?? undefined,
  confirm: async (text, yes) => (await request({ kind: 'confirm', text, yes })) === true,
  open: async ({ folder, name, source }) => {
    await request({ kind: 'open-lesson', folder, name, source });
  },
  restore: async (file, source) => {
    await request({ kind: 'restore', file, source });
  },
  clear: async () => {
    panel.stop();
    await request({ kind: 'stop' });
    clearHistory();
  },
  // O pedido veio do próprio painel, ou do menu, que já o abre.
  reveal: () => Promise.resolve(),
});

/** O progresso que a IDE guardou; estragado, a trilha começa do zero. */
async function loadProgress() {
  const saved = (await request({ kind: 'progress' }).catch(() => null)) as string | null;
  try {
    const { language: chosen, done } = JSON.parse(saved ?? '{}') as Partial<TrailProgress>;
    if (Array.isArray(done)) progress = { language: chosen, done: done.filter((k) => typeof k === 'string') };
  } catch (err) {
    logError(err);
  }
  trail.send();
}

function logError(err: unknown) {
  void request({ kind: 'log', level: 'error', text: String(err instanceof Error ? (err.stack ?? err.message) : err) }).catch(() => {});
}

// ---------- Ver rodando ----------

/** Compila e abre o arquivo do editor. O que impedir vira um cartão, e não um painel parado em "Abrindo...". */
async function run() {
  const file = runnable();
  if (!file || panel.starting) return;
  panel.stop();
  panel.starting = true;
  panel.sendControls();
  let problem: BrokenView | undefined;
  try {
    problem = await explainAnswer((await request({ kind: 'run', file })) as RunAnswer, file);
  } catch (err) {
    problem = explainNoStart('failed', file, language, err instanceof Error ? err.message : String(err));
  }
  if (!problem) return;
  panel.starting = false;
  clearHistory();
  const shown = problem;
  panel.showBroken(() => shown);
}

async function explainAnswer(answer: RunAnswer, file: string): Promise<BrokenView | undefined> {
  if ('started' in answer) return undefined;
  if ('failure' in answer) return explainNoStart(answer.failure, file, language);
  const problem = javacProblem(answer.problems, file);
  if (!problem) return explainNoStart('failed', file, language, answer.problems.trim());
  const text = ((await request({ kind: 'source', file: problem.file }).catch(() => null)) as string | null) ?? '';
  // O cursor já fica na linha, para a pessoa só corrigir.
  tell({ kind: 'go-to', file: problem.file, line: problem.line });
  return explainJavac(problem, text.split(/\r?\n/), file, language);
}

async function step(into: boolean) {
  // Já conta como andando: o segundo clique chega antes de a IDE avisar que o programa saiu do lugar.
  panel.request(into ? 'stepIn' : 'next');
  const moved = await request({ kind: 'step', into }).catch(() => false);
  if (moved === false) panel.event('stopped');
}

function clearHistory() {
  history.clear();
  postToPanel({ type: 'reset' });
  setState(state === 'ended' ? 'idle' : state);
  panel.cleared();
}

async function savePage() {
  const snapshots = history.all();
  const files = [...new Set(snapshots.map((s) => s.file))];
  const texts = files.flatMap((file) => (sources.has(file) ? [[file, sources.get(file)]] : []));
  const shell = (await request({ kind: 'viewer' })) as string;
  const html = fillViewer(shell, language, serializeSession(snapshots, Object.fromEntries(texts) as Record<string, string>));
  const name = fileName(history.last()?.file ?? '').replace(/\.\w+$/, '') || 'code-scope';
  await request({ kind: 'save-file', data: toBase64(html), name: `${name}.html`, ext: 'html' });
}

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
  const compare = compared && { current: history.summary(), saved: compared };
  const { frame, failure } = frameOrLine(step, frameOptions);
  postToPanel({ type: 'render', frame: { ...frame, ...(compare ? { compare } : {}) } });
  if (failure) failed(failure);
  panel.shown(frame);
  void trail.shown(frame).catch(logError);
}

/** O passo que não deu para ler ou desenhar avisa no painel. */
function failed(err: unknown) {
  logError(err);
  postToPanel({ type: 'error', text: readError(language, err) });
}

function setState(s: typeof state) {
  state = s;
  postToPanel({ type: 'session', state: s });
}

async function onStopped(threadId: number | undefined, reason: string | undefined, debugType: string) {
  const gen = stops.start();
  const thread = threads.of({ id: '', type: debugType }, threadId);
  panel.event('stopped');
  panel.stopped();
  try {
    const step = await collectStep(session, threadId, {
      debugType,
      limits: { maxElements, maxArrays: 20 },
      readSource: async (file) => {
        const text = (await request({ kind: 'source', file })) as string | null;
        if (text == null) return undefined;
        sources.set(file, text);
        return toSource(text);
      },
      projectDeclarations: (_file, extensions) => (declarations ??= readDeclarations(extensions).catch(() => ({ classes: new Set(), enums: new Set() }))),
      thread,
      previous: history.lastOf(thread),
      missed: stops.missed,
      reason,
      dropped: () => !stops.isCurrent(gen),
    });
    if (!step || !stops.isCurrent(gen)) return;
    const lost = stops.takeLost();
    if (lost > 0) step.snapshot.skipped = lost;
    void request({ kind: 'log', level: 'debug', text: `snapshot ${JSON.stringify(step.snapshot)}` });
    panel.beforeStep(step.snapshot);
    history.push(step.snapshot);
    showCurrent();
  } catch (err) {
    if (stops.isCurrent(gen)) failed(err);
  } finally {
    if (stops.isCurrent(gen)) panel.readDone();
    stops.finish(gen);
  }
}

function receive(event: HostEvent) {
  switch (event.type) {
    case 'session-start':
      history.clear();
      threads.clear();
      sources.clear();
      declarations = undefined;
      postToPanel({ type: 'reset' });
      setState('running');
      panel.sessionStarted(true);
      break;
    case 'session-end':
      stops.reset();
      setState('ended');
      panel.event('exited', event.exitCode);
      panel.sessionEnded();
      break;
    case 'resumed':
      panel.request('next');
      break;
    case 'output':
      panel.printed(event.category, event.text);
      break;
    case 'program':
      program = event.file;
      panel.sendControls();
      trail.send();
      break;
    case 'command':
      if (event.command === 'run') void run();
      else void trail.go('list').catch(logError);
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
void loadProgress();

onPanelMessage((msg) => {
  if (panel.message(msg)) return;
  switch (msg.type) {
    case 'run':
      void run();
      break;
    case 'trail':
      void trail.go(msg.go).catch(logError);
      break;
    case 'save-page':
      void savePage().catch(logError);
      break;
    case 'ready':
      postToPanel({ type: 'settings', animationSpeed });
      postToPanel({ type: 'session', state });
      panel.resend();
      trail.send();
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
    case 'language':
      // A IDE guarda a escolha e abre a página do outro idioma.
      void request({ kind: 'language', value: LANGUAGE_SETTINGS[msg.language] });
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
