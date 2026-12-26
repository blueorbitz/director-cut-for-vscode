// The facade the UI talks to (see jobServiceApi.ts). Every gate here passes actor 'ui'; the objects
// given to models (tool registry, hooks) have no path to these methods.
import { readdirSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import type { ChatModel } from '../agent/modelClient';
import { classifyUrl, hostOf } from '../core/urlSafety';
import { authStatePathOf, dataRootOf, type LoadedConfig } from '../core/config';
import { pathExists, readJsonFile } from '../core/fsAtomic';
import { mergeFormScenes } from '../core/storyboardOps';
import { resolveInside } from '../core/paths';
import type { TypeIssue } from '../core/ports';
import { FAILED_DIR, TYPECHECK_FILE, type LastTypecheck, type TypecheckRecord } from './sceneBuild';
import { DRAFT_TITLE, parseBrief, parseScenes, type Brief, type Scene } from '../core/schemas';
import type { SignInHandle } from '../core/ports';
import { MAX_FEEDBACK_IMAGES, type ChatEntryView, type CriticView, type FeedbackImage, type JobView, type ReviewView } from '../shared/protocol';
import { criticPickKey, ReviewError, type ReviewService } from './sceneReview';
import { MAX_ROUNDS_PER_SCENE, STOP_WORDS, type LoopStop } from './autoLoop';
import { createAppContext, describeModelError, runRole, trustedRunUrls, type AppContext, type ServiceOptions } from './appContext';
import { AI_CHANGE_FILE } from '../agent/tools/storyboardTools';
import type { SaveStoryboardResult } from '../core/jobStore';
import { jobActivity, took } from './activity';
import { addRefImages, addRefsFromFolder, pruneSceneRefs, RefError, removeRefImage } from './references';
import { clearPendingUrl, readPendingUrl, runAiRequest, runUnderstanding, setPendingUrl } from './director';
import { copyOutputs, findClip } from './finalCut';
import { PREVIEW_MARKER } from './sceneBuild';
import { buildJobView, readAiChange } from './jobView';

/** Build files of a scene made in the old (Remotion) video format. Voice, narration, clips and events are kept. */
export const OLD_SCENE_FILES = ['Scene.tsx', 'props.json', 'scene.bundle.mjs', 'still.png', 'preview.mp4', 'render.mp4', 'typecheck.json', 'check', 'preview.full'] as const;
import type { ChatTurnOptions, CreateJobInput, JobEvent, JobServiceApi, JobServiceDeps, JobSummary, SceneTypeIssue, StoryboardSyncResult, UriMapper, Unsubscribe } from './jobServiceApi';
import { Orchestrator } from './orchestrator';

/** What the extension gets back. The extra `whenIdle` is for tests and for a clean shutdown. */
export interface JobService extends JobServiceApi {
  /** True while a run, a first storyboard, an AI edit or a chat turn is working on any job. */
  isBusy(): boolean;
  /** New configuration for work that starts from now on. A running job keeps the copy it started with (D-7). */
  applyConfig(next: LoadedConfig): void;
  syncStoryboardFile(id: string): Promise<StoryboardSyncResult>;
  /** Resolves when no run, first storyboard, AI edit or chat turn is working (for one job, or all). */
  whenIdle(id?: string): Promise<void>;
  /** Resolves when no Review with AI is running for the scene (for tests and a clean shutdown). */
  whenReviewDone(id: string, sceneId: string): Promise<void>;
}

interface Work {
  abort: AbortController;
  promise: Promise<void>;
}

export class JobUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobUserError';
  }
}

function shorten(text: string, n = 800): string {
  const t = text.trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}\u2026`;
}

/** What changed between two briefs, as a request text for the director. Undefined when nothing the crew reads changed. */
export function describeBriefChange(before: Brief, after: Brief): string | undefined {
  const lines: string[] = [];
  const diff = (label: string, a: unknown, b: unknown): void => {
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) lines.push(`- ${label}: ${typeof b === 'string' ? shorten(b) : shorten(JSON.stringify(b ?? null))}`);
  };
  diff('what the video should show', before.text, after.text);
  diff('source', before.source, after.source);
  diff('look', before.look, after.look);
  diff('length in seconds', before.lengthSeconds, after.lengthSeconds);
  diff('audience', before.audience, after.audience);
  diff('tone', before.tone, after.tone);
  diff('brand', before.brand, after.brand);
  diff('how to run the app', before.run, after.run);
  diff('voice', before.voice, after.voice);
  if (lines.length === 0) return undefined;
  return ['The brief changed. Update the storyboard to match, keep the scenes that still fit, and change only what needs it. New values:', ...lines].join('\n');
}

export function createJobService(deps: JobServiceDeps, options: ServiceOptions = {}): JobService {
  return new JobServiceImpl(deps, options);
}

class JobServiceImpl implements JobService {
  private readonly ctx: AppContext;
  private readonly orch: Orchestrator;
  /** First storyboard and AI edits in review, per job. */
  private readonly understanding = new Map<string, Work>();
  private readonly chats = new Map<string, Work>();
  private readonly signIns = new Map<string, SignInHandle>();
  /** Scene versions the user picked to look at: job id -> scene id -> version. */
  private readonly selected = new Map<string, Map<string, number>>();
  private readonly reviewer: ReviewService;
  private readonly reviewViews = new Map<string, Map<string, ReviewView>>();
  private readonly reviewRuns = new Map<string, Promise<void>>();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly deps: JobServiceDeps,
    options: ServiceOptions
  ) {
    this.ctx = createAppContext(deps, options);
    this.orch = new Orchestrator(this.ctx);
    this.reviewer = this.orch.review;
    // A scene that left the storyboard takes its reference images with it.
    deps.store.onDidChange((e) => {
      if (e.kind !== 'storyboard') return;
      void this.store
        .getStoryboard(e.jobId)
        .then((sb) => (sb ? pruneSceneRefs(this.store, e.jobId, sb.scenes.map((x) => x.id)) : 0))
        .catch(() => undefined);
    });
    this.unsubscribe = deps.store.onDidChange((e) => this.ctx.emit(e.jobId, e.kind === 'created' ? 'created' : e.kind === 'removed' ? 'removed' : e.kind === 'storyboard' ? 'storyboard' : e.kind === 'scene' ? 'scene' : 'state'));
  }

  private get store() {
    return this.deps.store;
  }

  onDidChange(listener: (e: JobEvent) => void): Unsubscribe {
    return this.ctx.bus.on(listener);
  }

  // ------------------------------------------------------------------ read

  private live(id: string): boolean {
    return this.orch.isLive(id) || this.understanding.has(id);
  }

  async listJobs(): Promise<{ jobs: JobSummary[]; invalid: Array<{ id: string; error: string }> }> {
    const { jobs, invalid } = await this.store.list();
    // One job's reads do not wait for another's (R21.2: 50 jobs in under a second).
    const out: JobSummary[] = await Promise.all(
      jobs.map(async (s): Promise<JobSummary> => {
        const sb = s.storyboardVersion > 0 ? await this.store.getStoryboard(s.id).catch(() => undefined) : undefined;
        return {
        id: s.id,
        title: s.title,
        status: s.status,
        interrupted: this.store.isInterrupted(s) && !this.live(s.id),
        updatedAt: s.updatedAt,
        scenes: (sb?.scenes ?? []).map((sc) => ({ id: sc.id, title: sc.title, status: s.scenes[sc.id]?.status ?? 'pending', version: s.scenes[sc.id]?.version ?? 0 })),
        storyboardVersion: s.storyboardVersion,
        hasOutput: await pathExists(path.join(this.store.outDir(s.id), 'final.mp4'))
        };
      })
    );
    return { jobs: out, invalid };
  }

  async getJobView(id: string, uris: UriMapper): Promise<JobView> {
    const selected = this.selected.get(id);
    const reviews = this.reviewViews.get(id);
    return buildJobView(this.ctx, id, uris, { serviceBusy: this.understanding.has(id), orch: this.orch.runView(id), ...(selected ? { selected } : {}), ...(reviews ? { reviews } : {}), critic: await this.criticView(id) });
  }

  async selectSceneVersion(id: string, sceneId: string, version: number): Promise<void> {
    const state = await this.store.get(id);
    const sc = state.scenes[sceneId];
    if (!sc) throw new JobUserError(`There is no scene ${sceneId}.`);
    const picks = this.selected.get(id) ?? new Map<string, number>();
    if (version === sc.version) picks.delete(sceneId);
    else {
      if (!(await pathExists(this.store.sceneDir(id, sceneId, version)))) throw new JobUserError(`Scene ${sceneId} has no version ${version}.`);
      picks.set(sceneId, version);
    }
    if (picks.size) this.selected.set(id, picks);
    else this.selected.delete(id);
    this.ctx.emit(id, 'scene');
  }

  /** Forgets the picked version of a scene, so the panel shows the latest again. */
  private dropSelection(id: string, sceneId: string): void {
    const picks = this.selected.get(id);
    if (!picks) return;
    picks.delete(sceneId);
    if (picks.size === 0) this.selected.delete(id);
  }

  private readonly fullPreviews = new Map<string, Promise<string>>();

  async previewVideo(id: string, sceneId: string, onProgress?: (percent: number | undefined, label: string) => void): Promise<string> {
    const state = await this.store.get(id);
    const sc = state.scenes[sceneId];
    if (!sc || sc.version < 1) throw new JobUserError('This scene has nothing built yet.');
    const version = this.selected.get(id)?.get(sceneId) ?? sc.version;
    const dir = this.store.sceneDir(id, sceneId, version);
    const kind = (await this.store.getStoryboard(id))?.scenes.find((s) => s.id === sceneId)?.kind;
    if (kind === 'record') {
      const clip = await findClip(dir);
      if (clip) return clip;
    }
    const out = path.join(dir, 'preview.mp4');
    // New builds write the marker next to the preview. Without it the file is from an older version: render it once more.
    if ((await pathExists(out)) && (await pathExists(path.join(dir, PREVIEW_MARKER)))) return out;
    const key = `${id}/${sceneId}/${version}`;
    const running = this.fullPreviews.get(key);
    if (running) return running;
    const work = (async () => {
      const ac = new AbortController();
      const stop = (): void => ac.abort();
      this.fullAborts.add(stop);
      const tmp = path.join(dir, 'preview.partial.mp4');
      try {
        await this.orch.renderSem.run(async () => {
          await this.deps.ports.scene.renderPreview(dir, tmp, ac.signal, (p) => onProgress?.(p.percent, p.label ?? 'Rendering the preview'));
        }, ac.signal);
        await fsp.rename(tmp, out);
        await fsp.writeFile(path.join(dir, PREVIEW_MARKER), 'full size\n');
        return out;
      } catch (err) {
        await fsp.rm(tmp, { force: true }).catch(() => undefined);
        throw new JobUserError(`Could not render the preview: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.fullAborts.delete(stop);
        this.fullPreviews.delete(key);
      }
    })();
    this.fullPreviews.set(key, work);
    return work;
  }

  private readonly fullAborts = new Set<() => void>();

  getChat(id: string): Promise<ChatEntryView[]> {
    return this.ctx.chat.list(id);
  }

  jobDir(id: string): string {
    return this.store.jobDir(id);
  }

  sceneFile(id: string, sceneId: string, version?: number): string {
    let v = version;
    if (v === undefined) {
      try {
        v = Math.max(1, ...readdirSync(this.store.sceneRoot(id, sceneId)).map((n) => Number(/^v(\d+)$/.exec(n)?.[1] ?? 0)));
      } catch {
        v = 1;
      }
    }
    return path.join(this.store.sceneDir(id, sceneId, v), 'scene.html');
  }

  async getTypeIssues(id: string, sceneId: string): Promise<SceneTypeIssue[]> {
    const last = this.orch.lastTypecheck(id, sceneId) ?? (await this.typecheckOnDisk(id, sceneId));
    if (!last) return [];
    return last.issues.map((i) => {
      let file: string;
      try {
        file = resolveInside(last.dir, i.file || 'scene.html');
      } catch {
        file = path.join(last.dir, 'scene.html');
      }
      return { file, line: i.line, column: i.column, message: i.message };
    });
  }

  /** After a restart: the failed build's record for a failed scene, else the record of the latest version. */
  private async typecheckOnDisk(id: string, sceneId: string): Promise<LastTypecheck | undefined> {
    const state = await this.store.get(id);
    const sc = state.scenes[sceneId];
    if (!sc) return undefined;
    const dirs = [
      ...(sc.status === 'failed' ? [path.join(this.store.sceneRoot(id, sceneId), FAILED_DIR)] : []),
      ...(sc.version > 0 ? [this.store.sceneDir(id, sceneId, sc.version)] : [])
    ];
    for (const dir of dirs) {
      try {
        const rec = (await readJsonFile(path.join(dir, TYPECHECK_FILE))) as Partial<TypecheckRecord>;
        if (!Array.isArray(rec.issues)) continue;
        const issues = rec.issues.filter(
          (i): i is TypeIssue => typeof i === 'object' && i !== null && typeof i.file === 'string' && typeof i.line === 'number' && typeof i.column === 'number' && typeof i.message === 'string'
        );
        return { dir, issues };
      } catch {
        continue;
      }
    }
    return undefined;
  }

  // ------------------------------------------------------------------ create and edit

  async createJob(input: CreateJobInput, opts: { model?: ChatModel } = {}): Promise<string> {
    const title = input.title.trim();
    if (!title) throw new JobUserError('Give the video a title.');
    const brief = parseBrief(this.ctx.redactor.redactDeep(input.brief));
    const state = await this.store.create({ title, brief });
    await this.leaveDraft(state.id, brief, opts.model);
    return state.id;
  }

  async createDraft(input: CreateJobInput): Promise<string> {
    const title = input.title.trim();
    if (!title) throw new JobUserError('Give the video a title.');
    const brief = parseBrief(this.ctx.redactor.redactDeep(input.brief));
    return (await this.store.create({ title, brief })).id;
  }

  async startUnderstanding(id: string, opts: { model?: ChatModel } = {}): Promise<void> {
    const s = await this.store.get(id);
    if (s.status !== 'draft') throw new JobUserError('The crew has already started on this job.');
    const brief = parseBrief(s.brief);
    if (brief.text.trim().length < 3) throw new JobUserError('Describe what the video should show, save the brief, then press Start.');
    await this.leaveDraft(id, brief, opts.model);
  }

  /** From draft: wait for a third-party source URL to be allowed, or start the first storyboard. */
  private async leaveDraft(id: string, brief: Brief, model?: ChatModel): Promise<void> {
    const src = brief.source;
    if (src.type === 'url' && this.needsConfirmation(src.value, brief, [], id)) {
      await this.store.transition(id, 'awaiting_confirmation', 'orchestrator');
      await setPendingUrl(this.ctx, id, src.value);
      this.say(id, `Waiting for you to allow ${hostOf(src.value)} before the storyboard is written.`, 'warn');
      this.ctx.emit(id, 'needUrlConfirm', src.value);
      return;
    }
    await this.store.transition(id, 'understanding', 'orchestrator');
    this.understand(id, model);
  }

  private needsConfirmation(url: string, brief: Brief, allowed: readonly string[], id = ''): boolean {
    const own = trustedRunUrls([brief.run?.url, this.ctx.configOf(id).config.run.url]);
    const c = classifyUrl(url, own);
    return c.needsConfirmation && !allowed.includes(c.host);
  }

  /** First storyboard, in the background. */
  private understand(id: string, model?: ChatModel): void {
    if (this.understanding.has(id)) return;
    const abort = new AbortController();
    const work: Work = { abort, promise: Promise.resolve() };
    this.understanding.set(id, work);
    work.promise = (async () => {
      const outcome = await runUnderstanding(this.ctx, id, abort.signal, model ? { model } : {});
      if (outcome === 'storyboard') {
        this.ctx.emit(id, 'storyboard', 'The storyboard is ready for review.');
        await this.drainReview(id, abort.signal, model);
      } else if (outcome === 'needsUrl') {
        const url = await readPendingUrl(this.ctx, id);
        this.ctx.emit(id, 'needUrlConfirm', url);
      }
    })()
      .catch((err: Error) => this.say(id, `The storyboard stopped: ${err.message}`, 'error'))
      .finally(() => {
        this.understanding.delete(id);
        this.ctx.emit(id, 'state');
      });
  }

  /** Runs queued `ai` requests while the job waits for review. The orchestrator is not running then. */
  private async drainReview(id: string, signal: AbortSignal, model?: ChatModel): Promise<void> {
    for (;;) {
      if (signal.aborted) return;
      const s = await this.store.get(id);
      // Only Ask AI runs in review. Rebuild, feedback and narration wait in the queue for the build.
      const req = s.requests.find((r) => r.type === 'ai');
      if (s.status !== 'storyboard_review' || !req) return;
      try {
        const reply = await runAiRequest(this.ctx, id, req, signal, model);
        if (reply.trim()) await this.ctx.chat.say(id, 'assistant', reply);
        await this.store.completeRequest(id, req.id);
      } catch (err) {
        if (signal.aborted) return;
        const text = describeModelError(err);
        this.say(id, `The storyboard change did not run: ${text}`, 'warn');
        await this.ctx.chat.say(id, 'note', `The storyboard change did not run. ${text}`);
        await this.store.completeRequest(id, req.id);
        this.ctx.emit(id, 'error', text);
        return;
      }
    }
  }

  async saveBrief(id: string, briefIn: Brief): Promise<void> {
    const brief = parseBrief(this.ctx.redactor.redactDeep(briefIn));
    const before = await this.store.get(id);
    if (this.understanding.has(id)) throw new JobUserError('The storyboard is being written. Wait for it to finish.');
    await this.store.updateBrief(id, brief);
    this.say(id, 'Brief saved.');
    // A draft opened from New Video is named from the first line of the brief.
    const named = brief.text.split('\n')[0]?.trim().slice(0, 80) ?? '';
    if (before.title === DRAFT_TITLE && named) await this.store.update(id, (s) => { s.title = named; });
    if (before.status === 'storyboard_review') {
      await this.store.transition(id, 'understanding', 'ui');
      this.understand(id);
    } else if (before.storyboardVersion > 0 && (before.status === 'building' || before.status === 'paused' || before.status === 'scenes_review')) {
      // The storyboard exists: the director edits it as a new version, and changed scenes are built again (R13.2, B-10).
      const change = describeBriefChange(before.brief, brief);
      if (change) {
        await this.store.enqueue(id, { type: 'ai', text: change });
        await this.kick(id);
      }
    }
  }

  private assertEditable(status: string): void {
    if (status === 'rendering') throw new JobUserError('The storyboard is locked while the final cut renders.');
    if (status === 'understanding' || status === 'draft' || status === 'awaiting_confirmation') throw new JobUserError('There is no storyboard to edit yet.');
    if (status === 'done') throw new JobUserError('Reopen the finished job before editing it.');
  }

  /** After a storyboard change: scenes that need building put a reviewed job back to building. */
  private async afterStoryboardChange(id: string): Promise<void> {
    const s = await this.store.get(id);
    const pending = Object.values(s.scenes).some((x) => x.status === 'pending');
    if (s.status === 'scenes_review' && pending) {
      await this.store.transition(id, 'building', 'ui');
      this.orch.start(id);
    } else if (s.status === 'building' && pending) {
      this.orch.start(id);
    }
  }

  async saveStoryboard(id: string, scenes: Scene[]): Promise<void> {
    const s = await this.store.get(id);
    this.assertEditable(s.status);
    // The form posts only id, title, kind, seconds, narration and roadmap: keep url, steps and notes of known scenes.
    const stored = s.storyboardVersion > 0 ? ((await this.store.getStoryboard(id))?.scenes ?? []) : [];
    await this.saveUserStoryboard(id, parseScenes(mergeFormScenes(parseScenes(scenes), stored)));
  }

  /** A save by the user: redact, number the version, drop what a build of a changed scene was doing, rebuild. */
  private async saveUserStoryboard(id: string, scenes: Scene[]): Promise<SaveStoryboardResult> {
    const result = await this.store.saveStoryboard(id, this.ctx.redactor.redactDeep(scenes), 'user');
    this.say(id, 'Storyboard saved.');
    await this.afterUserStoryboardSave(id, result);
    return result;
  }

  private async afterUserStoryboardSave(id: string, result: SaveStoryboardResult): Promise<void> {
    // The AI marker described a change the user has now moved past: Undo must not restore over their edit (B-8).
    await fsp.rm(path.join(this.store.jobDir(id), AI_CHANGE_FILE), { force: true });
    this.ctx.emit(id, 'aiChange');
    this.orch.supersede(id, [...result.diff.changed, ...result.diff.removed]);
    await this.afterStoryboardChange(id);
  }

  async restoreStoryboard(id: string, version: number): Promise<void> {
    this.assertEditable((await this.store.get(id)).status);
    await this.afterUserStoryboardSave(id, await this.store.restoreStoryboard(id, version, 'user'));
    this.say(id, `Restored storyboard version ${version}.`);
  }

  /**
   * storyboard.json was written by something other than the store (the JSON editor, the custom editor's save, git, a
   * script). Makes the store agree: a valid edit becomes a new version (assertEditable, redaction and rebuild apply),
   * a mirror that only lags behind state.json is rewritten from the store (C-11, C-12, B-1, D-2).
   */
  async syncStoryboardFile(id: string): Promise<StoryboardSyncResult> {
    const state = await this.store.get(id);
    const current = state.storyboardVersion > 0 ? await this.store.getStoryboard(id) : undefined;
    if (!current) return { result: 'ignored', message: 'The job has no storyboard yet.' };
    let raw: unknown;
    try {
      raw = await readJsonFile(this.store.storyboardPath(id));
    } catch (err) {
      // Missing or torn: the store has the truth. A missing file is written again; invalid JSON is left for the user to fix.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        await this.store.writeStoryboardMirror(id);
        return { result: 'restored' };
      }
      return { result: 'invalid', message: (err as Error).message };
    }
    let scenes: Scene[];
    try {
      scenes = parseScenes((raw as { scenes?: unknown } | null)?.scenes);
    } catch (err) {
      return { result: 'invalid', message: (err as Error).message };
    }
    const same = (a: readonly Scene[], b: readonly Scene[]): boolean => JSON.stringify(a) === JSON.stringify(b);
    const fileVersion = (raw as { version?: unknown }).version;
    if (same(scenes, current.scenes)) {
      if (fileVersion === current.version) return { result: 'unchanged' };
      await this.store.writeStoryboardMirror(id);
      return { result: 'restored' };
    }
    if (typeof fileVersion === 'number' && fileVersion < current.version) {
      // A mirror that was not rewritten after a crash holds exactly an older version: put the current one back.
      const old = await this.store.getStoryboard(id, fileVersion).catch(() => undefined);
      if (old && same(old.scenes, scenes)) {
        await this.store.writeStoryboardMirror(id);
        return { result: 'restored' };
      }
    }
    try {
      this.assertEditable(state.status);
    } catch (err) {
      await this.store.writeStoryboardMirror(id);
      return { result: 'refused', message: (err as Error).message };
    }
    await this.saveUserStoryboard(id, scenes);
    return { result: 'saved' };
  }

  async askAi(id: string, text: string, sceneId?: string): Promise<void> {
    const clean = text.trim();
    if (!clean) throw new JobUserError('Say what to change.');
    const s = await this.store.get(id);
    this.assertEditable(s.status);
    await this.store.enqueue(id, { type: 'ai', text: this.ctx.redactor.redact(clean), ...(sceneId ? { sceneId } : {}) });
    this.say(id, 'Your storyboard request for the AI is queued.');
    await this.kick(id);
  }

  async runQueue(id: string): Promise<void> {
    await this.kick(id);
  }

  async stopAi(id: string): Promise<void> {
    const s = await this.store.get(id);
    const ai = s.requests.filter((r) => r.type === 'ai');
    for (const r of ai) await this.store.completeRequest(id, r.id);
    // In review the Ask AI work is the only thing running for the job: stop it.
    if (s.status === 'storyboard_review') this.understanding.get(id)?.abort.abort();
    this.say(id, `You stopped the AI storyboard edit. ${ai.length} request${ai.length === 1 ? '' : 's'} dropped.`);
    this.ctx.emit(id, 'state', 'Ask AI stopped.');
  }

  async keepAiChange(id: string): Promise<void> {
    await fsp.rm(path.join(this.store.jobDir(id), AI_CHANGE_FILE), { force: true });
    this.say(id, 'You kept the AI change.');
    this.ctx.emit(id, 'aiChange');
  }

  async undoAiChange(id: string): Promise<void> {
    const marker = await readAiChange(this.ctx, id);
    if (!marker) throw new JobUserError('There is no AI change to undo.');
    const state = await this.store.get(id);
    this.assertEditable(state.status);
    // Restoring fromVersion after the user saved newer edits would drop them (B-8).
    if (marker.toVersion !== state.storyboardVersion) {
      await fsp.rm(path.join(this.store.jobDir(id), AI_CHANGE_FILE), { force: true });
      this.ctx.emit(id, 'aiChange');
      throw new JobUserError('The storyboard changed after the AI edit, so Undo would drop your newer edits. Restore an older version from History instead.');
    }
    await this.afterUserStoryboardSave(id, await this.store.restoreStoryboard(id, marker.fromVersion, 'user'));
    this.say(id, 'You undid the AI change.');
  }

  async feedback(id: string, sceneId: string, text: string, images?: FeedbackImage[]): Promise<void> {
    await this.queueScene(id, 'feedback', sceneId, text, images);
  }

  /** Saves attached screenshots in scenes/<id>/refs/ and returns their paths relative to the scene folder. */
  private async saveRefImages(id: string, sceneId: string, images: FeedbackImage[]): Promise<string[]> {
    const dir = path.join(this.store.sceneRoot(id, sceneId), 'refs');
    await fsp.mkdir(dir, { recursive: true });
    const stamp = this.ctx.clock.iso().replace(/[^0-9]/g, '').slice(0, 14);
    const out: string[] = [];
    for (const [i, img] of images.slice(0, MAX_FEEDBACK_IMAGES).entries()) {
      const bytes = Buffer.from(img.base64, 'base64');
      const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
      if (!png && !jpg) throw new JobUserError(`Image ${i + 1} is not a PNG or JPEG picture.`);
      const name = `ref-${stamp}-${i + 1}.${png ? 'png' : 'jpg'}`;
      await fsp.writeFile(path.join(dir, name), bytes);
      out.push(`refs/${name}`);
    }
    return out;
  }

  // ------------------------------------------------------------------ reference images (storyboard step)

  /** The words for where a reference goes, for messages and the activity line. */
  private async refWhere(id: string, sceneId: string | undefined): Promise<string> {
    if (!sceneId) return 'the whole video';
    const sb = await this.store.getStoryboard(id);
    const sc = sb?.scenes.find((x) => x.id === sceneId);
    if (!sc) throw new JobUserError(`There is no scene ${sceneId}.`);
    return `scene ${sc.title}`;
  }

  async addRefs(id: string, sceneId: string | undefined, images: FeedbackImage[]): Promise<void> {
    this.assertEditable((await this.store.get(id)).status);
    const where = await this.refWhere(id, sceneId);
    try {
      const stamp = this.ctx.clock.iso().replace(/[^0-9]/g, '').slice(0, 14);
      const r = await addRefImages(this.store, id, sceneId, images, stamp);
      this.say(id, `Added ${r.added.length} reference image(s) to ${where}.${r.skipped.length ? ` Left out: ${r.skipped.join('; ')}.` : ''}`, r.skipped.length ? 'warn' : 'info');
    } catch (err) {
      if (err instanceof RefError) throw new JobUserError(err.message);
      throw err;
    }
    this.ctx.emit(id, 'state');
  }

  async removeRef(id: string, sceneId: string | undefined, name: string): Promise<void> {
    this.assertEditable((await this.store.get(id)).status);
    const where = await this.refWhere(id, sceneId);
    if (await removeRefImage(this.store, id, sceneId, name)) this.say(id, `Removed a reference image from ${where}.`);
    this.ctx.emit(id, 'state');
  }

  async refsFromFolder(id: string): Promise<number> {
    this.assertEditable((await this.store.get(id)).status);
    const root = this.ctx.deps.workspaceRoot;
    const folder = path.join(dataRootOf(this.ctx.configOf(id).config, root), 'reference');
    let r;
    try {
      r = await addRefsFromFolder(this.store, id, folder);
    } catch (err) {
      if (err instanceof RefError) throw new JobUserError(err.message);
      throw err;
    }
    if (r.found === 0) {
      this.ctx.emit(id, 'notice', 'There are no PNG or JPEG images in .director-cut/reference.');
    } else {
      this.say(id, `Copied ${r.added.length} reference image(s) from the project reference folder to the whole video.${r.skipped.length ? ` Left out: ${r.skipped.join('; ')}.` : ''}`, r.skipped.length ? 'warn' : 'info');
      if (r.added.length === 0 && r.skipped.length === 0) this.ctx.emit(id, 'notice', 'The images of the reference folder are already added.');
    }
    this.ctx.emit(id, 'state');
    return r.added.length;
  }

  async rebuild(id: string, sceneId: string): Promise<void> {
    await this.queueScene(id, 'rebuild', sceneId, '');
  }

  // ------------------------------------------------------------------ Review with AI (scene-polish R1)

  private reviewKey(id: string, sceneId: string): string {
    return `${id}/${sceneId}`;
  }

  private setReview(id: string, sceneId: string, view: ReviewView | undefined): void {
    const map = this.reviewViews.get(id) ?? new Map<string, ReviewView>();
    if (view) map.set(sceneId, view);
    else map.delete(sceneId);
    if (map.size) this.reviewViews.set(id, map);
    else this.reviewViews.delete(id);
    this.ctx.bus.emit({ jobId: id, kind: 'review', sceneId });
  }

  /** Starts one critic round and returns at once. The result arrives as the scene's `review` in getJobView. */
  async reviewScene(id: string, sceneId: string): Promise<void> {
    const key = this.reviewKey(id, sceneId);
    if (this.reviewRuns.has(key)) return;
    await this.store.get(id); // a job that does not exist is an error here, not a silent no-op
    this.setReview(id, sceneId, { state: 'running' });
    const run = (async (): Promise<void> => {
      try {
        const r = await this.reviewer.run(id, sceneId);
        this.setReview(id, sceneId, { state: 'ready', n: r.n, score: r.score, summary: r.summary, draft: r.draft, mode: r.mode, ...(r.notes.length ? { notes: r.notes } : {}) });
      } catch (err) {
        if (err instanceof ReviewError && err.kind === 'aborted') {
          this.setReview(id, sceneId, undefined);
          return;
        }
        const message = err instanceof ReviewError ? err.message : err instanceof Error ? err.message : String(err);
        this.setReview(id, sceneId, { state: 'failed', error: this.ctx.redactor.redact(message).slice(0, 300) });
      } finally {
        this.reviewRuns.delete(key);
      }
    })();
    this.reviewRuns.set(key, run);
  }

  /** For tests and shutdown: resolves when no review of the scene is running. */
  async whenReviewDone(id: string, sceneId: string): Promise<void> {
    await this.reviewRuns.get(this.reviewKey(id, sceneId));
  }

  async cancelReview(id: string, sceneId: string): Promise<void> {
    this.reviewer.cancel(id, sceneId);
    if (this.reviewViews.get(id)?.get(sceneId)?.state === 'running') this.setReview(id, sceneId, undefined);
  }

  async reviewApplied(id: string, sceneId: string, n: number): Promise<void> {
    const v = this.reviewViews.get(id)?.get(sceneId);
    if (v && v.state !== 'running' && (v.n === undefined || v.n === n)) this.setReview(id, sceneId, undefined);
  }

  async criticLog(id: string, sceneId: string, n: number): Promise<{ file: string; prompt: string }> {
    const sc = (await this.store.get(id)).scenes[sceneId];
    const version = this.selected.get(id)?.get(sceneId) ?? sc?.version ?? 0;
    if (version < 1) throw new Error('This scene has no version yet.');
    const file = path.join(this.store.sceneDir(id, sceneId, version), `critic-${Math.floor(n)}.json`);
    const log = (await readJsonFile(file).catch(() => undefined)) as { system?: unknown } | undefined;
    if (!log) throw new Error(`critic-${Math.floor(n)}.json does not exist for this version.`);
    return { file, prompt: typeof log.system === 'string' ? log.system : '' };
  }

  async setCriticModel(id: string, model: { id: string; vendor: string } | undefined): Promise<void> {
    await this.deps.storage.set(criticPickKey(id), model ? { id: model.id, vendor: model.vendor } : undefined);
    this.say(id, model ? `AI review model set to ${model.vendor}/${model.id}.` : 'AI review model cleared.');
    this.ctx.bus.emit({ jobId: id, kind: 'review' });
  }

  private async criticView(id: string): Promise<CriticView> {
    const s = this.ctx.settings();
    const chips = await this.reviewer.chips(id).catch(() => ({}));
    const st = await this.reviewer.state(id);
    const scenes: NonNullable<CriticView['scenes']> = {};
    for (const [sid, v] of Object.entries(st.scenes)) {
      scenes[sid] = { rounds: v.rounds, maxRounds: MAX_ROUNDS_PER_SCENE, ...(v.stop && v.stop in STOP_WORDS ? { stop: STOP_WORDS[v.stop as LoopStop] } : {}) };
    }
    return {
      enabled: s.critic.enabled,
      autoLoop: s.critic.autoLoop,
      calls: st.calls,
      maxCalls: s.critic.maxCallsPerJob,
      ...(st.loopStopped ? { loopStopped: true } : {}),
      ...(Object.keys(scenes).length ? { scenes } : {}),
      ...chips
    };
  }

  /** Stops the automatic critic loop for this job: no more rounds start; feedback already queued still runs. */
  async stopCriticLoop(id: string): Promise<void> {
    await this.reviewer.setLoopStopped(id, true);
    this.say(id, 'You stopped the automatic AI review.');
    this.ctx.bus.emit({ jobId: id, kind: 'review' });
  }

  async editNarration(id: string, sceneId: string, text: string): Promise<void> {
    await this.queueScene(id, 'narration', sceneId, text);
  }

  /**
   * Deletes the scene build files of the old video format (a Scene.tsx and no scene.html) in every version of every
   * scene, and marks those scenes failed so they are rebuilt. Keeps the storyboard, the narration, the voice, recorded
   * clips, their events and the chat. Returns the ids of the scenes it changed. Cannot be undone.
   */
  async deleteOldScenes(id: string): Promise<string[]> {
    const state = await this.store.get(id);
    if (this.orch.runView(id).live) throw new JobUserError('Wait for the running work to finish, or pause it, then delete the old scenes.');
    const sb = state.storyboardVersion > 0 ? await this.store.getStoryboard(id) : undefined;
    const changed: string[] = [];
    for (const sc of sb?.scenes ?? []) {
      const root = this.store.sceneRoot(id, sc.id);
      const folders = (await fsp.readdir(root, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && (/^v\d+$/.test(e.name) || e.name === FAILED_DIR));
      let hit = false;
      for (const f of folders) {
        const dir = path.join(root, f.name);
        if (!(await pathExists(path.join(dir, 'Scene.tsx'))) || (await pathExists(path.join(dir, 'scene.html')))) continue;
        hit = true;
        for (const name of OLD_SCENE_FILES) await fsp.rm(path.join(dir, name), { recursive: true, force: true });
        for (const name of await fsp.readdir(dir).catch(() => [] as string[])) {
          if (/^checks-\d+\.txt$/.test(name)) await fsp.rm(path.join(dir, name), { force: true });
        }
      }
      if (!hit) continue;
      changed.push(sc.id);
      await this.store.update(id, (s) => {
        const st = s.scenes[sc.id];
        if (!st) return;
        st.status = 'failed';
        st.error = 'This scene was made in the old video format. Its files were deleted: rebuild it.';
        delete st.acceptedVersion;
      });
    }
    if (changed.length > 0) {
      this.say(id, `Deleted the old files of ${changed.length} scene${changed.length === 1 ? '' : 's'}. Rebuild them.`);
      const now = await this.store.get(id);
      if (now.status === 'done') await this.store.transition(id, 'scenes_review', 'ui');
      this.ctx.bus.emit({ jobId: id, kind: 'state' });
    }
    return changed;
  }

  private async queueScene(id: string, type: 'feedback' | 'rebuild' | 'narration', sceneId: string, text: string, images?: FeedbackImage[]): Promise<void> {
    let s = await this.store.get(id);
    this.assertEditable(s.status);
    // The storyboard was opened again after it was built. A scene click means: build again, so confirm it first.
    if (s.status === 'storyboard_review') {
      if (await readAiChange(this.ctx, id)) throw new JobUserError('An AI change to the storyboard waits for you. Keep or Undo it on the Storyboard step, then try again.');
      if (s.requests.some((r) => r.type === 'ai') || this.understanding.has(id)) throw new JobUserError('The storyboard is being changed. Wait for it to finish, then try again.');
      await this.store.transition(id, 'building', 'ui');
      s = await this.store.get(id);
    }
    if (type !== 'rebuild' && !text.trim()) throw new JobUserError('Write what to change.');
    const sb = await this.store.getStoryboard(id);
    if (!sb?.scenes.some((x) => x.id === sceneId)) throw new JobUserError(`There is no scene ${sceneId}.`);
    const refs = type === 'feedback' && images?.length ? await this.saveRefImages(id, sceneId, images) : [];
    await this.store.enqueue(id, { type, sceneId, text: this.ctx.redactor.redact(text.trim()), ...(refs.length ? { images: refs } : {}) });
    // The new version will be the one to look at.
    this.dropSelection(id, sceneId);
    const title = sb.scenes.find((x) => x.id === sceneId)?.title ?? sceneId;
    const what = type === 'feedback' ? 'Feedback' : type === 'rebuild' ? 'Rebuild' : 'New narration';
    const where = s.status === 'paused' ? 'It runs when you press Resume.' : this.orch.isLive(id) ? 'It runs after the scene that is building now.' : 'It starts now.';
    this.say(id, `${what} for scene ${title} is queued. ${where}`);
    this.ctx.emit(id, 'queued', `${what} for ${title} is queued. ${where}`);
    await this.kick(id);
  }

  /** Starts whatever the queue needs, according to the status. Paused jobs keep their queue. */
  private async kick(id: string): Promise<void> {
    const s = await this.store.get(id);
    if (s.requests.length === 0) return;
    if (s.status === 'storyboard_review') {
      if (!this.understanding.has(id)) {
        const abort = new AbortController();
        const work: Work = { abort, promise: Promise.resolve() };
        this.understanding.set(id, work);
        work.promise = this.drainReview(id, abort.signal)
          .catch((err: Error) => this.say(id, `The storyboard edit stopped: ${err.message}`, 'error'))
          .finally(() => {
            this.understanding.delete(id);
            this.ctx.emit(id, 'state');
            // A request that arrived while this drain was finishing would wait forever otherwise.
            if (!abort.signal.aborted) void this.kick(id).catch((err: Error) => this.say(id, `The next storyboard edit did not start: ${err.message}`, 'error'));
          });
        this.ctx.emit(id, 'progress', 'Editing the storyboard');
      }
    } else if (s.status === 'scenes_review') {
      await this.store.transition(id, 'building', 'ui');
      this.orch.start(id);
    } else if (s.status === 'building') {
      this.orch.start(id);
    }
  }

  /** One line in the activity stream about the job (see activity.ts). */
  private say(id: string, text: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    jobActivity(this.ctx, id, text, level);
  }

  private async titleOf(id: string, sceneId: string): Promise<string> {
    return (await this.store.getStoryboard(id).catch(() => undefined))?.scenes.find((x) => x.id === sceneId)?.title ?? sceneId;
  }

  async setStep(id: string, step: JobView['step']): Promise<void> {
    await this.store.setLastStep(id, step);
  }

  // ------------------------------------------------------------------ gates (the user did it in the UI)

  async allowThirdParty(id: string, url: string): Promise<void> {
    await this.store.allowThirdParty(id, url, 'ui');
    this.say(id, `You allowed ${hostOf(url)}.`);
    const pending = await readPendingUrl(this.ctx, id);
    if (pending && hostOf(pending) === hostOf(url)) await clearPendingUrl(this.ctx, id);
    const s = await this.store.get(id);
    if (s.status === 'awaiting_confirmation') {
      await this.store.transition(id, 'understanding', 'ui');
      this.understand(id);
    } else if (s.status === 'understanding' && !this.understanding.has(id)) {
      this.understand(id);
    } else if (s.status === 'building' || s.status === 'paused') {
      if (this.orch.hasHold(id)) this.orch.resume(id);
    }
    this.ctx.emit(id, 'state');
  }

  async confirmStoryboard(id: string): Promise<void> {
    const s = await this.store.get(id);
    if (s.status !== 'storyboard_review') throw new JobUserError('The storyboard is not waiting for confirmation.');
    if (this.understanding.has(id)) throw new JobUserError('The storyboard is being changed. Wait for it to finish.');
    if (s.storyboardVersion === 0) throw new JobUserError('There is no storyboard to confirm.');
    if (s.requests.length > 0) throw new JobUserError('A change is still queued. Wait for it to finish.');
    await this.store.transition(id, 'building', 'ui');
    this.say(id, 'You confirmed the storyboard.');
    this.orch.start(id);
  }

  async startBuilding(id: string): Promise<void> {
    const s = await this.store.get(id);
    if (s.status !== 'building') throw new JobUserError('The job is not building.');
    this.orch.start(id);
  }

  async buildAll(id: string): Promise<void> {
    const s = await this.store.get(id);
    if (!['building', 'paused', 'scenes_review', 'failed'].includes(s.status)) throw new JobUserError('Build all needs a confirmed storyboard. Confirm it first.');
    const sb = await this.store.getStoryboard(id);
    const ids = sb?.scenes.map((x) => x.id) ?? [];
    const todo = ids.filter((sid) => ['pending', 'failed'].includes(s.scenes[sid]?.status ?? 'pending'));
    if (todo.length === 0 && s.requests.length === 0) throw new JobUserError('Every scene is built already.');
    // Scenes that failed are tried again.
    for (const sid of ids) if (s.scenes[sid]?.status === 'failed') await this.store.setSceneStatus(id, sid, 'pending', 'ui');
    if (s.status !== 'building') await this.store.transition(id, 'building', 'ui');
    if (this.orch.isLive(id)) this.orch.resume(id);
    else this.orch.start(id);
    this.say(id, `Build all: ${todo.length} scene${todo.length === 1 ? '' : 's'} to build, model problems are retried.`);
    this.orch.setKeepGoing(id, true);
  }

  async acceptScene(id: string, sceneId: string): Promise<void> {
    await this.store.acceptScene(id, sceneId, 'ui');
    this.say(id, `You accepted scene ${await this.titleOf(id, sceneId)}.`);
  }

  async unacceptScene(id: string, sceneId: string): Promise<void> {
    await this.store.setSceneStatus(id, sceneId, 'ready', 'ui');
    this.say(id, `You took back the accept of scene ${await this.titleOf(id, sceneId)}.`);
  }

  async pause(id: string): Promise<void> {
    await this.store.transition(id, 'paused', 'ui');
    this.orch.pause(id);
    this.say(id, 'Paused. The scene that is building finishes first.');
  }

  async resume(id: string): Promise<void> {
    const s = await this.store.get(id);
    this.say(id, 'Resumed.');
    if (s.status === 'paused') {
      await this.store.transition(id, 'building', 'ui');
      if (this.orch.isLive(id)) this.orch.resume(id);
      else this.orch.start(id);
    } else if (s.status === 'building') {
      if (this.orch.isLive(id)) this.orch.resume(id);
      else this.orch.start(id);
    } else if (s.status === 'understanding') {
      if (!this.understanding.has(id)) this.understand(id);
    } else if (s.status === 'rendering') {
      if (!this.orch.isLive(id)) this.orch.startFinalCut(id);
    } else {
      throw new JobUserError(`A ${s.status.replace('_', ' ')} job cannot be resumed.`);
    }
  }

  async cancel(id: string): Promise<void> {
    const s = await this.store.get(id);
    if (s.status === 'done' || s.status === 'failed' || s.status === 'cancelled') {
      throw new JobUserError(`A ${s.status} job cannot be cancelled.${s.status === 'failed' ? ' Reopen it instead.' : ''}`);
    }
    this.understanding.get(id)?.abort.abort();
    this.chats.get(id)?.abort.abort();
    const stopped = await this.orch.cancel(id);
    await this.understanding.get(id)?.promise;
    const now = await this.store.get(id);
    if (s.status === 'rendering' || now.status === 'rendering') {
      // A live final cut goes back to scenes_review by itself. With none (after a crash) the user gets out here (B-7b).
      if (now.status === 'rendering' && !this.orch.isLive(id)) await this.store.transition(id, 'scenes_review', 'ui');
      else if (!stopped) throw new JobUserError('The final cut is still stopping. Try Cancel again in a moment.');
      return;
    }
    // The old run may still write scene state and hold the owner lock: do not move the job under it (B-7a).
    if (!stopped) throw new JobUserError('The job is still stopping. Try Cancel again in a moment.');
    if (now.status === 'done' || now.status === 'failed' || now.status === 'cancelled') return; // it ended by itself meanwhile
    await this.store.transition(id, 'cancelled', 'ui');
    this.say(id, 'Cancelled.');
  }

  async makeFinalCut(id: string): Promise<void> {
    const s = await this.store.get(id);
    if (s.status !== 'scenes_review') throw new JobUserError('Review the scenes first.');
    const sb = await this.store.getStoryboard(id);
    if (!sb || !sb.scenes.every((x) => s.scenes[x.id]?.status === 'accepted')) throw new JobUserError('Accept every scene before the final cut.');
    await this.store.transition(id, 'rendering', 'ui');
    this.say(id, 'You asked for the final cut.');
    this.orch.startFinalCut(id);
  }

  async reopen(id: string): Promise<void> {
    const s = await this.store.get(id);
    this.say(id, 'Reopened the job.');
    switch (s.status) {
      case 'done':
        await this.store.transition(id, 'scenes_review', 'ui');
        await this.kick(id); // requests queued while it was done would sit there otherwise (B-12c)
        return;
      case 'cancelled':
        await this.store.transition(id, 'draft', 'ui');
        await this.store.transition(id, 'understanding', 'ui');
        if (s.storyboardVersion > 0) await this.store.transition(id, 'storyboard_review', 'orchestrator');
        else this.understand(id);
        return;
      case 'failed': {
        const built = Object.values(s.scenes).some((x) => x.version > 0);
        if (s.storyboardVersion === 0) {
          await this.store.transition(id, 'understanding', 'ui');
          this.understand(id);
        } else if (built) {
          // Scenes left pending by the failure are built now, so nothing waits for a click that does not exist (B-15).
          const waiting = Object.values(s.scenes).some((x) => x.status === 'pending') || s.requests.length > 0;
          if (waiting) {
            await this.store.transition(id, 'building', 'ui');
            this.orch.start(id);
          } else await this.store.transition(id, 'scenes_review', 'ui');
        } else {
          await this.store.transition(id, 'building', 'ui');
          this.orch.start(id);
        }
        return;
      }
      case 'scenes_review':
        await this.store.transition(id, 'storyboard_review', 'ui');
        return;
      default:
        throw new JobUserError(`A ${s.status.replace('_', ' ')} job cannot be reopened.`);
    }
  }

  // ------------------------------------------------------------------ sign-in

  async signIn(id: string): Promise<void> {
    const s = await this.store.get(id);
    const cfg = this.ctx.configOf(id).config;
    const site = s.brief.authSite || cfg.auth.site;
    if (!site) throw new JobUserError('Set the login page in the brief or in director-cut.yaml (auth.site).');
    // A second sign-in must not leave the first browser open and unreachable (B-14).
    const previous = this.signIns.get(id);
    if (previous) {
      this.signIns.delete(id);
      await previous.cancel().catch(() => undefined);
    }
    const handle = this.deps.ports.auth.signIn(site, authStatePathOf(cfg, this.deps.workspaceRoot));
    this.signIns.set(id, handle);
    this.say(id, 'Opening the sign-in page.');
    try {
      await handle.ready;
    } catch (err) {
      if (this.signIns.get(id) === handle) this.signIns.delete(id);
      await handle.cancel().catch(() => undefined);
      throw err;
    }
  }

  async confirmSignedIn(id: string): Promise<void> {
    const handle = this.signIns.get(id);
    if (!handle) throw new JobUserError('No sign-in is open. Start it again.');
    await handle.save();
    this.signIns.delete(id);
    this.say(id, 'Sign-in saved.');
    if (this.orch.hasHold(id)) this.orch.resume(id);
    this.ctx.emit(id, 'state', 'Signed in');
  }

  async forgetSession(): Promise<void> {
    await this.deps.ports.auth.forget(authStatePathOf(this.ctx.configOf('').config, this.deps.workspaceRoot));
  }

  // ------------------------------------------------------------------ chat

  async chatSend(id: string, text: string, opts: ChatTurnOptions = {}): Promise<void> {
    const clean = text.trim();
    if (!clean) return;
    if (this.chats.has(id)) throw new JobUserError('The assistant is still answering. Stop it or wait.');
    const outer = opts.signal;
    if (outer?.aborted) return; // cancelled before the turn began (B-13)
    const abort = new AbortController();
    const onOuterAbort = (): void => abort.abort();
    outer?.addEventListener('abort', onOuterAbort, { once: true });
    const work: Work = { abort, promise: Promise.resolve() };
    this.chats.set(id, work);
    const turn = (async () => {
      const began = Date.now();
      this.say(id, 'Answering your message.');
      await this.ctx.chat.say(id, 'user', clean);
      const state = await this.store.get(id);
      const sb = state.storyboardVersion > 0 ? await this.store.getStoryboard(id) : undefined;
      const view = this.orch.runView(id);
      const snapshot = this.ctx.chat.snapshot({
        state,
        scenes: (sb?.scenes ?? []).map((x) => ({ id: x.id, title: x.title, kind: x.kind, seconds: x.seconds })),
        run: { live: this.live(id), paused: view.paused, interrupted: this.store.isInterrupted(state) && !this.live(id), ...(view.sceneId ? { sceneId: view.sceneId } : {}), ...(view.label ? { label: view.label } : {}) }
      });
      const lines = (await this.ctx.chat.recentLines(id, 11)).slice(0, -1);
      try {
        const result = await runRole(this.ctx, {
          role: 'chat',
          jobId: id,
          signal: abort.signal,
          task: `The user wrote:\n${this.ctx.redactor.redact(clean)}`,
          label: 'Answering',
          snapshot,
          chatLines: lines,
          ...(opts.model ? { model: opts.model } : {}),
          ...(opts.onDelta ? { onText: opts.onDelta } : {})
        });
        const reply = result.text.trim() || (result.toolCalls > 0 ? 'Done.' : 'I have nothing to add.');
        await this.ctx.chat.say(id, 'assistant', reply);
        this.say(id, `Answered in ${took(Date.now() - began)}.`);
      } catch (err) {
        if (!abort.signal.aborted) {
          this.say(id, `The answer failed: ${describeModelError(err)}`, 'warn');
          await this.ctx.chat.say(id, 'note', describeModelError(err));
        } else {
          this.say(id, 'You stopped the answer.');
          await this.ctx.chat.say(id, 'note', 'Stopped.');
        }
      }
      await this.kick(id);
    })()
      .catch((err: Error) => this.say(id, `The chat stopped: ${err.message}`, 'error'))
      .finally(() => {
        outer?.removeEventListener('abort', onOuterAbort);
        this.chats.delete(id);
      });
    work.promise = turn;
    await turn;
  }

  chatStop(id: string): void {
    this.chats.get(id)?.abort.abort();
  }

  // ------------------------------------------------------------------ housekeeping

  async findInterrupted(): Promise<string[]> {
    const { jobs } = await this.store.list();
    return jobs.filter((s) => this.store.isInterrupted(s) && !this.live(s.id)).map((s) => s.id);
  }

  async copyOutput(id: string): Promise<string | undefined> {
    return copyOutputs(this.store.outDir(id), this.deps.workspaceRoot, this.ctx.configOf(id).config.output.copyFinalTo, id);
  }

  async deleteJob(id: string, opts: { trash?: (dir: string) => Promise<void> } = {}): Promise<void> {
    try {
      await this.store.get(id);
    } catch (err) {
      // A job whose state.json cannot be read (listed as invalid) can still be deleted, as long as its folder is there.
      if (!(await pathExists(this.store.jobDir(id)))) throw err;
    }
    if (this.live(id) || this.chats.has(id)) throw new JobUserError('Pause or cancel the job before deleting it.');
    const handle = this.signIns.get(id);
    if (handle) {
      this.signIns.delete(id);
      await handle.cancel().catch(() => undefined);
    }
    this.selected.delete(id);
    if (opts.trash) {
      await opts.trash(this.store.jobDir(id));
      this.ctx.emit(id, 'removed');
    } else {
      await this.store.remove(id); // the store emits 'removed'
    }
  }

  async whenIdle(id?: string): Promise<void> {
    for (;;) {
      const work = [...this.understanding.entries(), ...this.chats.entries()].filter(([k]) => !id || k === id).map(([, w]) => w.promise);
      await this.orch.whenIdle(id);
      if (work.length === 0) {
        if (!this.orch.isLive(id ?? '') && (id ? !this.understanding.has(id) && !this.chats.has(id) : this.understanding.size === 0 && this.chats.size === 0)) return;
        continue;
      }
      await Promise.all(work);
    }
  }

  isBusy(): boolean {
    return this.orch.hasLiveRuns() || this.understanding.size > 0 || this.chats.size > 0;
  }

  applyConfig(next: LoadedConfig): void {
    this.ctx.setConfig(next);
  }

  dispose(): void {
    this.unsubscribe();
    for (const stop of [...this.fullAborts]) stop();
    for (const w of [...this.understanding.values(), ...this.chats.values()]) w.abort.abort();
    for (const [id, h] of this.signIns) {
      void h.cancel().catch(() => undefined);
      this.signIns.delete(id);
    }
    void this.store.list().then(({ jobs }) => jobs.forEach((j) => void this.orch.cancel(j.id))).catch(() => undefined);
  }
}
