import type { Frame } from '../model/frame';
import type { Language } from '../model/messages';
import { doneKey, lessonAt, lessonFile, lessonsOf, trailView, type LessonFile, type LessonLanguage, type TrailProgress } from '../model/trail';
import type { ToWebview } from '../webview/scopeViewProvider';
import { trailStrings } from '../webview/strings';

/*
 * "Primeiros passos" sem saber em que editor está: cada lição é um arquivo de verdade, que a pessoa muda e
 * roda. O editor guarda o progresso, pergunta e abre o arquivo; o que ela mudou nunca é trocado sem ela pedir.
 */

const LABEL: Record<LessonLanguage, string> = { python: 'Python', javascript: 'JavaScript', java: 'Java' };

export interface LessonHost {
  /** As linguagens que este editor sabe rodar. */
  readonly languages: readonly LessonLanguage[];
  language(): Language;
  progress(): TrailProgress;
  save(progress: TrailProgress): Promise<void>;
  /** O programa que está no editor, mesmo com o foco no painel. */
  programFile(): string | undefined;
  post(msg: ToWebview): void;
  /** A posição escolhida, ou nada se a pessoa desistir. */
  pick(title: string, items: { label: string; description?: string }[]): Promise<number | undefined>;
  confirm(text: string, yes: string): Promise<boolean>;
  /** Cria o arquivo se ele ainda não existe e abre no editor. */
  open(lesson: LessonFile): Promise<void>;
  /** Troca o texto do arquivo aberto e salva. */
  restore(file: string, source: string): Promise<void>;
  /** Uma lição nova começa com o painel limpo. */
  clear(): Promise<void>;
  reveal(): Promise<void>;
  /** O que cada linguagem precisa ter instalado. */
  needs?(language: LessonLanguage): string | undefined;
}

export class LessonTrail {
  constructor(private readonly host: LessonHost) {}

  /** O progresso, sem uma linguagem que este editor não roda. */
  private get progress(): TrailProgress {
    const { languages } = this.host;
    const saved = this.host.progress();
    const language = saved.language && languages.includes(saved.language) ? saved.language : languages.length === 1 ? languages[0] : undefined;
    return { done: saved.done, ...(language ? { language } : {}) };
  }

  send() {
    this.host.post({ type: 'trail', trail: trailView(this.progress, this.host.programFile(), this.host.language()) });
  }

  /** O passo desenhado cumpriu o desafio da lição? */
  async shown(frame: Frame) {
    const place = lessonAt(frame.snapshot.file);
    if (!place || frame.exercise?.doneAt === undefined) return;
    const key = doneKey(place.language, place.index);
    const { progress } = this;
    if (progress.done.includes(key)) return;
    await this.host.save({ ...progress, done: [...progress.done, key] });
    this.send();
  }

  async go(where: 'next' | 'list' | 'restore') {
    const file = this.host.programFile();
    const place = lessonAt(file);
    if (where === 'restore') {
      const t = trailStrings(this.host.language());
      if (!file || !place || !(await this.host.confirm(t.restore, t.restoreYes))) return;
      // Quem apagou algo sem querer recomeça dali.
      await this.host.restore(file, lessonFile(place.language, place.index, place.ui).source);
      await this.host.clear();
      return;
    }
    const language = place?.language ?? this.progress.language ?? (await this.pickLanguage());
    if (!language) return;
    if (where === 'list') {
      await this.list(language);
      return;
    }
    const next = trailView({ ...this.progress, language }, file, this.host.language()).next;
    if (next) await this.open(language, next.n - 1);
    else await this.list(language);
  }

  private async pickLanguage(): Promise<LessonLanguage | undefined> {
    const { languages } = this.host;
    const picked = await this.host.pick(
      trailStrings(this.host.language()).pickLanguage,
      languages.map((id) => ({ label: LABEL[id], description: this.host.needs?.(id) })),
    );
    return picked === undefined ? undefined : languages[picked];
  }

  private async list(language: LessonLanguage) {
    const ui = this.host.language();
    const t = trailStrings(ui);
    const { done } = this.progress;
    const lessons = lessonsOf(language).map((l, k) => ({ label: `${k + 1}. ${l.title[ui]}`, description: done.includes(doneKey(language, k)) ? t.done : '' }));
    const change = this.host.languages.length > 1 ? [{ label: t.change, description: LABEL[language] }] : [];
    const picked = await this.host.pick(`${t.lessons}: ${LABEL[language]}`, [...lessons, ...change]);
    if (picked === undefined) return;
    if (picked < lessons.length) return this.open(language, picked);
    const other = await this.pickLanguage();
    if (other) await this.list(other);
  }

  async open(language: LessonLanguage, index: number) {
    await this.host.save({ ...this.progress, language });
    await this.host.clear();
    await this.host.open(lessonFile(language, index, this.host.language()));
    this.send();
    await this.host.reveal();
  }
}
