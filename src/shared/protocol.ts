// Messages between the extension host and the webview, and the data shapes the webview shows.
// Types plus one hand-written validator. No `vscode` import. Shared by src/ui and webview/.
import type { Brief, JobStatus, SceneKind, SceneStatus, Scene } from '../core/schemas';

/** Where the shown model comes from: picked by the user, the configured default, or nothing yet. */
export type ModelSource = 'picked' | 'default' | 'none';

export type StepName = 'brief' | 'storyboard' | 'scenes' | 'final';
export type StepState = 'locked' | 'reached' | 'current';

/** The state of Review with AI for one scene (scene-polish R1). The draft stays until the user answers it. */
export interface ReviewView {
  state: 'running' | 'ready' | 'failed';
  /** the critic-<n>.json of this review */
  n?: number;
  /** 0 to 10, null when the critic did not see the picture */
  score?: number | null;
  summary?: string;
  /** the text for the Feedback box: not applied until the user chooses (R1.3) */
  draft?: string;
  mode?: 'vision' | 'text';
  /** vision unknown, vague fixes left out, ... */
  notes?: string[];
  /** why it failed, one line */
  error?: string;
}

export type VisionView = 'vision' | 'none' | 'unknown';

/** Who builds and who reviews, for the two chips of the scene view, and the call count of the job. */
export interface CriticView {
  enabled: boolean;
  autoLoop: boolean;
  calls: number;
  maxCalls: number;
  builder?: { name: string; vision: VisionView };
  /** The model list is still loading: the chips and the "no critic" note wait for it. */
  modelsLoading?: boolean;
  /** The user pressed Stop on the automatic loop for this job. */
  loopStopped?: boolean;
  /** Per scene: review rounds so far and, when the loop stopped for it, why (in words). */
  scenes?: Record<string, { rounds: number; maxRounds: number; stop?: string }>;
  /** Missing when no critic is set and the builder cannot see: the scene view says so once. */
  critic?: { name: string; vision: VisionView; source: 'job' | 'settings' | 'builder' };
}

export interface SceneView {
  id: string;
  title: string;
  kind: SceneKind;
  seconds: number;
  narration: string;
  roadmap?: boolean;
  /** This scene's own reference images (storyboard step). Missing when there are none. */
  refs?: RefView[];
  /** What the builder gets from the references. Missing when the scene and the project have none. */
  refsUsed?: RefsUsedView;
  status: SceneStatus;
  /** Latest committed version. 0 when none. */
  version: number;
  acceptedVersion?: number;
  versions: number[];
  error?: string;
  /** Webview URIs, set only when the file exists. */
  previewUri?: string;
  stillUri?: string;
  captionsUri?: string;
  audioUri?: string;
  /** True for a scene that is building right now. */
  active?: boolean;
  /** A feedback, rebuild or narration change waits in the queue for this scene. It runs after the current scene. */
  queued?: 'feedback' | 'rebuild' | 'narration';
  /** The queued feedback was written by the automatic critic loop, not the user. */
  queuedByCritic?: boolean;
  /**
   * The version the user picked to look at, when it is not the latest. previewUri, stillUri, captionsUri and
   * audioUri then point to this version. Set through selectVersion.
   */
  selectedVersion?: number;
  /** Review with AI: running, a draft waiting to be applied, or the reason it failed. */
  review?: ReviewView;
  /** The critic-<n>.json files of the version shown, as numbers. */
  criticLogs?: number[];
  /** Feedback sent for this scene that has not run yet, oldest first. */
  queuedFeedback?: Array<{ text: string; imageUris?: string[]; byCritic?: boolean }>;
  /** The feedback the version shown was built from, and what the builder says it changed for it. */
  builtFrom?: { version: number; text: string; imageUris?: string[]; byCritic?: boolean; changes?: string[] };
}

export interface StoryboardMetaView {
  version: number;
  by: 'user' | 'crew';
  at: string;
  summary: string;
}

export interface AiChangeView {
  fromVersion: number;
  toVersion: number;
  summary: string;
  added: string[];
  removed: string[];
  changed: string[];
}

export interface OutputFileView {
  name: string;
  uri: string;
  bytes: number;
}

export interface RunView {
  live: boolean;
  paused: boolean;
  interrupted: boolean;
  sceneId?: string;
  label?: string;
  /** 0 to 1. */
  progress?: number;
  needsSignIn?: boolean;
  /** Build all is on: a model problem is retried by itself. */
  keepGoing?: boolean;
  /** Third-party URL waiting for the user to allow it. */
  needsUrlConfirm?: string;
  /**
   * Why the run is held while the job stays 'building' (a login, a URL to allow, a model error). With
   * neither needsSignIn nor needsUrlConfirm set, the user fixes the cause and presses Resume.
   */
  holdReason?: string;
}

export interface JobView {
  id: string;
  title: string;
  status: JobStatus;
  step: StepName;
  steps: Record<StepName, StepState>;
  brief: Brief;
  storyboard?: {
    version: number;
    by: 'user' | 'crew';
    at: string;
    summary: string;
    scenes: SceneView[];
    totalSeconds: number;
    estimate: { modelCalls: number; maxModelCalls: number; recordings: number; voiceClips: number };
  };
  versions: StoryboardMetaView[];
  pendingAiChange?: AiChangeView;
  run: RunView;
  output: OutputFileView[];
  canConfirm: boolean;
  canStartBuilding: boolean;
  canMakeFinalCut: boolean;
  storyboardLocked: boolean;
  requestsPending: number;
  /** Ask AI requests for the storyboard that wait or run right now. */
  aiRequestsPending?: number;
  critic?: CriticView;
  error?: string;
  /** Scenes still made in the old video format, as "id (title)". They must be rebuilt; the final cut waits for them. */
  oldScenes?: string[];
  /** Reference images for the whole video (storyboard step). Missing when there are none. */
  refs?: RefView[];
}

/** A reference image the user added: its file name (used to remove it) and a webview URI. */
export interface RefView {
  name: string;
  uri: string;
}

/** What the builder receives for a scene: its own references, then the project's, and how they reach it. */
export interface RefsUsedView {
  scene: number;
  project: number;
  /** Missing while the model list still loads: the label of the builder is not known yet. */
  how?: 'images' | 'notes' | 'unread';
  /** The critic model that describes them, for how: notes. */
  by?: string;
}

export interface ChatEntryView {
  id: string;
  at: string;
  kind: 'user' | 'assistant' | 'run' | 'note';
  text?: string;
  run?: { role: string; sceneId?: string; status: 'running' | 'done' | 'failed'; label: string; detail?: string; /** The model the run used, when the runner reports it (R16.8). */ model?: string };
}

export type HostToView =
  | { t: 'state'; job: JobView; model?: string; modelSource?: ModelSource }
  | { t: 'chat'; entries: ChatEntryView[] }
  | { t: 'chatDelta'; id: string; text: string }
  | { t: 'chatDone'; id: string }
  | { t: 'announce'; text: string }
  | { t: 'toast'; level: 'info' | 'warn' | 'error'; text: string }
  | { t: 'storyboardChangedByCrew' };

export type ViewToHost =
  | { t: 'ready' }
  | { t: 'setStep'; step: StepName }
  | { t: 'saveBrief'; brief: Brief }
  /** Draft job: the saved brief is ready, the crew may start writing the storyboard. */
  | { t: 'startUnderstanding'; brief?: Brief }
  | { t: 'retry'; brief?: Brief }
  | { t: 'saveStoryboard'; scenes: Scene[] }
  | { t: 'askAi'; text: string; sceneId?: string }
  | { t: 'keepAiChange' }
  | { t: 'undoAiChange' }
  | { t: 'restoreStoryboard'; version: number }
  | { t: 'compareStoryboards'; a: number; b: number }
  | { t: 'confirm' }
  | { t: 'startBuilding' }
  | { t: 'buildAll' }
  | { t: 'runQueue' }
  | { t: 'stopAi' }
  | { t: 'accept'; sceneId: string }
  | { t: 'unaccept'; sceneId: string }
  | { t: 'feedback'; sceneId: string; text: string; images?: FeedbackImage[] }
  /** Reference images of the storyboard: one scene's, or the whole video's when sceneId is missing. */
  | { t: 'addRefs'; sceneId?: string; images: FeedbackImage[] }
  | { t: 'removeRef'; sceneId?: string; name: string }
  /** Copies the images of .director-cut/reference into the job's project references. */
  | { t: 'refsFromFolder' }
  | { t: 'rebuild'; sceneId: string }
  | { t: 'editNarration'; sceneId: string; text: string }
  | { t: 'selectVersion'; sceneId: string; version: number }
  | { t: 'compareVersions'; sceneId: string; a: number; b: number }
  | { t: 'openSceneFile'; sceneId: string }
  | { t: 'openPreviewLarge'; sceneId: string }
  | { t: 'reviewScene'; sceneId: string }
  | { t: 'cancelReview'; sceneId: string }
  | { t: 'reviewApplied'; sceneId: string; n: number }
  | { t: 'openCriticLog'; sceneId: string; n: number }
  | { t: 'copyCriticPrompt'; sceneId: string; n: number }
  | { t: 'pickCriticModel' }
  | { t: 'stopCriticLoop' }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'cancel' }
  | { t: 'finalCut' }
  | { t: 'openOutput'; name: string }
  | { t: 'revealOutput' }
  | { t: 'copyOutput' }
  | { t: 'chatSend'; text: string }
  | { t: 'chatStop' }
  | { t: 'pickModel' }
  | { t: 'signIn' }
  | { t: 'allowUrl' }
  | { t: 'denyUrl' }
  | { t: 'refresh' }
  | { t: 'openStoryboardJson' }
  | { t: 'deleteOldScenes' };

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

const STEP_NAMES: readonly string[] = ['brief', 'storyboard', 'scenes', 'final'];

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function needStr(m: Record<string, unknown>, k: string, max = 20000): string {
  const v = m[k];
  if (typeof v !== 'string') throw new ProtocolError(`${String(m.t)}.${k} must be text`);
  if (v.length > max) throw new ProtocolError(`${String(m.t)}.${k} is too long`);
  return v;
}
function needInt(m: Record<string, unknown>, k: string): number {
  const v = m[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new ProtocolError(`${String(m.t)}.${k} must be a whole number`);
  return v;
}

/** A screenshot the user pasted or picked for scene feedback. base64 without the `data:` prefix. */
export interface FeedbackImage {
  mime: 'image/png' | 'image/jpeg';
  base64: string;
  name?: string;
}
export const MAX_FEEDBACK_IMAGES = 3;
/** Reference images of the storyboard: for one scene, and for the whole video. */
export const MAX_SCENE_REFS = 6;
export const MAX_PROJECT_REFS = 8;
/** About 6 MB of picture: base64 is 4/3 of the bytes. */
export const MAX_FEEDBACK_IMAGE_B64 = 8_000_000;

function parseFeedbackImages(v: unknown, max = MAX_FEEDBACK_IMAGES, field = 'feedback.images'): FeedbackImage[] {
  if (!Array.isArray(v) || v.length > max) throw new ProtocolError(`${field} must be a list of at most ${max}`);
  return v.map((x, i) => {
    if (!isRec(x)) throw new ProtocolError(`${field}[${i}] must be an object`);
    if (x.mime !== 'image/png' && x.mime !== 'image/jpeg') throw new ProtocolError(`${field}[${i}].mime must be image/png or image/jpeg`);
    if (typeof x.base64 !== 'string' || x.base64.length === 0 || x.base64.length > MAX_FEEDBACK_IMAGE_B64 || !/^[A-Za-z0-9+/]+=*$/.test(x.base64)) {
      throw new ProtocolError(`${field}[${i}] is not a picture of at most 6 MB`);
    }
    const img: FeedbackImage = { mime: x.mime, base64: x.base64 };
    if (typeof x.name === 'string' && x.name) img.name = x.name.slice(0, 120);
    return img;
  });
}

const SIMPLE: readonly string[] = [
  'ready', 'deleteOldScenes', 'keepAiChange', 'undoAiChange', 'confirm', 'startBuilding', 'buildAll', 'runQueue', 'stopAi', 'pause', 'resume', 'cancel', 'finalCut', 'revealOutput',
  'copyOutput', 'refsFromFolder', 'chatStop', 'pickModel', 'pickCriticModel', 'stopCriticLoop', 'signIn', 'allowUrl', 'denyUrl', 'refresh', 'openStoryboardJson'
];

/**
 * Validates a raw message from a webview. Throws ProtocolError on anything unexpected.
 * Deep validation of briefs and scenes happens later in core/schemas.
 */
export function parseViewMessage(raw: unknown): ViewToHost {
  if (!isRec(raw) || typeof raw.t !== 'string') throw new ProtocolError('message must be an object with a type');
  const t = raw.t;
  if (SIMPLE.includes(t)) return { t } as ViewToHost;
  switch (t) {
    case 'setStep': {
      const step = needStr(raw, 'step', 20);
      if (!STEP_NAMES.includes(step)) throw new ProtocolError('unknown step');
      return { t, step: step as StepName };
    }
    case 'startUnderstanding':
    case 'retry':
      if (raw.brief === undefined) return { t } as ViewToHost;
      if (!isRec(raw.brief)) throw new ProtocolError(`${t}.brief must be an object`);
      return { t, brief: raw.brief as unknown as Brief } as ViewToHost;
    case 'saveBrief':
      if (!isRec(raw.brief)) throw new ProtocolError('saveBrief.brief must be an object');
      return { t, brief: raw.brief as unknown as Brief };
    case 'saveStoryboard':
      if (!Array.isArray(raw.scenes) || raw.scenes.length > 50) throw new ProtocolError('saveStoryboard.scenes must be a list');
      return { t, scenes: raw.scenes as Scene[] };
    case 'askAi': {
      const text = needStr(raw, 'text', 4000);
      return typeof raw.sceneId === 'string' ? { t, text, sceneId: needStr(raw, 'sceneId', 40) } : { t, text };
    }
    case 'restoreStoryboard':
      return { t, version: needInt(raw, 'version') };
    case 'compareStoryboards':
      return { t, a: needInt(raw, 'a'), b: needInt(raw, 'b') };
    case 'accept':
    case 'unaccept':
    case 'rebuild':
    case 'openSceneFile':
    case 'openPreviewLarge':
    case 'reviewScene':
    case 'cancelReview':
      return { t, sceneId: needStr(raw, 'sceneId', 40) } as ViewToHost;
    case 'reviewApplied':
    case 'openCriticLog':
    case 'copyCriticPrompt':
      return { t, sceneId: needStr(raw, 'sceneId', 40), n: needInt(raw, 'n') } as ViewToHost;
    case 'feedback': {
      const sceneId = needStr(raw, 'sceneId', 40);
      const text = needStr(raw, 'text', 5000);
      if (raw.images === undefined) return { t, sceneId, text };
      return { t, sceneId, text, images: parseFeedbackImages(raw.images) };
    }
    case 'addRefs': {
      const images = parseFeedbackImages(raw.images, raw.sceneId === undefined ? MAX_PROJECT_REFS : MAX_SCENE_REFS, 'addRefs.images');
      if (images.length === 0) throw new ProtocolError('addRefs.images must have at least one picture');
      return raw.sceneId === undefined ? { t, images } : { t, sceneId: needStr(raw, 'sceneId', 40), images };
    }
    case 'removeRef': {
      const name = needStr(raw, 'name', 160);
      if (!/^[\w.-]+$/.test(name)) throw new ProtocolError('removeRef.name is not a file name');
      return raw.sceneId === undefined ? { t, name } : { t, sceneId: needStr(raw, 'sceneId', 40), name };
    }
    case 'editNarration':
      return { t, sceneId: needStr(raw, 'sceneId', 40), text: needStr(raw, 'text', 5000) } as ViewToHost;
    case 'selectVersion':
      return { t, sceneId: needStr(raw, 'sceneId', 40), version: needInt(raw, 'version') };
    case 'compareVersions':
      return { t, sceneId: needStr(raw, 'sceneId', 40), a: needInt(raw, 'a'), b: needInt(raw, 'b') };
    case 'openOutput':
      return { t, name: needStr(raw, 'name', 200) };
    case 'chatSend':
      return { t, text: needStr(raw, 'text', 8000) };
    default:
      throw new ProtocolError(`unknown message type: ${t}`);
  }
}
