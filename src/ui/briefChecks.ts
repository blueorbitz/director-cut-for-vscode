// Brief checks before a job starts (R3.4, R3.5). Pure: the questions come in through callbacks, so each rule is unit tested.
import type { Brief, RunSpec } from '../core/schemas';

/** R3.4: the brief has neither a subject nor a source. */
export function lacksSubject(brief: Pick<Brief, 'text' | 'source'>): boolean {
  return brief.text.trim().length === 0 && brief.source.type === 'none';
}

/** True when `run` says how to reach a running app: a URL, a task or a launch configuration. */
export function hasRunTarget(run: RunSpec | undefined): boolean {
  if (!run) return false;
  if (run.mode === 'task') return Boolean(run.task);
  if (run.mode === 'launch') return Boolean(run.launch);
  return Boolean(run.url);
}

/** R3.5: look is `real`, the source is not a URL, and there is no run mode or URL to record. */
export function needsRunChoice(brief: Pick<Brief, 'look' | 'source' | 'run'>): boolean {
  return brief.look === 'real' && brief.source.type !== 'url' && !hasRunTarget(brief.run);
}

/** The normalised http(s) URL, or undefined when `value` is not one. */
export function validAppUrl(value: string): string | undefined {
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export type RunChoice = { kind: 'url'; url: string } | { kind: 'staged' } | { kind: 'edit' };

/**
 * Asks once when R3.5 applies. Returns the brief to use: the same object when nothing was needed, a copy with the
 * app URL or the staged (faux) look, or undefined when the user cancelled or went to edit the run settings.
 */
export async function resolveRunSettings(brief: Brief, ask: (brief: Brief) => Promise<RunChoice | undefined>): Promise<Brief | undefined> {
  if (!needsRunChoice(brief)) return brief;
  const choice = await ask(brief);
  if (!choice || choice.kind === 'edit') return undefined;
  if (choice.kind === 'staged') return { ...brief, look: 'faux' };
  return { ...brief, run: { ...(brief.run ?? { mode: 'url' }), mode: 'url', url: choice.url } };
}

export interface SubjectAnswers {
  text: string;
  audience?: string;
  /** What the viewer should take away. Added to the brief text. */
  takeaway?: string;
}

export interface SubjectQuestion {
  step: 1 | 2 | 3;
  title: string;
  prompt: string;
  required: boolean;
}

export const SUBJECT_QUESTIONS: readonly SubjectQuestion[] = [
  { step: 1, title: 'New video (1 of 3)', prompt: 'What should the video show?', required: true },
  { step: 2, title: 'New video (2 of 3)', prompt: 'Who is it for? Press Enter to skip.', required: false },
  { step: 3, title: 'New video (3 of 3)', prompt: 'What should viewers remember or do afterwards? Press Enter to skip.', required: false }
];

/**
 * R3.4: up to three short questions. Dismissing the first one cancels (undefined). Dismissing or leaving a later
 * one empty skips it, and dismissing a later one also skips the rest.
 */
export async function askSubjectQuestions(ask: (q: SubjectQuestion) => Promise<string | undefined>): Promise<SubjectAnswers | undefined> {
  const first = (await ask(SUBJECT_QUESTIONS[0]!))?.trim();
  if (!first) return undefined;
  const out: SubjectAnswers = { text: first };
  const audience = await ask(SUBJECT_QUESTIONS[1]!);
  if (audience === undefined) return out;
  if (audience.trim()) out.audience = audience.trim();
  const takeaway = await ask(SUBJECT_QUESTIONS[2]!);
  if (takeaway?.trim()) out.takeaway = takeaway.trim();
  return out;
}

/** Folds the answers into a brief. The takeaway goes into the text, where the director reads it. */
export function applySubjectAnswers(brief: Brief, answers: SubjectAnswers): Brief {
  const text = answers.takeaway ? `${answers.text}\n\nViewers should remember or do: ${answers.takeaway}` : answers.text;
  return { ...brief, text, ...(answers.audience ? { audience: answers.audience } : {}) };
}
