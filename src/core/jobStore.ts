// File-backed job store. One folder per job under <dataRoot>/jobs/<id>/.
//   state.json  storyboard.json  storyboard.versions/<n>.json
//   scenes/<sceneId>/v<n>/...    scenes/<sceneId>/.building/   out/
//   chat.jsonl  agent-runs.jsonl
// Layout matches Kiro Crew's Director's Cut so a job folder can be copied between the two apps.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { systemClock, type Clock } from './clock';
import { appendJsonl, defaultOps, pathExists, readJsonFile, readJsonl, renameWithRetry, writeJsonAtomic } from './fsAtomic';
import { uniqueJobId } from './ids';
import { assertJobId, assertSceneId } from './paths';
import {
  JOB_STATUSES,
  SCHEMA_VERSION,
  isKiroState,
  kiroRequests,
  parseJobState,
  parseScenes,
  parseStoryboard,
  REF_IMAGE_RE,
  type Actor,
  type Brief,
  type JobState,
  type JobStatus,
  type Request,
  type RequestType,
  type Scene,
  type SceneStatus,
  type StepName,
  type Storyboard
} from './schemas';
import { assertTransition, canScene, GateError } from './statusMachine';
import { describeDiff, diffScenes, type StoryboardDiff } from './storyboardOps';
import { hostOf } from './urlSafety';

export type OwnerStatus = 'none' | 'self' | 'live' | 'stale';
export type StoreEventKind = 'created' | 'state' | 'storyboard' | 'scene' | 'removed';
export interface StoreEvent {
  jobId: string;
  kind: StoreEventKind;
}
export type StoreListener = (e: StoreEvent) => void;

export interface StoryboardMeta {
  version: number;
  by: 'user' | 'crew';
  at: string;
  summary: string;
}

export interface SaveStoryboardResult {
  storyboard: Storyboard;
  diff: StoryboardDiff;
  state: JobState;
}

export interface JobStoreOptions {
  dataRoot: string;
  clock?: Clock;
  sessionId?: string;
  pidAlive?: (pid: number) => boolean;
  /** Runs first in create(), before anything is written. The project's data folder is made here, not at start-up. */
  beforeCreate?: () => Promise<void>;
}

export class OwnerBusyError extends Error {
  constructor(jobId: string) {
    super(`Job ${jobId} is being worked on in another VS Code window.`);
    this.name = 'OwnerBusyError';
  }
}

/** Thrown by saveStoryboard when `expectedVersion` is not the current version: someone saved in between. */
export class StoryboardConflictError extends Error {
  constructor(
    readonly expected: number,
    readonly actual: number
  ) {
    super(`The storyboard changed (version ${actual}, expected ${expected}). Read it again and retry.`);
    this.name = 'StoryboardConflictError';
  }
}

/** Thrown by commitSceneBuild when the scene was edited, removed or cancelled while it was building. The build folder is gone. */
export class BuildSupersededError extends Error {
  constructor(sceneId: string) {
    super(`Scene ${sceneId} changed while it was building. The build was dropped.`);
    this.name = 'BuildSupersededError';
  }
}

/** A running owner refreshes `owner.at` every OWNER_HEARTBEAT_MS; one that did not for OWNER_STALE_MS is dead, whatever its pid says. */
export const OWNER_HEARTBEAT_MS = 30_000;
export const OWNER_STALE_MS = 120_000;

const RUNNING: readonly JobStatus[] = ['understanding', 'building', 'rendering'];

function defaultPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function stepFor(status: JobStatus): StepName {
  switch (status) {
    case 'storyboard_review':
      return 'storyboard';
    case 'building':
    case 'paused':
    case 'scenes_review':
      return 'scenes';
    case 'rendering':
    case 'done':
      return 'final';
    default:
      return 'brief';
  }
}

export class JobStore {
  readonly dataRoot: string;
  private readonly beforeCreate: (() => Promise<void>) | undefined;
  private readonly clock: Clock;
  private readonly sessionId: string;
  private readonly pidAlive: (pid: number) => boolean;
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly listeners = new Set<StoreListener>();

  constructor(opts: JobStoreOptions) {
    this.dataRoot = opts.dataRoot;
    this.clock = opts.clock ?? systemClock;
    this.sessionId = opts.sessionId ?? `s-${process.pid}-${Date.now().toString(36)}`;
    this.pidAlive = opts.pidAlive ?? defaultPidAlive;
    this.beforeCreate = opts.beforeCreate;
  }

  // ------------------------------------------------------------ paths

  jobsDir(): string {
    return path.join(this.dataRoot, 'jobs');
  }
  jobDir(id: string): string {
    return path.join(this.jobsDir(), assertJobId(id));
  }
  statePath(id: string): string {
    return path.join(this.jobDir(id), 'state.json');
  }
  storyboardPath(id: string): string {
    return path.join(this.jobDir(id), 'storyboard.json');
  }
  versionsDir(id: string): string {
    return path.join(this.jobDir(id), 'storyboard.versions');
  }
  sceneRoot(id: string, sceneId: string): string {
    return path.join(this.jobDir(id), 'scenes', assertSceneId(sceneId));
  }
  sceneDir(id: string, sceneId: string, version: number): string {
    return path.join(this.sceneRoot(id, sceneId), `v${version}`);
  }
  outDir(id: string): string {
    return path.join(this.jobDir(id), 'out');
  }

  // ------------------------------------------------------------ events

  onDidChange(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(jobId: string, kind: StoreEventKind): void {
    for (const l of [...this.listeners]) {
      try {
        l({ jobId, kind });
      } catch {
        // a listener must never break a write
      }
    }
  }

  // ------------------------------------------------------------ locking

  private async withJob<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    this.locks.set(id, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(id) === tail) this.locks.delete(id);
    }
  }

  // ------------------------------------------------------------ raw state

  private async readState(id: string): Promise<JobState> {
    const raw = await readJsonFile(this.statePath(id));
    const state = parseJobState(raw);
    if (isKiroState(raw)) await this.enrichKiroState(id, state);
    return state;
  }

  /** A job folder made by the Kiro Crew app: take the title from its storyboard and its queued requests from requests.json. */
  private async enrichKiroState(id: string, state: JobState): Promise<void> {
    try {
      const sb = (await readJsonFile(this.storyboardPath(id))) as { title?: unknown };
      if (typeof sb.title === 'string' && sb.title.trim()) state.title = sb.title.trim();
    } catch {
      // no storyboard yet: the job id or the video name stays the title
    }
    try {
      state.requests = kiroRequests(await readJsonFile(path.join(this.jobDir(id), 'requests.json')), state.updatedAt);
      state.counters.request = state.requests.reduce((n, r) => Math.max(n, Number(r.id.slice(1)) || 0), 0);
    } catch {
      // none queued
    }
  }

  private readonly kiroChecked = new Set<string>();

  /** The first time this extension writes a job made by the Kiro app, keeps the Kiro state.json as state.kiro.json. */
  private async keepKiroOriginal(id: string): Promise<void> {
    if (this.kiroChecked.has(id)) return;
    this.kiroChecked.add(id);
    try {
      const raw = await readJsonFile(this.statePath(id));
      if (!isKiroState(raw)) return;
      const backup = path.join(this.jobDir(id), 'state.kiro.json');
      if (!(await pathExists(backup))) await fsp.copyFile(this.statePath(id), backup);
    } catch {
      // nothing to keep
    }
  }

  private async writeState(state: JobState): Promise<void> {
    state.updatedAt = this.clock.iso();
    await this.keepKiroOriginal(state.id);
    await writeJsonAtomic(this.statePath(state.id), state);
  }

  // ------------------------------------------------------------ create, read, list

  async create(input: { title: string; brief: Brief; id?: string }): Promise<JobState> {
    await this.beforeCreate?.();
    await fsp.mkdir(this.jobsDir(), { recursive: true });
    const existing = await this.listIds();
    const now = this.clock.iso();
    // Claim the folder with a non-recursive mkdir: of two creates with the same title, one gets the next suffix.
    let id = '';
    for (;;) {
      id = input.id ? assertJobId(input.id) : uniqueJobId(input.title, existing);
      if (existing.includes(id)) {
        if (input.id) throw new Error(`Job ${id} already exists.`);
        continue;
      }
      try {
        await fsp.mkdir(this.jobDir(id));
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        if (input.id) throw new Error(`Job ${id} already exists.`);
        existing.push(id);
      }
    }
    const state: JobState = {
      schema: SCHEMA_VERSION,
      id,
      title: input.title,
      status: 'draft',
      brief: input.brief,
      storyboardVersion: 0,
      scenes: {},
      requests: [],
      thirdPartyOk: [],
      lastStep: 'brief',
      createdAt: now,
      updatedAt: now,
      counters: { request: 0 }
    };
    await this.writeState(state);
    this.emit(id, 'created');
    return state;
  }

  private async listIds(): Promise<string[]> {
    try {
      const entries = await fsp.readdir(this.jobsDir(), { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async get(id: string): Promise<JobState> {
    return this.readState(id);
  }

  async exists(id: string): Promise<boolean> {
    return pathExists(this.statePath(id));
  }

  /** All readable jobs, newest first, plus the folders that could not be read. */
  async list(): Promise<{ jobs: JobState[]; invalid: Array<{ id: string; error: string }> }> {
    const jobs: JobState[] = [];
    const invalid: Array<{ id: string; error: string }> = [];
    for (const id of await this.listIds()) {
      try {
        jobs.push(await this.readState(id));
      } catch (err) {
        invalid.push({ id, error: (err as Error).message });
      }
    }
    jobs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { jobs, invalid };
  }

  async remove(id: string): Promise<void> {
    await this.withJob(id, async () => {
      await fsp.rm(this.jobDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    });
    this.emit(id, 'removed');
  }

  // ------------------------------------------------------------ generic update

  async update(id: string, fn: (s: JobState) => void): Promise<JobState> {
    const state = await this.withJob(id, async () => {
      const s = await this.readState(id);
      fn(s);
      await this.writeState(s);
      return s;
    });
    this.emit(id, 'state');
    return state;
  }

  async transition(id: string, to: JobStatus, actor: Actor, patch?: { error?: string }): Promise<JobState> {
    if (!JOB_STATUSES.includes(to)) throw new Error(`unknown status ${to}`);
    return this.update(id, (s) => {
      assertTransition(s.status, to, actor);
      const from = s.status;
      s.status = to;
      s.lastStep = stepFor(to);
      if (patch?.error) s.error = patch.error;
      else delete s.error;
      if (from === 'storyboard_review' && to === 'building') s.confirmedAt = this.clock.iso();
    });
  }

  async setLastStep(id: string, step: StepName): Promise<JobState> {
    return this.update(id, (s) => {
      s.lastStep = step;
    });
  }

  async updateBrief(id: string, brief: Brief): Promise<JobState> {
    return this.update(id, (s) => {
      s.brief = brief;
      s.title = s.title || id;
    });
  }

  /** Records that the user allowed a third-party URL. Only the UI may do this. */
  async allowThirdParty(id: string, url: string, actor: Actor): Promise<JobState> {
    if (actor !== 'ui') throw new GateError('allow a third-party URL', actor);
    const host = hostOf(url);
    if (!host) throw new Error(`Cannot allow a URL without a host: ${url}`);
    return this.update(id, (s) => {
      if (!s.thirdPartyOk.includes(host)) s.thirdPartyOk.push(host);
    });
  }

  async isThirdPartyAllowed(id: string, url: string): Promise<boolean> {
    const host = hostOf(url);
    return (await this.get(id)).thirdPartyOk.includes(host);
  }

  // ------------------------------------------------------------ storyboard

  /**
   * The storyboard of a version, or the current one. state.json decides which version is current, so a crash between the
   * version file, state.json and the storyboard.json mirror (C-11, B-16b) never shows a storyboard the state does not know.
   */
  async getStoryboard(id: string, version?: number): Promise<Storyboard | undefined> {
    if (version === undefined) {
      const current = await this.readState(id).then((s) => s.storyboardVersion, () => 0);
      if (current > 0) {
        const file = path.join(this.versionsDir(id), `${current}.json`);
        if (await pathExists(file)) return parseStoryboard(await readJsonFile(file));
      }
    }
    const file = version === undefined ? this.storyboardPath(id) : path.join(this.versionsDir(id), `${version}.json`);
    if (!(await pathExists(file))) return undefined;
    return parseStoryboard(await readJsonFile(file));
  }

  /** Writes the storyboard.json mirror from the version state.json names (after a crash, or a refused outside edit). */
  async writeStoryboardMirror(id: string): Promise<void> {
    await this.withJob(id, async () => {
      const state = await this.readState(id);
      if (state.storyboardVersion === 0) return;
      const current = await this.getStoryboard(id, state.storyboardVersion);
      if (current) await writeJsonAtomic(this.storyboardPath(id), current);
    });
  }

  async listStoryboards(id: string): Promise<StoryboardMeta[]> {
    let names: string[];
    try {
      names = await fsp.readdir(this.versionsDir(id));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const metas: StoryboardMeta[] = [];
    for (const n of names) {
      const m = /^(\d+)\.json$/.exec(n);
      if (!m) continue;
      const sb = await this.getStoryboard(id, Number(m[1]));
      if (sb) metas.push({ version: sb.version, by: sb.by, at: sb.at, summary: sb.summary });
    }
    return metas.sort((a, b) => a.version - b.version);
  }

  /** Validates and saves a new storyboard version. Changed and new scenes go back to pending. */
  async saveStoryboard(
    id: string,
    scenesInput: readonly unknown[],
    by: 'user' | 'crew',
    summary?: string,
    opts: { expectedVersion?: number } = {}
  ): Promise<SaveStoryboardResult> {
    const scenes: Scene[] = parseScenes(scenesInput);
    const result = await this.withJob(id, async () => {
      const state = await this.readState(id);
      if (opts.expectedVersion !== undefined && opts.expectedVersion !== state.storyboardVersion) {
        throw new StoryboardConflictError(opts.expectedVersion, state.storyboardVersion);
      }
      const previous = state.storyboardVersion > 0 ? await this.getStoryboard(id, state.storyboardVersion) : undefined;
      const diff = diffScenes(previous?.scenes ?? [], scenes);
      const version = state.storyboardVersion + 1;
      const storyboard: Storyboard = {
        version,
        scenes,
        by,
        at: this.clock.iso(),
        summary: summary?.trim() || (previous ? describeDiff(diff) : `first storyboard, ${scenes.length} scenes`)
      };
      // Order: version file, then state.json (the truth), then the storyboard.json mirror. A crash in between leaves
      // a mirror that is behind state.json, never a storyboard the state does not know (C-11, B-16b).
      await writeJsonAtomic(path.join(this.versionsDir(id), `${version}.json`), storyboard);

      const nextScenes: JobState['scenes'] = {};
      const rebuild = new Set([...diff.changed, ...diff.added]);
      for (const s of scenes) {
        const old = state.scenes[s.id];
        if (!old || rebuild.has(s.id)) nextScenes[s.id] = { status: 'pending', version: old?.version ?? 0 };
        else nextScenes[s.id] = old;
      }
      state.scenes = nextScenes;
      state.storyboardVersion = version;
      await this.writeState(state);
      await writeJsonAtomic(this.storyboardPath(id), storyboard);
      return { storyboard, diff, state };
    });
    this.emit(id, 'storyboard');
    return result;
  }

  async restoreStoryboard(id: string, version: number, by: 'user' | 'crew'): Promise<SaveStoryboardResult> {
    const old = await this.getStoryboard(id, version);
    if (!old) throw new Error(`Storyboard version ${version} does not exist.`);
    return this.saveStoryboard(id, old.scenes, by, `restored version ${version}`);
  }

  // ------------------------------------------------------------ scenes

  async setSceneStatus(id: string, sceneId: string, to: SceneStatus, actor: Actor, opts: { error?: string } = {}): Promise<JobState> {
    assertSceneId(sceneId);
    const state = await this.update(id, (s) => {
      const sc = s.scenes[sceneId];
      if (!sc) throw new Error(`Scene ${sceneId} is not in job ${id}.`);
      if (!canScene(sc.status, to, actor)) {
        if (canScene(sc.status, to, 'ui')) throw new GateError(`move scene ${sceneId} from ${sc.status} to ${to}`, actor);
        throw new Error(`Scene ${sceneId} cannot go from ${sc.status} to ${to}.`);
      }
      sc.status = to;
      if (to === 'failed' && opts.error) sc.error = opts.error;
      else delete sc.error;
      if (to === 'pending') delete sc.acceptedVersion;
      if (to === 'accepted') sc.acceptedVersion = sc.version;
    });
    this.emit(id, 'scene');
    return state;
  }

  /** The user accepts a scene. Moves ready to accepted and pins the version. */
  async acceptScene(id: string, sceneId: string, actor: Actor): Promise<JobState> {
    return this.setSceneStatus(id, sceneId, 'accepted', actor);
  }

  async latestSceneVersionOnDisk(id: string, sceneId: string): Promise<number> {
    let names: string[] = [];
    try {
      names = await fsp.readdir(this.sceneRoot(id, sceneId));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    let max = 0;
    for (const n of names) {
      const m = /^v(\d+)$/.exec(n);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return max;
  }

  /** Starts a scene build in a temp folder. Nothing becomes visible until commitSceneBuild. */
  async beginSceneBuild(id: string, sceneId: string): Promise<{ tmpDir: string; version: number }> {
    const root = this.sceneRoot(id, sceneId);
    const tmpDir = path.join(root, '.building');
    await this.rmDir(tmpDir);
    await fsp.mkdir(tmpDir, { recursive: true });
    return { tmpDir, version: (await this.latestSceneVersionOnDisk(id, sceneId)) + 1 };
  }

  /** Removes a folder; on Windows a lingering child process or a scanner can hold it for a moment (B-11). */
  private async rmDir(dir: string): Promise<void> {
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }

  /**
   * Moves the build folder to the next version folder and records it in state.json. With `requireStatus` the commit
   * happens only when the scene is still in that status (the scene was not edited, removed or cancelled meanwhile);
   * otherwise the build folder is deleted and BuildSupersededError is thrown (B-9).
   */
  async commitSceneBuild(id: string, sceneId: string, opts: { requireStatus?: SceneStatus } = {}): Promise<number> {
    const version = await this.withJob(id, async () => {
      const tmpDir = path.join(this.sceneRoot(id, sceneId), '.building');
      if (!(await pathExists(tmpDir))) throw new Error(`No build in progress for scene ${sceneId}.`);
      const state = await this.readState(id);
      const sc = state.scenes[sceneId];
      if (!sc || (opts.requireStatus !== undefined && sc.status !== opts.requireStatus)) {
        await this.rmDir(tmpDir);
        throw new BuildSupersededError(sceneId);
      }
      const next = (await this.latestSceneVersionOnDisk(id, sceneId)) + 1;
      await renameWithRetry(defaultOps, tmpDir, this.sceneDir(id, sceneId, next));
      sc.version = next;
      await this.writeState(state);
      return next;
    });
    this.emit(id, 'scene');
    return version;
  }

  async discardSceneBuild(id: string, sceneId: string): Promise<void> {
    await this.rmDir(path.join(this.sceneRoot(id, sceneId), '.building'));
  }

  // ------------------------------------------------------------ request queue

  async enqueue(id: string, req: { type: RequestType; text: string; sceneId?: string; source?: 'critic'; criticLog?: number; images?: string[] }): Promise<Request> {
    let created!: Request;
    await this.update(id, (s) => {
      s.counters.request += 1;
      created = {
        id: `r${s.counters.request}`,
        type: req.type,
        text: req.text,
        storyboardVersion: s.storyboardVersion,
        at: this.clock.iso()
      };
      if (req.sceneId) created.sceneId = assertSceneId(req.sceneId);
      if (req.source === 'critic') created.source = 'critic';
      if (req.criticLog !== undefined) created.criticLog = req.criticLog;
      const images = (req.images ?? []).filter((x) => REF_IMAGE_RE.test(x));
      if (images.length) created.images = images;
      s.requests.push(created);
    });
    return created;
  }

  async peekRequest(id: string): Promise<Request | undefined> {
    return (await this.get(id)).requests[0];
  }

  async completeRequest(id: string, requestId: string): Promise<void> {
    await this.update(id, (s) => {
      s.requests = s.requests.filter((r) => r.id !== requestId);
    });
  }

  // ------------------------------------------------------------ owner lock

  ownerStatus(state: JobState): OwnerStatus {
    const o = state.owner;
    if (!o) return 'none';
    if (o.sessionId === this.sessionId) return 'self';
    // A reused pid, or a new session in the same process, must not look live forever (C-10, B-16a): the owner
    // refreshes `at` while it works, so a record that was not refreshed for OWNER_STALE_MS is dead.
    const age = this.clock.now().getTime() - Date.parse(o.at);
    if (Number.isFinite(age) && age > OWNER_STALE_MS) return 'stale';
    return this.pidAlive(o.pid) ? 'live' : 'stale';
  }

  /** The owner's heartbeat: refreshes `owner.at` while this session works on the job. Does nothing for another owner. */
  async touchOwner(id: string): Promise<void> {
    await this.withJob(id, async () => {
      const s = await this.readState(id);
      if (!s.owner || s.owner.sessionId !== this.sessionId) return;
      s.owner.at = this.clock.iso();
      await this.writeState(s);
    });
  }

  /** True when the job was running but nothing is working on it now. */
  isInterrupted(state: JobState): boolean {
    if (!RUNNING.includes(state.status)) return false;
    const o = this.ownerStatus(state);
    return o === 'none' || o === 'stale';
  }

  async acquireOwner(id: string): Promise<JobState> {
    return this.update(id, (s) => {
      if (this.ownerStatus(s) === 'live') throw new OwnerBusyError(id);
      s.owner = { pid: process.pid, sessionId: this.sessionId, at: this.clock.iso() };
    });
  }

  async releaseOwner(id: string): Promise<JobState> {
    return this.update(id, (s) => {
      if (s.owner && s.owner.sessionId === this.sessionId) delete s.owner;
    });
  }

  // ------------------------------------------------------------ logs

  async appendLog(id: string, name: 'chat.jsonl' | 'agent-runs.jsonl' | 'build-log.jsonl' | 'activity.jsonl', value: unknown): Promise<void> {
    try {
      // A removed job must not come back because a late run row arrives (B-12a).
      await appendJsonl(path.join(this.jobDir(id), name), value, { createDir: false });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  async readLog(id: string, name: 'chat.jsonl' | 'agent-runs.jsonl' | 'build-log.jsonl' | 'activity.jsonl'): Promise<unknown[]> {
    return readJsonl(path.join(this.jobDir(id), name));
  }
}
