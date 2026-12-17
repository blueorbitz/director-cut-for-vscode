// Data schemas for jobs, briefs, storyboards and requests.
// Hand-written validators (no runtime dependency). Every error carries a field path.
// On-disk shape follows Kiro Crew's Director's Cut v2 so jobs can be copied between the apps.

export const SCHEMA_VERSION = 2;

export const SCENE_KINDS = ['record', 'faux', 'card'] as const;
export const LOOKS = ['auto', 'real', 'faux', 'explainer'] as const;
export const SOURCE_TYPES = ['none', 'folder', 'url', 'gitRange'] as const;
export const RUN_MODES = ['task', 'launch', 'url'] as const;
export const VOICE_PROVIDERS = ['piper', 'openai', 'elevenlabs', 'none'] as const;
export const STEP_ACTIONS = ['goto', 'click', 'type', 'scroll', 'wait'] as const;
export const JOB_STATUSES = [
  'draft',
  'awaiting_confirmation',
  'understanding',
  'storyboard_review',
  'building',
  'paused',
  'scenes_review',
  'rendering',
  'done',
  'failed',
  'cancelled'
] as const;
export const SCENE_STATUSES = ['pending', 'building', 'ready', 'accepted', 'failed'] as const;
export const STEPS = ['brief', 'storyboard', 'scenes', 'final'] as const;
export const REQUEST_TYPES = ['ai', 'feedback', 'rebuild', 'narration', 'brief'] as const;

export type SceneKind = (typeof SCENE_KINDS)[number];
export type Look = (typeof LOOKS)[number];
export type SourceType = (typeof SOURCE_TYPES)[number];
export type RunMode = (typeof RUN_MODES)[number];
export type VoiceProvider = (typeof VOICE_PROVIDERS)[number];
export type StepAction = (typeof STEP_ACTIONS)[number];
export type JobStatus = (typeof JOB_STATUSES)[number];
export type SceneStatus = (typeof SCENE_STATUSES)[number];
export type StepName = (typeof STEPS)[number];
export type RequestType = (typeof REQUEST_TYPES)[number];
export type Actor = 'ui' | 'agent' | 'orchestrator';

export const MIN_SCENES = 3;
export const MAX_SCENES = 12;
export const MIN_LENGTH = 15;
export const MAX_LENGTH = 600;
export const DEFAULT_LENGTH = 60;

export class SchemaError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'SchemaError';
    this.path = path;
  }
}

// ------------------------------------------------------------------ types

export interface RunSpec {
  mode: RunMode;
  task?: string;
  launch?: string;
  url?: string;
  readyWhen?: string;
  timeoutSeconds?: number;
}

export interface VoiceSpec {
  provider: VoiceProvider;
  voice?: string;
}

export interface Brand {
  name: string;
  color: string;
  logo: string;
}

export interface Source {
  type: SourceType;
  value: string;
  range?: string;
}

export interface Brief {
  text: string;
  source: Source;
  look: Look;
  lengthSeconds: number;
  audience: string;
  tone: string;
  brand: Brand;
  run?: RunSpec;
  authSite?: string;
  voice?: VoiceSpec;
}

export interface Step {
  action: StepAction;
  selector?: string;
  text?: string;
  url?: string;
  ms?: number;
  y?: number;
}

export interface Scene {
  id: string;
  title: string;
  kind: SceneKind;
  seconds: number;
  narration: string;
  url?: string;
  steps?: Step[];
  notes?: string;
  roadmap?: boolean;
}

export interface Storyboard {
  version: number;
  scenes: Scene[];
  by: 'user' | 'crew';
  at: string;
  summary: string;
}

export interface SceneState {
  status: SceneStatus;
  /** Latest committed version folder number. 0 means none yet. */
  version: number;
  acceptedVersion?: number;
  error?: string;
}

export interface Owner {
  pid: number;
  sessionId: string;
  at: string;
}

export interface Request {
  id: string;
  type: RequestType;
  sceneId?: string;
  text: string;
  storyboardVersion: number;
  at: string;
}

export interface JobState {
  schema: number;
  id: string;
  title: string;
  status: JobStatus;
  brief: Brief;
  storyboardVersion: number;
  scenes: Record<string, SceneState>;
  requests: Request[];
  thirdPartyOk: string[];
  lastStep: StepName;
  createdAt: string;
  updatedAt: string;
  confirmedAt?: string;
  error?: string;
  owner?: Owner;
  counters: { request: number };
}

// ------------------------------------------------------------------ readers

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function obj(v: unknown, path: string): Obj {
  if (!isObj(v)) throw new SchemaError(path, 'expected an object');
  return v;
}

function str(o: Obj, key: string, path: string, opts: { required?: boolean; def?: string; max?: number } = {}): string {
  const v = o[key];
  if (v === undefined || v === null) {
    if (opts.required) throw new SchemaError(`${path}.${key}`, 'is required');
    return opts.def ?? '';
  }
  if (typeof v !== 'string') throw new SchemaError(`${path}.${key}`, 'expected a string');
  if (opts.max !== undefined && v.length > opts.max) throw new SchemaError(`${path}.${key}`, `longer than ${opts.max} characters`);
  return v;
}

function optStr(o: Obj, key: string, path: string): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new SchemaError(`${path}.${key}`, 'expected a string');
  return v;
}

function num(o: Obj, key: string, path: string, opts: { required?: boolean; def?: number; min?: number; max?: number; int?: boolean } = {}): number {
  const v = o[key];
  if (v === undefined || v === null) {
    if (opts.required) throw new SchemaError(`${path}.${key}`, 'is required');
    return opts.def ?? 0;
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new SchemaError(`${path}.${key}`, 'expected a number');
  if (opts.int && !Number.isInteger(v)) throw new SchemaError(`${path}.${key}`, 'expected an integer');
  if (opts.min !== undefined && v < opts.min) throw new SchemaError(`${path}.${key}`, `must be at least ${opts.min}`);
  if (opts.max !== undefined && v > opts.max) throw new SchemaError(`${path}.${key}`, `must be at most ${opts.max}`);
  return v;
}

function optNum(o: Obj, key: string, path: string, min?: number, max?: number): number | undefined {
  if (o[key] === undefined || o[key] === null) return undefined;
  return num(o, key, path, { min, max });
}

function bool(o: Obj, key: string, path: string, def = false): boolean {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'boolean') throw new SchemaError(`${path}.${key}`, 'expected true or false');
  return v;
}

function oneOf<T extends string>(o: Obj, key: string, path: string, allowed: readonly T[], def?: T): T {
  const v = o[key];
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    throw new SchemaError(`${path}.${key}`, 'is required');
  }
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    throw new SchemaError(`${path}.${key}`, `must be one of ${allowed.join(', ')}`);
  }
  return v as T;
}

function arr(o: Obj, key: string, path: string): unknown[] {
  const v = o[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new SchemaError(`${path}.${key}`, 'expected a list');
  return v;
}

// ------------------------------------------------------------------ parsers

export function parseRunSpec(v: unknown, path = 'run'): RunSpec {
  const o = obj(v, path);
  const spec: RunSpec = { mode: oneOf(o, 'mode', path, RUN_MODES) };
  const task = optStr(o, 'task', path);
  const launch = optStr(o, 'launch', path);
  const url = optStr(o, 'url', path);
  const readyWhen = optStr(o, 'readyWhen', path);
  const timeout = optNum(o, 'timeoutSeconds', path, 1, 3600);
  if (task) spec.task = task;
  if (launch) spec.launch = launch;
  if (url) spec.url = url;
  if (readyWhen) spec.readyWhen = readyWhen;
  if (timeout !== undefined) spec.timeoutSeconds = timeout;
  if (spec.mode === 'task' && !spec.task) throw new SchemaError(`${path}.task`, 'is required when mode is task');
  if (spec.mode === 'launch' && !spec.launch) throw new SchemaError(`${path}.launch`, 'is required when mode is launch');
  if (spec.mode === 'url' && !spec.url) throw new SchemaError(`${path}.url`, 'is required when mode is url');
  return spec;
}

export function parseBrief(v: unknown, path = 'brief'): Brief {
  const o = obj(v, path);
  const src = obj(o.source ?? { type: 'none', value: '' }, `${path}.source`);
  const type = oneOf(src, 'type', `${path}.source`, SOURCE_TYPES, 'none');
  const source: Source = { type, value: str(src, 'value', `${path}.source`) };
  const range = optStr(src, 'range', `${path}.source`);
  if (range) source.range = range;
  if (type !== 'none' && !source.value) throw new SchemaError(`${path}.source.value`, 'is required for this source type');

  const brandObj = obj(o.brand ?? {}, `${path}.brand`);
  const brand: Brand = {
    name: str(brandObj, 'name', `${path}.brand`),
    color: str(brandObj, 'color', `${path}.brand`, { def: '#2563eb' }),
    logo: str(brandObj, 'logo', `${path}.brand`)
  };
  const brief: Brief = {
    text: str(o, 'text', path, { max: 20000 }),
    source,
    look: oneOf(o, 'look', path, LOOKS, 'auto'),
    lengthSeconds: num(o, 'lengthSeconds', path, { def: DEFAULT_LENGTH, min: MIN_LENGTH, max: MAX_LENGTH }),
    audience: str(o, 'audience', path),
    tone: str(o, 'tone', path),
    brand
  };
  if (o.run !== undefined && o.run !== null) brief.run = parseRunSpec(o.run, `${path}.run`);
  const authSite = optStr(o, 'authSite', path);
  if (authSite) brief.authSite = authSite;
  if (o.voice !== undefined && o.voice !== null) {
    const vo = obj(o.voice, `${path}.voice`);
    const voice: VoiceSpec = { provider: oneOf(vo, 'provider', `${path}.voice`, VOICE_PROVIDERS) };
    const name = optStr(vo, 'voice', `${path}.voice`);
    if (name) voice.voice = name;
    brief.voice = voice;
  }
  return brief;
}

export function parseStep(v: unknown, path: string): Step {
  const o = obj(v, path);
  const step: Step = { action: oneOf(o, 'action', path, STEP_ACTIONS) };
  const selector = optStr(o, 'selector', path);
  const text = optStr(o, 'text', path);
  const url = optStr(o, 'url', path);
  const ms = optNum(o, 'ms', path, 0, 120000);
  const y = optNum(o, 'y', path);
  if (selector) step.selector = selector;
  if (text !== undefined) step.text = text;
  if (url) step.url = url;
  if (ms !== undefined) step.ms = ms;
  if (y !== undefined) step.y = y;
  if ((step.action === 'click' || step.action === 'type') && !step.selector) {
    throw new SchemaError(`${path}.selector`, `is required for ${step.action}`);
  }
  if (step.action === 'type' && step.text === undefined) throw new SchemaError(`${path}.text`, 'is required for type');
  if (step.action === 'goto' && !step.url) throw new SchemaError(`${path}.url`, 'is required for goto');
  return step;
}

export function parseScene(v: unknown, path: string): Scene {
  const o = obj(v, path);
  const scene: Scene = {
    id: str(o, 'id', path, { required: true, max: 40 }),
    title: str(o, 'title', path, { required: true, max: 200 }),
    kind: oneOf(o, 'kind', path, SCENE_KINDS),
    seconds: num(o, 'seconds', path, { required: true, min: 1, max: MAX_LENGTH }),
    narration: str(o, 'narration', path, { max: 5000 })
  };
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(scene.id)) throw new SchemaError(`${path}.id`, 'may only use letters, digits, - and _');
  const url = optStr(o, 'url', path);
  const notes = optStr(o, 'notes', path);
  if (url) scene.url = url;
  if (notes) scene.notes = notes;
  if (o.steps !== undefined && o.steps !== null) {
    scene.steps = arr(o, 'steps', path).map((s, i) => parseStep(s, `${path}.steps[${i}]`));
  }
  if (o.roadmap !== undefined && o.roadmap !== null) scene.roadmap = bool(o, 'roadmap', path);
  return scene;
}

export function parseScenes(v: unknown, path = 'scenes'): Scene[] {
  if (!Array.isArray(v)) throw new SchemaError(path, 'expected a list');
  if (v.length < MIN_SCENES) throw new SchemaError(path, `needs at least ${MIN_SCENES} scenes`);
  if (v.length > MAX_SCENES) throw new SchemaError(path, `allows at most ${MAX_SCENES} scenes`);
  const scenes = v.map((s, i) => parseScene(s, `${path}[${i}]`));
  const seen = new Set<string>();
  scenes.forEach((s, i) => {
    if (seen.has(s.id)) throw new SchemaError(`${path}[${i}].id`, `duplicate scene id ${s.id}`);
    seen.add(s.id);
  });
  return scenes;
}

export function parseStoryboard(v: unknown, path = 'storyboard'): Storyboard {
  const o = obj(v, path);
  return {
    version: num(o, 'version', path, { required: true, min: 1, int: true }),
    scenes: parseScenes(o.scenes, `${path}.scenes`),
    by: oneOf(o, 'by', path, ['user', 'crew'] as const, 'user'),
    at: str(o, 'at', path),
    summary: str(o, 'summary', path)
  };
}

export function parseRequest(v: unknown, path = 'request'): Request {
  const o = obj(v, path);
  const req: Request = {
    id: str(o, 'id', path, { required: true }),
    type: oneOf(o, 'type', path, REQUEST_TYPES),
    text: str(o, 'text', path),
    storyboardVersion: num(o, 'storyboardVersion', path, { def: 0, min: 0, int: true }),
    at: str(o, 'at', path)
  };
  const sceneId = optStr(o, 'sceneId', path);
  if (sceneId) req.sceneId = sceneId;
  return req;
}

export function parseSceneState(v: unknown, path: string): SceneState {
  const o = obj(v, path);
  const st: SceneState = {
    status: oneOf(o, 'status', path, SCENE_STATUSES),
    version: num(o, 'version', path, { def: 0, min: 0, int: true })
  };
  const acc = optNum(o, 'acceptedVersion', path, 1);
  if (acc !== undefined) st.acceptedVersion = acc;
  const error = optStr(o, 'error', path);
  if (error) st.error = error;
  return st;
}

export function parseJobState(v: unknown, path = 'state'): JobState {
  const o = obj(v, path);
  const scenesObj = obj(o.scenes ?? {}, `${path}.scenes`);
  const scenes: Record<string, SceneState> = {};
  for (const [k, sv] of Object.entries(scenesObj)) scenes[k] = parseSceneState(sv, `${path}.scenes.${k}`);
  const counters = obj(o.counters ?? { request: 0 }, `${path}.counters`);
  const state: JobState = {
    schema: num(o, 'schema', path, { def: SCHEMA_VERSION }),
    id: str(o, 'id', path, { required: true }),
    title: str(o, 'title', path),
    status: oneOf(o, 'status', path, JOB_STATUSES),
    brief: parseBrief(o.brief, `${path}.brief`),
    storyboardVersion: num(o, 'storyboardVersion', path, { def: 0, min: 0, int: true }),
    scenes,
    requests: arr(o, 'requests', path).map((r, i) => parseRequest(r, `${path}.requests[${i}]`)),
    thirdPartyOk: arr(o, 'thirdPartyOk', path).map((h, i) => {
      if (typeof h !== 'string') throw new SchemaError(`${path}.thirdPartyOk[${i}]`, 'expected a string');
      return h;
    }),
    lastStep: oneOf(o, 'lastStep', path, STEPS, 'brief'),
    createdAt: str(o, 'createdAt', path),
    updatedAt: str(o, 'updatedAt', path),
    counters: { request: num(counters, 'request', `${path}.counters`, { def: 0, min: 0, int: true }) }
  };
  const confirmedAt = optStr(o, 'confirmedAt', path);
  const error = optStr(o, 'error', path);
  if (confirmedAt) state.confirmedAt = confirmedAt;
  if (error) state.error = error;
  if (o.owner !== undefined && o.owner !== null) {
    const ow = obj(o.owner, `${path}.owner`);
    state.owner = {
      pid: num(ow, 'pid', `${path}.owner`, { required: true, int: true }),
      sessionId: str(ow, 'sessionId', `${path}.owner`, { required: true }),
      at: str(ow, 'at', `${path}.owner`)
    };
  }
  return state;
}
