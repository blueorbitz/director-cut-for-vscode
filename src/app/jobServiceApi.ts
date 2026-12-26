// The facade the UI talks to. Implemented by src/app/jobService.ts. No `vscode` import.
// Every method that is a gate (user-only action) is a method here and takes no actor:
// the implementation passes actor 'ui'. Models and tools never get this object.
import type { ChatModel, ModelClient } from '../agent/modelClient';
import type { ModelRef, Role } from '../agent/modelPicker';
import type { LoadedConfig } from '../core/config';
import type { JobStore } from '../core/jobStore';
import type { KeyValueStore, Logger, Ports } from '../core/ports';
import type { Brief, JobState, Scene } from '../core/schemas';
import type { ChatEntryView, FeedbackImage, JobView } from '../shared/protocol';

export type JobEventKind =
  | 'created'
  | 'removed'
  | 'state'
  | 'storyboard'
  | 'scene'
  | 'progress'
  | 'chat'
  | 'aiChange'
  | 'needSignIn'
  | 'needUrlConfirm'
  | 'finished'
  | 'error'
  /** A scene's check ran. Read the result with getTypeIssues(jobId, sceneId). */
  | 'typeIssues'
  /** Review with AI started, finished, failed or was answered for a scene (sceneId is set). The view reads it with getJobView. */
  | 'review'
  /** Something degraded but the run goes on (for example a voice fell back to captions only). Shown as a toast. */
  | 'warning'
  | 'queued'
  /** Feedback, a rebuild or a narration change was queued for a scene. Shown as a toast. */
  | 'queued'
  /** A short result the user should see (for example what an AI edit changed). Shown as a toast. */
  | 'notice';

export interface JobEvent {
  jobId: string;
  kind: JobEventKind;
  /** Short text for the live region or a toast, when there is one. */
  message?: string;
  /** For 'progress' events of a long step (the final cut): 0 to 100 when the step reports a figure. */
  percent?: number;
  /** The scene the event is about, when there is one (always set for 'typeIssues'). */
  sceneId?: string;
}

/** One problem the scene check found. `file` is the absolute path of the file (scene.html or scene.js). */
export interface SceneTypeIssue {
  file: string;
  /** 1-based, as tsc prints it. 0 when unknown. */
  line: number;
  column: number;
  message: string;
}

export type Unsubscribe = () => void;

/** What syncStoryboardFile did with a storyboard.json that something other than the store wrote. */
export interface StoryboardSyncResult {
  /**
   * unchanged: it already matches the store. saved: a valid edit became a new version. restored: it only lagged
   * behind (or was missing) and was rewritten from the store. refused: the job is not editable now (for example while
   * rendering), the file was put back. invalid: it is not a valid storyboard, left for the user to fix. ignored: no storyboard yet.
   */
  result: 'unchanged' | 'saved' | 'restored' | 'refused' | 'invalid' | 'ignored';
  message?: string;
}

export interface JobSummary {
  id: string;
  title: string;
  status: JobState['status'];
  interrupted: boolean;
  updatedAt: string;
  scenes: Array<{ id: string; title: string; status: string; version: number }>;
  storyboardVersion: number;
  hasOutput: boolean;
}

export interface CreateJobInput {
  title: string;
  brief: Brief;
}

export interface ChatTurnOptions {
  /** The model the user picked. When absent the service asks the ModelPicker. */
  model?: ChatModel;
  signal?: AbortSignal;
  /** Streamed text of the assistant reply. */
  onDelta?: (text: string) => void;
}

export interface UriMapper {
  /** Turns an absolute file path into a URI string the webview may load. */
  toWebviewUri(absPath: string): string;
}

export interface JobServiceApi {
  onDidChange(listener: (e: JobEvent) => void): Unsubscribe;

  // ---- read
  listJobs(): Promise<{ jobs: JobSummary[]; invalid: Array<{ id: string; error: string }> }>;
  getJobView(id: string, uris: UriMapper): Promise<JobView>;
  getChat(id: string): Promise<ChatEntryView[]>;
  /** Folder of one job on disk. */
  jobDir(id: string): string;
  sceneFile(id: string, sceneId: string, version?: number): string;
  /**
   * The video of one scene for the large view: a recorded scene returns its clip, a staged scene or card its full size
   * preview. A preview made by an older version (smaller, more compressed) is rendered again once.
   */
  previewVideo(id: string, sceneId: string, onProgress?: (percent: number | undefined, label: string) => void): Promise<string>;
  /** Problems of the scene's last type check. Empty when it was clean or never ran. */
  getTypeIssues(id: string, sceneId: string): Promise<SceneTypeIssue[]>;

  // ---- create and edit (not gates)
  createJob(input: CreateJobInput, opts?: { model?: ChatModel }): Promise<string>;
  /** Creates a job that stays in `draft` (the full brief form). Nothing runs until startUnderstanding. */
  createDraft(input: CreateJobInput): Promise<string>;
  /**
   * The user pressed Start on a draft: checks the saved brief, then the crew writes the first storyboard
   * (or the job waits for a third-party URL to be allowed). Not a gate: it only starts reading the brief.
   */
  startUnderstanding(id: string, opts?: { model?: ChatModel }): Promise<void>;
  saveBrief(id: string, brief: Brief): Promise<void>;
  saveStoryboard(id: string, scenes: Scene[]): Promise<void>;
  askAi(id: string, text: string, sceneId?: string): Promise<void>;
  /** Runs queued work that is waiting with nothing running it (for example after VS Code restarted). */
  runQueue(id: string): Promise<void>;
  /** Stops the Ask AI request that runs now and drops the ones that wait. */
  stopAi(id: string): Promise<void>;
  keepAiChange(id: string): Promise<void>;
  undoAiChange(id: string): Promise<void>;
  restoreStoryboard(id: string, version: number): Promise<void>;
  /**
   * Makes the store agree with a storyboard.json that was written outside it (R19.5, B-1, D-2): a valid edit becomes a new
   * version through the same path as saveStoryboard (lock, redaction, rebuild of changed scenes). Optional: a service
   * that cannot do it leaves the file alone.
   */
  syncStoryboardFile?(id: string): Promise<StoryboardSyncResult>;
  /** Queues feedback for one scene. `images`: screenshots the user attached; the builder sees them, or reads notes on them. */
  feedback(id: string, sceneId: string, text: string, images?: FeedbackImage[]): Promise<void>;
  /** Adds reference images (pasted or picked) to one scene, or to the whole video when `sceneId` is undefined. */
  addRefs(id: string, sceneId: string | undefined, images: FeedbackImage[]): Promise<void>;
  removeRef(id: string, sceneId: string | undefined, name: string): Promise<void>;
  /** Copies the images of the project's reference folder into the job. Returns how many were added. */
  refsFromFolder(id: string): Promise<number>;
  rebuild(id: string, sceneId: string): Promise<void>;
  editNarration(id: string, sceneId: string, text: string): Promise<void>;
  /**
   * Review with AI: one critic round on the version of the scene that is built. Returns at once; the view's `review` for the
   * scene is 'running', then 'ready' with the draft for the Feedback box, or 'failed' with the reason. Emits 'review'.
   * Nothing is sent to the builder.
   */
  reviewScene(id: string, sceneId: string): Promise<void>;
  /** Stops a running review. The call that already started is billed. */
  cancelReview(id: string, sceneId: string): Promise<void>;
  /** The user dealt with the draft (replaced, added or discarded it): the view forgets it. */
  reviewApplied(id: string, sceneId: string, n: number): Promise<void>;
  /** The critic-<n>.json of the shown version of a scene: its path, and the prompt the critic was given. */
  criticLog(id: string, sceneId: string, n: number): Promise<{ file: string; prompt: string }>;
  /** Stops the automatic critic loop for this job. Feedback it already queued still runs. */
  stopCriticLoop(id: string): Promise<void>;
  /** Deletes the build files of scenes in the old video format and marks them for a rebuild. Returns their ids. Cannot be undone. */
  deleteOldScenes(id: string): Promise<string[]>;
  /** Saves the critic model the user picked for this job (undefined clears it). */
  setCriticModel(id: string, model: { id: string; vendor: string } | undefined): Promise<void>;
  setStep(id: string, step: JobView['step']): Promise<void>;
  /**
   * Picks the version of a scene the panel shows (in memory, per job). getJobView then sets the scene's
   * selectedVersion and points its preview, still, captions and audio URIs at that version. The latest version clears it.
   */
  selectSceneVersion(id: string, sceneId: string, version: number): Promise<void>;

  // ---- gates: the user did it in the UI
  allowThirdParty(id: string, url: string): Promise<void>;
  confirmStoryboard(id: string): Promise<void>;
  startBuilding(id: string): Promise<void>;
  /**
   * Builds every scene that is not built yet (failed ones too) in one run, and retries a model problem by itself
   * after a wait, so the user does not press Resume again and again. Login and URL questions still stop the run.
   */
  buildAll(id: string): Promise<void>;
  acceptScene(id: string, sceneId: string): Promise<void>;
  unacceptScene(id: string, sceneId: string): Promise<void>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  makeFinalCut(id: string): Promise<void>;
  /** Moves a finished or failed job back so it can be edited again. */
  reopen(id: string): Promise<void>;

  // ---- sign-in (user action, but not a status change)
  signIn(id: string): Promise<void>;
  confirmSignedIn(id: string): Promise<void>;
  forgetSession(): Promise<void>;

  // ---- chat
  chatSend(id: string, text: string, opts?: ChatTurnOptions): Promise<void>;
  chatStop(id: string): void;

  // ---- housekeeping
  /** Interrupted jobs found at start-up. */
  findInterrupted(): Promise<string[]>;
  copyOutput(id: string): Promise<string | undefined>;
  /**
   * Deletes the job folder and emits 'removed'. Refused while something runs for the job.
   * `trash` moves the folder somewhere recoverable instead of deleting it (the UI passes the OS trash).
   */
  deleteJob(id: string, opts?: { trash?: (dir: string) => Promise<void> }): Promise<void>;
  /** True while anything runs (a build, a first storyboard, an AI edit, a chat turn). The host defers a restart until idle. */
  isBusy?(): boolean;
  /** New configuration for work that starts from now on. A job that is running keeps the copy it started with (D-7). */
  applyConfig?(next: LoadedConfig): void;
  dispose(): void;
}

export interface JobServiceDeps {
  store: JobStore;
  config: LoadedConfig;
  workspaceRoot: string;
  ports: Ports;
  modelClient: ModelClient;
  /** Lets the service ask the user to pick a model when none is remembered. */
  pickModelUi: (models: ChatModel[]) => Promise<ChatModel | undefined>;
  storage: KeyValueStore;
  log: Logger;
  /** Extra literal secrets to mask (for example values from .env). */
  secrets?: string[];
  /** Per-role model overrides from settings, read on every run. Additive. */
  roleOverrides?: () => Partial<Record<Role, ModelRef>>;
  /** The default model from settings, used when the user has not picked one. */
  defaultModel?: () => ModelRef | undefined;
  /** Scene quality and critic settings, read on every use so a change applies at once. */
  settings?: () => SceneSettings;
}

/** The settings directorsCut.scene.layoutChecks, directorsCut.critic.* and directorsCut.model.visionOverride. */
export interface SceneSettings {
  layoutChecks: boolean;
  critic: { enabled: boolean; autoLoop: boolean; maxCallsPerJob: number };
  /** "vendor/id" to true (vision) or false (no vision) */
  visionOverride: Record<string, boolean>;
}

export const DEFAULT_SCENE_SETTINGS: SceneSettings = { layoutChecks: true, critic: { enabled: true, autoLoop: false, maxCallsPerJob: 6 }, visionOverride: {} };

/** Signature of the factory in src/app/jobService.ts. */
export type CreateJobService = (deps: JobServiceDeps) => JobServiceApi;
