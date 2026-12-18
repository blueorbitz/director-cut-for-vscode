// Pure state for the webview: what the host last sent plus the few local drafts.
// No React and no DOM here, so it can be tested in plain node.
import type { Scene, SceneKind } from '../../src/core/schemas';
import type { ChatEntryView, HostToView, JobView, StepName, ViewToHost } from '../../src/shared/protocol';

export interface VsApi {
  postMessage(message: ViewToHost): void;
  getState(): unknown;
  setState(state: unknown): void;
}

export type Tab = 'job' | 'chat';

/** One scene in the storyboard editor. Seconds stay text while typing. */
export interface EditScene {
  id: string;
  title: string;
  kind: SceneKind;
  seconds: string;
  narration: string;
  roadmap?: boolean;
}

export interface Draft {
  /** Storyboard version the edits started from. */
  base: number;
  scenes: EditScene[];
  saving: boolean;
}

export interface ToastView {
  id: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

export interface AppState {
  job?: JobView;
  model?: string;
  /** Where `model` comes from: picked by the user, the configured default, or nothing yet. */
  modelSource?: 'picked' | 'default' | 'none';
  chat: ChatEntryView[];
  /** Id of the chat entry that is streaming right now. */
  streaming?: string;
  /** Text for the aria-live region. `n` changes so repeated text is announced again. */
  live: { text: string; n: number };
  toast?: ToastView;
  crewChanged: boolean;
  draft: Draft | null;
}

export type UiAction =
  | { t: 'ui/draftEdit'; scenes: EditScene[]; base: number }
  | { t: 'ui/draftDiscard' }
  | { t: 'ui/draftKeep'; base: number }
  | { t: 'ui/draftSaving' }
  | { t: 'ui/toastClear' };

export type Action = HostToView | UiAction;

export const STATUS_LABEL: Record<JobView['status'], string> = {
  draft: 'Draft',
  awaiting_confirmation: 'Waiting for your go-ahead',
  understanding: 'The crew is reading your brief',
  storyboard_review: 'Storyboard ready for review',
  building: 'Building scenes',
  paused: 'Paused',
  scenes_review: 'Scenes ready for review',
  rendering: 'Making the final cut',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled'
};

export const STEP_LABEL: Record<StepName, string> = {
  brief: 'Brief',
  storyboard: 'Storyboard',
  scenes: 'Scenes',
  final: 'Final cut'
};

export function initialState(job?: JobView, chat: ChatEntryView[] = [], model?: string): AppState {
  const s: AppState = { chat, live: { text: '', n: 0 }, crewChanged: false, draft: null };
  if (job) s.job = job;
  if (model !== undefined) s.model = model;
  return s;
}

let toastSeq = 0;

export function reduce(state: AppState, action: Action): AppState {
  switch (action.t) {
    case 'state': {
      const prev = state.job;
      let next: AppState = { ...state, job: action.job };
      if (action.model !== undefined) next.model = action.model;
      else delete next.model;
      if (action.modelSource !== undefined) next.modelSource = action.modelSource;
      if (prev && prev.status !== action.job.status) {
        next.live = { text: `Job status: ${STATUS_LABEL[action.job.status]}`, n: state.live.n + 1 };
      }
      const sb = action.job.storyboard;
      // A save has landed when the host holds a newer version, or (the storyboard editor, where the document is the
      // truth) scenes equal to the draft. Keeping a saved draft would hide every later change, such as Undo (D-3).
      const scenesMoved = Boolean(prev?.storyboard && sb && !sameScenes(toEditScenes(sb.scenes), toEditScenes(prev.storyboard.scenes)));
      if (state.draft?.saving && sb && (sb.version !== state.draft.base || scenesMoved || sameScenes(toEditScenes(sb.scenes), state.draft.scenes))) next = { ...next, draft: null, crewChanged: false };
      else if (!state.draft) next = { ...next, crewChanged: false };
      return next;
    }
    case 'chat':
      return { ...state, chat: action.entries };
    case 'chatDelta': {
      const i = state.chat.findIndex((e) => e.id === action.id);
      const chat = state.chat.slice();
      const found = i >= 0 ? chat[i] : undefined;
      if (found) chat[i] = { ...found, text: (found.text ?? '') + action.text };
      else chat.push({ id: action.id, at: '', kind: 'assistant', text: action.text });
      return { ...state, chat, streaming: action.id };
    }
    case 'chatDone': {
      const next = { ...state };
      if (state.streaming === action.id) delete next.streaming;
      return next;
    }
    case 'announce':
      return { ...state, live: { text: action.text, n: state.live.n + 1 } };
    case 'toast': {
      const next: AppState = { ...state, toast: { id: ++toastSeq, level: action.level, text: action.text } };
      if (action.level === 'error' && state.draft?.saving) next.draft = { ...state.draft, saving: false };
      return next;
    }
    case 'storyboardChangedByCrew':
      return { ...state, crewChanged: true };
    case 'ui/draftEdit':
      return { ...state, draft: { base: state.draft?.base ?? action.base, scenes: action.scenes, saving: false } };
    case 'ui/draftDiscard':
      return { ...state, draft: null, crewChanged: false };
    case 'ui/draftKeep':
      return state.draft ? { ...state, draft: { ...state.draft, base: action.base }, crewChanged: false } : state;
    case 'ui/draftSaving':
      return state.draft ? { ...state, draft: { ...state.draft, saving: true } } : state;
    case 'ui/toastClear': {
      const next = { ...state };
      delete next.toast;
      return next;
    }
  }
  // A message type this build does not know (a newer host, a test-only message) must never wipe the state.
  return state;
}

/** True when unsaved edits would be replaced by what the host now holds. */
export function draftConflicts(state: AppState): boolean {
  const sb = state.job?.storyboard;
  const d = state.draft;
  if (!d || d.saving || !sb) return false;
  return state.crewChanged || sb.version !== d.base;
}

export function toEditScenes(scenes: readonly { id: string; title: string; kind: SceneKind; seconds: number; narration: string; roadmap?: boolean }[]): EditScene[] {
  return scenes.map((s) => {
    const e: EditScene = { id: s.id, title: s.title, kind: s.kind, seconds: String(s.seconds), narration: s.narration };
    if (s.roadmap) e.roadmap = true;
    return e;
  });
}

export function sameScenes(a: readonly EditScene[], b: readonly EditScene[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface SceneProblems {
  /** Whole-list problem, if any. */
  list?: string;
  /** Problems by scene id. */
  byScene: Record<string, { title?: string; seconds?: string }>;
  ok: boolean;
}

export function validateScenes(scenes: readonly EditScene[], min: number, max: number, maxSeconds: number): SceneProblems {
  const out: SceneProblems = { byScene: {}, ok: true };
  if (scenes.length < min) out.list = `A storyboard needs at least ${min} scenes.`;
  else if (scenes.length > max) out.list = `A storyboard allows at most ${max} scenes.`;
  if (out.list) out.ok = false;
  for (const s of scenes) {
    const p: { title?: string; seconds?: string } = {};
    if (!s.title.trim()) p.title = 'Give the scene a title.';
    const n = Number(s.seconds);
    if (s.seconds.trim() === '' || !Number.isFinite(n) || n < 1 || n > maxSeconds) p.seconds = `Seconds must be a number from 1 to ${maxSeconds}.`;
    if (p.title || p.seconds) {
      out.byScene[s.id] = p;
      out.ok = false;
    }
  }
  return out;
}

export function toScenes(scenes: readonly EditScene[]): Scene[] {
  return scenes.map((s) => {
    const sc: Scene = { id: s.id, title: s.title.trim(), kind: s.kind, seconds: Math.round(Number(s.seconds)), narration: s.narration };
    if (s.roadmap) sc.roadmap = true;
    return sc;
  });
}

export function nextSceneId(scenes: readonly { id: string }[]): string {
  const used = new Set(scenes.map((s) => s.id));
  let n = scenes.length + 1;
  while (used.has(`s${n}`)) n++;
  return `s${n}`;
}

/** 'panel' is the job panel with every step; 'storyboard' is the storyboard.json custom editor (one step, no step bar). */
export type ViewMode = 'panel' | 'storyboard';

export interface HostPage {
  mode: ViewMode;
  jobId?: string;
  /** Integration tests only: answer 'dc:dump' with the rendered text. */
  test: boolean;
}

/** Reads what the host put on <body>: data-mode, data-job-id and data-test. */
export function readHostPage(data: Record<string, string | undefined>): HostPage {
  const page: HostPage = { mode: data.mode === 'storyboard' ? 'storyboard' : 'panel', test: data.test === '1' };
  if (data.jobId) page.jobId = data.jobId;
  return page;
}

/** What vscode.getState / setState holds. */
const TAB_ORDER: readonly Tab[] = ['job', 'chat'];

/** The tab an arrow, Home or End key moves to from `current` (WAI-ARIA tabs pattern), or undefined for other keys. */
export function tabForKey(current: Tab, key: string): Tab | undefined {
  const n = TAB_ORDER.length;
  const i = Math.max(0, TAB_ORDER.indexOf(current));
  if (key === 'ArrowRight') return TAB_ORDER[(i + 1) % n];
  if (key === 'ArrowLeft') return TAB_ORDER[(i + n - 1) % n];
  if (key === 'Home') return TAB_ORDER[0];
  if (key === 'End') return TAB_ORDER[n - 1];
  return undefined;
}
export interface Persisted {
  /** The job this webview shows. The host reads it to restore the panel after a reload. */
  jobId?: string;
  step?: StepName;
  tab?: Tab;
  scroll?: number;
  scene?: string;
  draft?: Draft;
  brief?: unknown;
}

export function readPersisted(api: VsApi): Persisted {
  const raw = api.getState();
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Persisted) : {};
}

export function reachedStep(job: JobView, step: StepName): boolean {
  return job.steps[step] !== 'locked';
}
