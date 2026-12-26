// Ports: what the app/agent layers need from the outside world (child processes, VS Code tasks, browsers).
// Implemented in src/infra (processes) and src/ui (VS Code adapters). No `vscode` import here.
import type { Step } from './schemas';

export type ProgressFn = (p: { percent?: number; label?: string }) => void;

export class PortError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'PortError';
  }
}

// ---------------------------------------------------------------- capture (Playwright)

export interface CaptureRequest {
  jobId: string;
  sceneId: string;
  url: string;
  steps: Step[];
  viewport: { width: number; height: number };
  outDir: string;
  /** Playwright storage state file, when a login session exists. */
  authStatePath?: string;
  masks?: string[];
  signal: AbortSignal;
  onProgress?: ProgressFn;
}

export interface CaptureResult {
  /** Absolute paths. */
  clip: string;
  still: string;
  events: string;
}

/** Throws PortError with code LOGIN_REQUIRED, SECRET_FIELD_REFUSED, STEP_FAILED, ABORTED, CAPTURE_FAILED. */
export interface CapturePort {
  capture(req: CaptureRequest): Promise<CaptureResult>;
}

// ---------------------------------------------------------------- sign-in

export interface SignInHandle {
  /** Resolves when the headed browser is ready for the user. */
  ready: Promise<void>;
  /** Saves the session to the state path and closes the browser. */
  save(): Promise<void>;
  cancel(): Promise<void>;
}

export interface AuthPort {
  signIn(loginUrl: string, statePath: string): SignInHandle;
  forget(statePath: string): Promise<void>;
  exists(statePath: string): Promise<boolean>;
}

// ---------------------------------------------------------------- voice

export interface VoiceRequest {
  text: string;
  /** Where to write the wav. */
  outWav: string;
  provider: 'piper' | 'openai' | 'elevenlabs' | 'none';
  voice?: string;
  signal: AbortSignal;
}

export interface VoiceResult {
  /** Undefined when provider is none. */
  wavPath?: string;
  durationSeconds: number;
}

export interface VoicePort {
  synthesize(req: VoiceRequest): Promise<VoiceResult>;
}

// ---------------------------------------------------------------- scene tooling (HyperFrames, runtime/check-scene.mjs)

/** One problem the scene check found: a HyperFrames lint error or a refused input, with its line in scene.html or scene.js. */
export interface TypeIssue {
  file: string;
  line: number;
  column: number;
  message: string;
}

/** What the kit's Probe saw on one rendered frame. Same shape as ProbeData in runtime/src/kit/Probe.tsx. */
export interface FrameProbe {
  size: { w: number; h: number };
  texts: Array<{ t: string; x: number; y: number; w: number; h: number; fs: number; color: string }>;
  marks: Record<string, number>;
  window?: { x: number; y: number; w: number; h: number };
  cursor?: { x: number; y: number; click: boolean };
  ids: Array<{ id: string; x: number; y: number; w: number; h: number }>;
}

/** One frame rendered for the layout checks. `png` is full size, `jpg` (two thirds size) only when asked for. */
export interface CheckedFrame {
  frame: number;
  png: string;
  jpg?: string;
  probe?: FrameProbe;
}

export interface ScenePort {
  /** Lints one scene folder (scene.html, scene.js, props.json) with the HyperFrames linter. Empty array means clean. */
  checkScene(sceneDir: string, signal: AbortSignal): Promise<TypeIssue[]>;
  /** Renders still.png of the middle frame. */
  renderStill(sceneDir: string, signal: AbortSignal): Promise<{ still: string }>;
  /** Renders these frames into <sceneDir>/check, with a probe of the page for each. A frame with `jpeg` also gets a JPEG. */
  checkFrames(sceneDir: string, frames: Array<{ frame: number; jpeg?: boolean }>, signal: AbortSignal): Promise<CheckedFrame[]>;
  /** Full size mp4 of one scene for the review panel and the large view (1:1 with the final cut, a little more compressed). */
  renderPreview(sceneDir: string, outMp4: string, signal: AbortSignal, onProgress?: ProgressFn): Promise<string>;
}

// ---------------------------------------------------------------- final cut

export interface FinalCutManifest {
  output: string;
  fps: number;
  width: number;
  height: number;
  scenes: Array<{
    id: string;
    /** the scene version folder (scene.html, scene.js, props.json) */
    dir: string;
    props: Record<string, unknown>;
    assets?: { audio?: string; clip?: string };
    /** where the rendered scene is kept for the next final cut, by scene version */
    cache?: string;
  }>;
  music?: { file: string; volume: number; duckedVolume: number };
}

export interface RenderPort {
  finalCut(manifest: FinalCutManifest, signal: AbortSignal, onProgress?: ProgressFn): Promise<{ output: string }>;
}

// ---------------------------------------------------------------- run the app

export interface RunningApp {
  baseUrl: string;
  stop(): Promise<void>;
}

export interface AppRunnerPort {
  /** Starts per the run spec (task, launch or url), waits for readiness, returns a handle that stops only what we started. */
  start(
    spec: { mode: 'task' | 'launch' | 'url'; task?: string; launch?: string; url?: string; readyWhen?: string; timeoutSeconds?: number },
    signal: AbortSignal
  ): Promise<RunningApp>;
}

// ---------------------------------------------------------------- setup

export interface SetupItem {
  id: 'node' | 'runtime' | 'playwright' | 'ffmpeg' | 'voice' | 'model' | 'pathLength' | 'trust';
  label: string;
  state: 'pass' | 'warn' | 'fail';
  required: boolean;
  detail: string;
  /** Exact shell command to fix it, when there is one. */
  fixCommand?: string;
  /** Action id the UI can run, e.g. installRuntime. */
  fixAction?: 'installRuntime' | 'installPlaywright' | 'installPiper' | 'pickModel' | 'trustWorkspace';
}

export interface SetupReport {
  items: SetupItem[];
  /** True when every required item passes. */
  ready: boolean;
}

export interface SetupPort {
  check(): Promise<SetupReport>;
  installRuntime(onProgress: ProgressFn, signal: AbortSignal): Promise<void>;
  installPlaywright(onProgress: ProgressFn, signal: AbortSignal): Promise<void>;
  installPiper(onProgress: ProgressFn, signal: AbortSignal): Promise<void>;
  removeRuntime(): Promise<void>;
}

// ---------------------------------------------------------------- bundle of everything infra provides

export interface Ports {
  capture: CapturePort;
  auth: AuthPort;
  voice: VoicePort;
  scene: ScenePort;
  render: RenderPort;
  appRunner: AppRunnerPort;
  setup: SetupPort;
}

/** Simple persisted key-value store (VS Code Memento in the extension, a Map in tests). */
export interface KeyValueStore {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): Promise<void>;
}

export interface Logger {
  debug(msg: string): void;
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

// ---------------------------------------------------------------- host services the extension supplies

export interface TaskHandle {
  /** Stops the task or debug session. Safe to call twice. */
  stop(): Promise<void>;
}

/** Implemented in src/ui with vscode.tasks and vscode.debug. */
export interface TaskHost {
  isTrusted(): boolean;
  runTask(label: string): Promise<TaskHandle>;
  startLaunch(name: string): Promise<TaskHandle>;
}

/** Implemented in src/ui with vscode SecretStorage. */
export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}
