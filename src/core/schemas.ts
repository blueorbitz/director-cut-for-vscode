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
/** Title of a draft job until the brief text names it. */
export const DRAFT_TITLE = 'New video';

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
  /** Who wrote a feedback request: the user (missing) or the critic's automatic loop. */
  source?: 'critic';
  /** The critic-<n>.json the feedback came from, in the version that was reviewed. */
  criticLog?: number;
  /** Screenshots attached to feedback, relative to the scene folder (`refs/<file>.png`). */
  images?: string[];
}

/** A screenshot path of a feedback request: inside the scene's refs/ folder, never anywhere else. */
export const REF_IMAGE_RE = /^refs\/[A-Za-z0-9_-]{1,80}\.(png|jpg)$/;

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

// ------------------------------------------------------------------ Kiro Crew jobs (R19.2, C-5)
// The Kiro Crew app writes state.json as {job_id, created_at, brief:{brief, source, options}, scenes:{versions,
// feedback_queue}, ...} and scenes with narration_idea, goal, purpose and steps {action, target, value}. These readers
// accept that shape and return the shape of this extension, so a job folder copied from the Kiro app opens as it is.

/** True for a state.json written by the Kiro Crew app (it has job_id, not id). */
export function isKiroState(v: unknown): boolean {
  return isObj(v) && typeof v.job_id === 'string' && v.id === undefined;
}

const KIRO_JOB_STATUS: Record<string, JobStatus> = {
  created: 'draft',
  analyzing: 'understanding',
  storyboarding: 'understanding',
  awaiting_approval: 'storyboard_review',
  approved: 'building',
  capturing: 'building',
  annotating: 'building',
  voiceover: 'building',
  assembling: 'building'
};
const KIRO_SCENE_STATUS: Record<string, SceneStatus> = { captured: 'pending', annotated: 'pending', narrated: 'pending', done: 'ready' };

function kiroBrief(raw: unknown): Obj {
  const b = isObj(raw) ? raw : {};
  if (!isObj(b.options) && !isObj(b.source) && typeof b.brief !== 'string') {
    // The first Kiro format: input {mode, url, project_path, guidance}. Keep what carries over.
    const input = isObj(raw) ? raw : {};
    const guidance = isObj(input.guidance) ? input.guidance : {};
    const features = Array.isArray(guidance.features) ? guidance.features.filter((f): f is string => typeof f === 'string') : [];
    const url = typeof input.url === 'string' ? input.url : '';
    const folder = typeof input.project_path === 'string' ? input.project_path : '';
    return {
      text: features.join('\n') || 'Imported from Kiro Crew.',
      source: url ? { type: 'url', value: url } : folder ? { type: 'folder', value: folder } : { type: 'none', value: '' },
      audience: typeof guidance.audience === 'string' ? guidance.audience : '',
      tone: typeof guidance.tone === 'string' ? guidance.tone : ''
    };
  }
  const opt = isObj(b.options) ? b.options : {};
  const src = isObj(b.source) ? b.source : {};
  const text = (s: unknown, d = ''): string => (typeof s === 'string' ? s : d);
  const length = typeof opt.length_seconds === 'number' ? Math.min(MAX_LENGTH, Math.max(MIN_LENGTH, opt.length_seconds)) : DEFAULT_LENGTH;
  const brief: Obj = {
    text: text(b.brief),
    source: { type: text(src.type, 'none') || 'none', value: text(src.value) },
    look: LOOKS.includes(opt.visual_style as Look) ? opt.visual_style : 'auto',
    lengthSeconds: length,
    audience: text(opt.audience),
    tone: text(opt.tone),
    brand: { name: text(opt.brand_name), color: text(opt.brand_color, '#2563eb') || '#2563eb', logo: text(opt.logo) }
  };
  // Kiro's dev_url (the running app of a folder source) is the run URL here.
  if (typeof src.dev_url === 'string' && src.dev_url) brief.run = { mode: 'url', url: src.dev_url };
  return brief;
}

/** The Kiro state.json as an object parseJobState reads. Fields with no counterpart (feedback_queue, attempts, final) are dropped. */
function kiroState(o: Obj): Obj {
  const status = typeof o.status === 'string' ? (KIRO_JOB_STATUS[o.status] ?? o.status) : 'draft';
  const scenes: Obj = {};
  for (const [id, sv] of Object.entries(isObj(o.scenes) ? o.scenes : {})) {
    const s = isObj(sv) ? sv : {};
    const st = typeof s.status === 'string' ? (KIRO_SCENE_STATUS[s.status] ?? s.status) : 'pending';
    const version = typeof s.version === 'number' ? s.version : 0;
    const out: Obj = { status: st, version };
    if (st === 'accepted' && version > 0) out.acceptedVersion = version;
    if (typeof s.error === 'string' && s.error) out.error = s.error;
    scenes[id] = out;
  }
  const brief = kiroBrief(o.brief ?? o.input);
  const opts = isObj(isObj(o.brief) ? o.brief.options : undefined) ? ((o.brief as Obj).options as Obj) : {};
  const name = typeof opts.name === 'string' ? opts.name : '';
  return {
    schema: SCHEMA_VERSION,
    id: o.job_id,
    title: typeof o.title === 'string' && o.title ? o.title : name || o.job_id,
    status,
    brief,
    storyboardVersion: typeof o.storyboard_version === 'number' ? o.storyboard_version : 0,
    scenes,
    requests: [],
    thirdPartyOk: [],
    createdAt: typeof o.created_at === 'string' ? o.created_at : '',
    updatedAt: typeof o.updated_at === 'string' ? o.updated_at : '',
    ...(typeof o.confirmed_storyboard_version === 'number' && o.confirmed_storyboard_version > 0 && typeof o.updated_at === 'string' ? { confirmedAt: o.updated_at } : {}),
    ...(typeof o.error === 'string' && o.error ? { error: o.error } : {}),
    counters: { request: 0 }
  };
}

/** Kiro request {id: 1, type, scene_id, text, storyboard_version} as this extension's Request. Unknown types are dropped. */
export function kiroRequests(raw: unknown, at: string): Request[] {
  if (!Array.isArray(raw)) return [];
  const out: Request[] = [];
  for (const r of raw) {
    if (!isObj(r) || typeof r.type !== 'string' || !(REQUEST_TYPES as readonly string[]).includes(r.type)) continue;
    const req: Request = {
      id: `r${typeof r.id === 'number' || typeof r.id === 'string' ? r.id : out.length + 1}`,
      type: r.type as RequestType,
      text: typeof r.text === 'string' ? r.text : '',
      storyboardVersion: typeof r.storyboard_version === 'number' ? r.storyboard_version : 0,
      at
    };
    if (typeof r.scene_id === 'string' && r.scene_id) req.sceneId = r.scene_id;
    out.push(req);
  }
  return out;
}

function isKiroScene(o: Obj): boolean {
  return 'narration_idea' in o || 'goal' in o || 'mask_regions' in o || 'duration' in o;
}

function kiroStep(s: unknown): unknown {
  if (!isObj(s) || !('target' in s || 'value' in s)) return s;
  const target = typeof s.target === 'string' ? s.target : '';
  const value = s.value === undefined || s.value === null ? '' : String(s.value);
  const num = Number(value);
  switch (s.action) {
    case 'goto':
      return { action: 'goto', url: target };
    case 'click':
      return { action: 'click', selector: target };
    case 'type':
      return { action: 'type', selector: target, text: value };
    case 'scroll':
      return Number.isFinite(num) && value !== '' ? { action: 'scroll', y: num } : { action: 'scroll' };
    case 'wait':
      return Number.isFinite(num) && value !== '' ? { action: 'wait', ms: Math.min(120000, Math.max(0, num)) } : { action: 'wait' };
    default:
      return s;
  }
}

/** A Kiro scene (narration_idea, goal, purpose, duration, steps with target/value) as this extension's scene shape. */
function kiroScene(o: Obj): Obj {
  const out: Obj = { ...o };
  // Here `narration` is the idea the voice-over is written from; Kiro keeps that in narration_idea.
  if (typeof o.narration_idea === 'string' && o.narration_idea) out.narration = o.narration_idea;
  if (out.seconds === undefined && typeof o.duration === 'number') out.seconds = o.duration;
  if (typeof out.seconds === 'number') out.seconds = Math.max(1, out.seconds);
  if (!out.title && typeof o.goal === 'string') out.title = o.goal;
  if (typeof o.purpose === 'string' && o.purpose && !o.notes) out.notes = o.purpose;
  if (Array.isArray(o.steps)) out.steps = o.steps.map(kiroStep);
  return out;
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
  const raw = obj(v, path);
  const o = isKiroScene(raw) ? kiroScene(raw) : raw;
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
  if (o.source === 'critic') req.source = 'critic';
  const log = optNum(o, 'criticLog', path, 1);
  if (log !== undefined) req.criticLog = Math.floor(log);
  if (Array.isArray(o.images)) {
    const images = o.images.filter((x): x is string => typeof x === 'string' && REF_IMAGE_RE.test(x)).slice(0, 3);
    if (images.length) req.images = images;
  }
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
  const raw = obj(v, path);
  const o = isKiroState(raw) ? kiroState(raw) : raw;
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
