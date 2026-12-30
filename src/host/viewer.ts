/*
 * O painel no navegador, sem editor nem debugger: mostra uma execução já gravada, que vem dentro da
 * página, no endereço ou num arquivo que a pessoa escolhe. Nada sai do navegador.
 */
import { onPanelMessage, postToPanel } from './shim';
import '../../media/src/main.js';
import { openLink } from '../core/openLink';
import { Player, readingTime } from '../core/player';
import { frameOrLine, type FrameOptions } from '../model/frame';
import { History } from '../model/history';
import type { Language } from '../model/messages';
import { paintLines, type Piece } from '../model/paint';
import { VALUE_NAMES } from '../model/pointers';
import { parseRun, serializeSession, summarizeSession, type SavedRun, type SessionSummary } from '../model/session';
import { FEEDBACK_URL, invalidSession, readError, VIEWER_STRINGS } from '../webview/strings';

const language: Language = document.documentElement.lang.startsWith('pt') ? 'pt' : 'en';
const t = VIEWER_STRINGS[language];
const options: FrameOptions = { valueNames: VALUE_NAMES, beginnerMode: true, language };
const byId = (id: string) => document.getElementById(id) as HTMLElement;

const history = new History();
let sources: Record<string, string> = {};
let compared: SessionSummary | undefined;
/** Arquivo que está na coluna do código. */
let shown: string | undefined;

const player = new Player({
  advance: () => next(),
  changed: () => sendControls(),
  wait: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
});

function sendControls() {
  const file = history.last()?.file;
  // "run" é o botão do fim: no navegador, rodar de novo é voltar ao primeiro passo.
  postToPanel({ type: 'controls', ...(file ? { run: file } : {}), live: false, playing: player.playing });
}

function show() {
  const step = history.current();
  if (!step) return;
  const compare = compared && { current: history.summary(), saved: compared };
  const { frame, failure } = frameOrLine(step, options);
  sendControls();
  postToPanel({ type: 'render', frame: { ...frame, ...(compare ? { compare } : {}) } });
  if (failure) postToPanel({ type: 'error', text: readError(language, failure) });
  showSource(step.snapshot.file, step.snapshot.line);
  player.shown(readingTime([...frame.explanation, ...(frame.error?.sentences ?? [])], 'normal'));
}

function next(): boolean {
  if (!history.forward()) return false;
  show();
  return true;
}

/** Só texto: nada do programa vira HTML. */
function colored(piece: Piece): string | Node {
  if (!piece.ink) return piece.text;
  const span = document.createElement('span');
  span.className = `ink-${piece.ink}`;
  span.textContent = piece.text;
  return span;
}

/** O código ao lado, com a próxima linha marcada como no editor. */
function showSource(file: string, line: number) {
  const text = sources[file];
  byId('source').hidden = text === undefined;
  if (text === undefined) return;
  const list = byId('source-lines');
  if (shown !== file) {
    shown = file;
    byId('source-title').textContent = file;
    list.replaceChildren(
      ...paintLines(text.replace(/\s+$/, '').split(/\r?\n/), file).map((pieces, k) => {
        const li = document.createElement('li');
        li.className = 'source-line';
        const num = document.createElement('span');
        num.className = 'source-num';
        num.textContent = String(k + 1);
        const body = document.createElement('code');
        body.className = 'source-text';
        body.append(...pieces.map(colored));
        li.append(num, body);
        return li;
      }),
    );
  }
  list.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const row = list.children[line - 1] as HTMLElement | undefined;
  if (!row) return;
  row.setAttribute('aria-current', 'step');
  // Rola só a coluna do código: a página fica onde a pessoa está lendo.
  const [top, bottom] = [row.offsetTop - list.offsetTop, row.offsetTop - list.offsetTop + row.offsetHeight];
  if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) list.scrollTop = top - list.clientHeight / 3;
}

function load(run: SavedRun) {
  player.stop();
  sources = run.sources;
  shown = undefined;
  history.load(run.snapshots);
  postToPanel({ type: 'reset' });
  postToPanel({ type: 'session', state: 'ended' });
  const title = t.title(run.snapshots[0].file);
  document.title = title;
  byId('viewer-title').textContent = title;
  show();
}

function pickFile(): Promise<string | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', () => resolve(input.files?.[0]?.text()));
    input.addEventListener('cancel', () => resolve(undefined));
    input.click();
  });
}

async function openFile(compare: boolean) {
  const text = await pickFile();
  if (text === undefined) return;
  const run = parseRun(text);
  if (!run) postToPanel({ type: 'error', text: invalidSession(language) });
  else if (compare) {
    compared = summarizeSession(run.snapshots);
    show();
  } else load(run);
}

function download(name: string, type: string, data: BlobPart) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fromBase64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

async function start() {
  const inside = document.getElementById('session')?.textContent;
  const text = inside ?? (await openLink(location.hash));
  const run = text === undefined ? undefined : parseRun(text);
  if (run) load(run);
  else if (inside !== undefined || location.hash.length > 1) postToPanel({ type: 'error', text: t.brokenLink });
}

onPanelMessage((msg) => {
  switch (msg.type) {
    case 'ready':
      postToPanel({ type: 'session', state: 'idle' });
      void start();
      break;
    case 'next':
      next();
      break;
    case 'forward':
      if (history.forward()) show();
      break;
    case 'back':
      if (history.back()) show();
      break;
    case 'goto':
      if (history.goto(msg.step)) show();
      break;
    case 'run':
      if (history.goto(1)) show();
      break;
    case 'play':
      player.toggle();
      break;
    case 'find':
      if (history.find(msg.query, msg.dir)) show();
      else postToPanel({ type: 'find-miss', query: msg.query });
      break;
    case 'open-session':
      void openFile(msg.compare);
      break;
    case 'compare-close':
      compared = undefined;
      show();
      break;
    case 'save-session':
      download('code-scope.session.json', 'application/json', serializeSession(history.all(), sources));
      break;
    case 'export-css':
      postToPanel({ type: 'css', text: byId('cs-css').textContent ?? '' });
      break;
    case 'save-image':
      download(`code-scope-passo-${msg.step}.png`, 'image/png', fromBase64(msg.data));
      break;
    case 'save-gif':
      download('code-scope.gif', 'image/gif', fromBase64(msg.data));
      break;
    case 'feedback':
      window.open(FEEDBACK_URL, '_blank', 'noopener');
      break;
  }
});
window.addEventListener('hashchange', () => void start());
