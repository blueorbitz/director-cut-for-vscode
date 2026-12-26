// The orchestrator (design 6). Code runs the pipeline; models only write content.
//   one Run per job, owner lock, requests between scenes, pause after the current scene,
//   cancel through an AbortController, resume from the first unfinished scene,
//   one render and one recording at a time across jobs.
import path from 'node:path';
import { ModelError } from '../agent/modelClient';
import { OWNER_HEARTBEAT_MS, OwnerBusyError } from '../core/jobStore';
import { PortError } from '../core/ports';
import type { Request, Scene } from '../core/schemas';
import { activity, jobActivity, phaseThrottle, took } from './activity';
import { describeModelError, type AppContext } from './appContext';
import { failJob, runAiRequest } from './director';
import { copyOutputs, FinalCutError, renderFinalCut } from './finalCut';
import { HoldSignal, SceneBuilder, SceneFailure, SceneStateError, SceneSuperseded, type BuildOptions, type LastTypecheck } from './sceneBuild';
import { Semaphore } from './semaphore';
import { afterSceneBuilt } from './autoLoop';
import { ReviewService } from './sceneReview';

export const CANCEL_WAIT_MS = 5000;

export interface OrchRunView {
  live: boolean;
  /** The run is waiting for the user: paused by the user, or held by a login, a URL or a model problem. */
  paused: boolean;
  sceneId?: string;
  label?: string;
  progress?: number;
  needsSignIn?: boolean;
  needsUrlConfirm?: string;
  holdMessage?: string;
  /** Build all is on: a model problem is retried by itself. */
  keepGoing?: boolean;
}

interface Run {
  jobId: string;
  abort: AbortController;
  promise: Promise<void>;
  userPaused: boolean;
  /** start() was called while this run was still registered: look for work again before exiting (B-3). */
  restart?: boolean;
  hold?: HoldSignal;
  /** Build all: model problems are retried after a wait, so the user does not press Resume each time. */
  keepGoing?: boolean;
  autoRetries: number;
  autoTimer?: ReturnType<typeof setTimeout>;
  autoNote?: string;
  wake?: () => void;
  sceneId?: string;
  label?: string;
  progress?: number;
  /** Decides which phase updates reach the activity stream (a label once, a percent at 25 % steps). */
  phaseLog: ReturnType<typeof phaseThrottle>;
  app?: { baseUrl: string; stop(): Promise<void> };
}

interface FinalRun {
  abort: AbortController;
  promise: Promise<void>;
  progress?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export class Orchestrator {
  private readonly runs = new Map<string, Run>();
  private readonly finals = new Map<string, FinalRun>();
  readonly recordSem = new Semaphore(1);
  readonly renderSem = new Semaphore(1);
  private readonly builder: SceneBuilder;
  /** Runs the critic for the automatic loop. JobService has its own for the button; both share the job's critic-state.json. */
  readonly review: ReviewService;
  /** Waits before each automatic retry of a model problem while Build all is on. Tests shorten it. */
  autoRetryDelaysMs: number[] = [15_000, 30_000, 60_000, 120_000, 240_000];

  constructor(private readonly ctx: AppContext) {
    this.review = new ReviewService(ctx);
    this.builder = new SceneBuilder(ctx, {
      recordSem: this.recordSem,
      renderSem: this.renderSem,
      ensureApp: (jobId, signal) => this.ensureApp(jobId, signal),
      onPhase: (jobId, sceneId, label, progress) => this.phase(jobId, sceneId, label, progress),
      describeReference: (jobId, images, signal) => this.review.describeReference(jobId, images, signal)
    });
    ctx.toolEnv.scene = this.builder.hooks;
  }

  // ------------------------------------------------------------------ lifecycle

  isLive(jobId: string): boolean {
    return this.runs.has(jobId) || this.finals.has(jobId);
  }

  /** True when any job has a run or a final cut going. */
  hasLiveRuns(): boolean {
    return this.runs.size > 0 || this.finals.size > 0;
  }

  /**
   * Starts the build loop. When a run is already registered (it may be about to finish) the run is told to look for
   * work once more before it exits, so a request or a restart that arrives in that window is never lost (B-3).
   */
  start(jobId: string): void {
    const live = this.runs.get(jobId);
    if (live) {
      live.restart = true;
      return;
    }
    const run: Run = { jobId, abort: new AbortController(), promise: Promise.resolve(), userPaused: false, autoRetries: 0, phaseLog: phaseThrottle() };
    this.runs.set(jobId, run);
    this.ctx.freezeConfig(jobId);
    run.promise = this.runJob(run)
      .catch(async (err: Error) => {
        jobActivity(this.ctx, jobId, `The build stopped: ${err.message}`, 'error');
        // The job must not stay `building` with nothing running it.
        if (run.abort.signal.aborted) this.ctx.emit(jobId, 'error', this.ctx.redactor.redact(err.message));
        else await failJob(this.ctx, jobId, `The build stopped: ${err.message}`);
      })
      .finally(() => {
        if (this.runs.get(jobId) === run) this.runs.delete(jobId);
        if (!this.isLive(jobId)) this.ctx.releaseConfig(jobId);
        this.ctx.emit(jobId, 'state');
      });
    jobActivity(this.ctx, jobId, 'Building the scenes.');
    this.ctx.emit(jobId, 'progress', 'Building');
  }

  /** The user edited or removed scenes: a build of one of them is dropped, not committed (B-9). */
  supersede(jobId: string, sceneIds: readonly string[]): void {
    this.builder.supersede(jobId, sceneIds);
  }

  /** Pause takes effect after the current scene. The caller has already moved the job to paused. */
  pause(jobId: string): void {
    const run = this.runs.get(jobId);
    if (!run) return;
    run.userPaused = true;
    this.clearAutoRetry(run);
  }

  /** Build all: keep going through model problems on its own. Ends with the run. */
  setKeepGoing(jobId: string, on: boolean): void {
    const run = this.runs.get(jobId);
    if (!run) return;
    run.keepGoing = on;
    if (!on) this.clearAutoRetry(run);
    this.ctx.emit(jobId, 'state', on ? 'Building all scenes without stopping.' : undefined);
  }

  private clearAutoRetry(run: Run): void {
    if (run.autoTimer) clearTimeout(run.autoTimer);
    delete run.autoTimer;
    delete run.autoNote;
  }

  private scheduleAutoRetry(run: Run): void {
    const delays = this.autoRetryDelaysMs;
    if (run.autoRetries >= delays.length) {
      run.autoNote = 'Automatic retries are used up. Press Resume when the problem is fixed.';
      jobActivity(this.ctx, run.jobId, run.autoNote, 'warn');
      return;
    }
    const ms = delays[run.autoRetries] ?? 0;
    run.autoRetries += 1;
    run.autoNote = `Trying again in ${Math.max(1, Math.round(ms / 1000))} s (attempt ${run.autoRetries} of ${delays.length}).`;
    jobActivity(this.ctx, run.jobId, run.autoNote);
    run.autoTimer = setTimeout(() => {
      delete run.autoTimer;
      if (run.hold && run.hold.kind === 'model' && !run.userPaused && !run.abort.signal.aborted) this.resume(run.jobId);
    }, ms);
  }

  /** Continues after a user pause or a hold (login, URL, model). */
  resume(jobId: string): void {
    const run = this.runs.get(jobId);
    if (!run) return;
    run.userPaused = false;
    delete run.hold;
    this.clearAutoRetry(run);
    run.wake?.();
  }

  /** The last type check of a scene in this process (see SceneBuilder.lastTypecheck). */
  lastTypecheck(jobId: string, sceneId: string): LastTypecheck | undefined {
    return this.builder.lastTypecheck(jobId, sceneId);
  }

  hasHold(jobId: string): boolean {
    return !!this.runs.get(jobId)?.hold;
  }

  /** Aborts everything running for the job and waits until it has stopped, at most CANCEL_WAIT_MS. Returns true when stopped. */
  async cancel(jobId: string): Promise<boolean> {
    const run = this.runs.get(jobId);
    const fin = this.finals.get(jobId);
    run?.abort.abort();
    fin?.abort.abort();
    run?.wake?.();
    const pending = [run?.promise, fin?.promise].filter((p): p is Promise<void> => !!p);
    if (pending.length === 0) return true;
    const stopped = await Promise.race([Promise.all(pending).then(() => true), delay(CANCEL_WAIT_MS).then(() => false)]);
    return stopped;
  }

  /** Resolves when no run is live (for one job or all). */
  async whenIdle(jobId?: string): Promise<void> {
    for (;;) {
      const all = [...this.runs.entries(), ...this.finals.entries()].filter(([id]) => !jobId || id === jobId).map(([, r]) => r.promise);
      if (all.length === 0) return;
      await Promise.all(all);
    }
  }

  runView(jobId: string): OrchRunView {
    const run = this.runs.get(jobId);
    const fin = this.finals.get(jobId);
    if (fin) return { live: true, paused: false, label: 'Rendering the final cut', ...(fin.progress !== undefined ? { progress: fin.progress } : {}) };
    if (!run) return { live: false, paused: false };
    const view: OrchRunView = { live: true, paused: run.userPaused || !!run.hold };
    if (run.sceneId) view.sceneId = run.sceneId;
    if (run.label) view.label = run.label;
    if (run.progress !== undefined) view.progress = run.progress;
    if (run.keepGoing) view.keepGoing = true;
    if (run.hold) {
      view.holdMessage = run.autoNote ? `${run.hold.message} ${run.autoNote}` : run.hold.message;
      if (run.hold.kind === 'login') view.needsSignIn = true;
      if (run.hold.kind === 'url' && run.hold.url) view.needsUrlConfirm = run.hold.url;
    }
    return view;
  }

  private phase(jobId: string, sceneId: string, label: string, progress?: number): void {
    const run = this.runs.get(jobId);
    if (!run) return;
    run.sceneId = sceneId;
    run.label = label;
    const line = run.phaseLog(label, progress);
    if (line) activity(this.ctx, jobId, sceneId, 'phase', line);
    if (progress !== undefined) run.progress = progress;
    else delete run.progress;
    this.ctx.emit(jobId, 'progress', label);
  }

  // ------------------------------------------------------------------ the loop

  private async runJob(run: Run): Promise<void> {
    const { ctx } = this;
    const { jobId } = run;
    try {
      await ctx.store.acquireOwner(jobId);
    } catch (err) {
      if (err instanceof OwnerBusyError) {
        ctx.emit(jobId, 'error', err.message);
        return;
      }
      throw err;
    }
    const beat = setInterval(() => void ctx.store.touchOwner(jobId).catch(() => undefined), OWNER_HEARTBEAT_MS);
    beat.unref();
    let released = false;
    try {
      await this.recoverInterrupted(jobId);
      for (;;) {
        await this.loop(run);
        if (run.abort.signal.aborted) break;
        run.restart = false;
        if (await this.moreWork(jobId)) continue;
        await this.stopApp(run);
        await ctx.store.releaseOwner(jobId);
        released = true;
        if (run.restart) {
          // start() came in while we were finishing: take the job again instead of dropping the request.
          try {
            await ctx.store.acquireOwner(jobId);
          } catch (err) {
            if (!(err instanceof OwnerBusyError)) throw err;
            ctx.emit(jobId, 'error', err.message);
            break;
          }
          released = false;
          continue;
        }
        // No await between the last check and leaving the registry, so a later start() makes a new run.
        if (this.runs.get(jobId) === run) this.runs.delete(jobId);
        break;
      }
    } finally {
      clearInterval(beat);
      this.clearAutoRetry(run);
      await this.stopApp(run);
      if (!released) await ctx.store.releaseOwner(jobId).catch(() => undefined);
    }
  }

  /** Requests or pending scenes are waiting. A job in scenes_review that has them goes back to building. */
  private async moreWork(jobId: string): Promise<boolean> {
    const { store } = this.ctx;
    const s = await store.get(jobId);
    if (s.status !== 'building' && s.status !== 'scenes_review') return false;
    const sb = await store.getStoryboard(jobId);
    const pending = !!sb?.scenes.some((x) => s.scenes[x.id]?.status === 'pending');
    if (s.requests.length === 0 && !pending) return false;
    if (s.status === 'scenes_review') await store.transition(jobId, 'building', 'orchestrator');
    return true;
  }

  /** Scenes left in `building` by a crash start again from the top. */
  private async recoverInterrupted(jobId: string): Promise<void> {
    const state = await this.ctx.store.get(jobId);
    for (const [id, sc] of Object.entries(state.scenes)) {
      if (sc.status === 'building') {
        await this.ctx.store.discardSceneBuild(jobId, id);
        await this.ctx.store.setSceneStatus(jobId, id, 'pending', 'orchestrator');
      }
    }
  }

  private async waitWhileHeld(run: Run): Promise<void> {
    while ((run.userPaused || run.hold) && !run.abort.signal.aborted) {
      await new Promise<void>((resolve) => {
        run.wake = resolve;
      });
      delete run.wake;
    }
  }

  private async loop(run: Run): Promise<void> {
    const { ctx } = this;
    const { jobId } = run;
    const signal = run.abort.signal;
    for (;;) {
      if (signal.aborted) return;
      await this.waitWhileHeld(run);
      if (signal.aborted) return;
      const state = await ctx.store.get(jobId);
      if (state.status === 'paused') {
        run.userPaused = true;
        continue;
      }
      if (state.status !== 'building') return;
      const req = state.requests[0];
      if (req) {
        await this.handleRequest(run, req);
        continue;
      }
      const sb = await ctx.store.getStoryboard(jobId);
      const next = sb?.scenes.find((s) => state.scenes[s.id]?.status === 'pending');
      if (!next) break;
      await this.buildOne(run, next, { reuseClip: false, reuseVoice: false });
    }
    if (signal.aborted) return;
    const end = await ctx.store.get(jobId);
    if (end.status === 'building') {
      const sb = await ctx.store.getStoryboard(jobId);
      const more = end.requests.length > 0 || !!sb?.scenes.some((x) => end.scenes[x.id]?.status === 'pending');
      if (more) return; // arrived since the last check: runJob looks again
      await ctx.store.transition(jobId, 'scenes_review', 'orchestrator');
      jobActivity(ctx, jobId, 'All scenes are built. Review them.');
      ctx.emit(jobId, 'state', 'All scenes are built. Review them.');
    }
  }

  /** Builds one scene. Returns true when the scene is ready. Holds the run on a hold signal. */
  private async buildOne(run: Run, scene: Scene, opts: BuildOptions): Promise<'ready' | 'failed' | 'held' | 'aborted' | 'superseded'> {
    const { ctx } = this;
    const signal = run.abort.signal;
    run.sceneId = scene.id;
    const began = Date.now();
    try {
      await this.builder.build(run.jobId, scene, opts, signal);
      run.autoRetries = 0;
      this.sceneLine(run.jobId, scene, `Built scene ${scene.title} in ${took(Date.now() - began)}.`);
      ctx.emit(run.jobId, 'scene', `${scene.title} is ready`);
      // The automatic critic loop (off by default) may queue feedback; it runs between scenes like any other request.
      await afterSceneBuilt(ctx, this.review, run.jobId, scene.id, signal);
      return 'ready';
    } catch (err) {
      if (err instanceof SceneStateError) throw err; // the state cannot be written: stop the run, do not build it again (C-13)
      if (signal.aborted) {
        this.sceneLine(run.jobId, scene, `Stopped building scene ${scene.title}.`);
        return 'aborted';
      }
      if (err instanceof SceneSuperseded) {
        this.sceneLine(run.jobId, scene, `Scene ${scene.title} was changed while it was building, so this build was dropped.`);
        return 'superseded';
      }
      if (err instanceof HoldSignal) {
        this.holdRun(run, err);
        return 'held';
      }
      if (err instanceof SceneFailure) {
        this.sceneLine(run.jobId, scene, `Scene ${scene.title} failed: ${err.message}`, 'warn');
        ctx.emit(run.jobId, 'scene', `${scene.title} failed: ${err.message}`);
        return 'failed';
      }
      this.sceneLine(run.jobId, scene, `Scene ${scene.title} failed: ${ctx.redactor.redact((err as Error).message)}`, 'error');
      await ctx.store.setSceneStatus(run.jobId, scene.id, 'failed', 'orchestrator', { error: ctx.redactor.redact((err as Error).message).slice(0, 500) }).catch((e: Error) => {
        if (/cannot go from|is not in job/.test(e.message)) return; // edited meanwhile: the state is already what the edit set
        throw new SceneStateError(`Could not save the failure of scene ${scene.id}: ${e.message}`);
      });
      return 'failed';
    } finally {
      delete run.sceneId;
      delete run.label;
      delete run.progress;
    }
  }

  private sceneLine(jobId: string, scene: Scene, text: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    activity(this.ctx, jobId, scene.id, 'job', text, level);
  }

  private holdRun(run: Run, hold: HoldSignal): void {
    run.hold = hold;
    const { ctx } = this;
    if (hold.kind === 'login') ctx.emit(run.jobId, 'needSignIn', hold.message);
    else if (hold.kind === 'url' && hold.url) ctx.emit(run.jobId, 'needUrlConfirm', hold.url);
    else ctx.emit(run.jobId, 'error', hold.message);
    jobActivity(ctx, run.jobId, `Waiting for you: ${hold.message}`, 'warn');
    // Build all retries a model problem by itself. A login or a URL still needs the user.
    if (run.keepGoing && hold.kind === 'model') this.scheduleAutoRetry(run);
  }

  // ------------------------------------------------------------------ requests (between scenes)

  private async handleRequest(run: Run, req: Request): Promise<void> {
    const { ctx } = this;
    const { jobId } = run;
    const signal = run.abort.signal;
    if (req.type === 'ai') {
      try {
        const reply = await runAiRequest(ctx, jobId, req, signal);
        if (reply.trim()) await ctx.chat.say(jobId, 'assistant', reply);
      } catch (err) {
        if (signal.aborted || (err instanceof ModelError && err.kind === 'cancelled')) return;
        this.holdRun(run, new HoldSignal('model', describeModelError(err)));
        return;
      }
      await ctx.store.completeRequest(jobId, req.id);
      return;
    }
    if (req.type === 'brief' || !req.sceneId) {
      await ctx.store.completeRequest(jobId, req.id);
      return;
    }
    const sb = await ctx.store.getStoryboard(jobId);
    const scene = sb?.scenes.find((s) => s.id === req.sceneId);
    if (!scene) {
      jobActivity(ctx, jobId, `Scene ${req.sceneId} is no longer in the storyboard, so the ${req.type} request was dropped.`, 'warn');
      await ctx.chat.say(jobId, 'note', `Scene ${req.sceneId} is no longer in the storyboard. The ${req.type} request was dropped.`);
      await ctx.store.completeRequest(jobId, req.id);
      return;
    }
    const state = await ctx.store.get(jobId);
    const status = state.scenes[scene.id]?.status;
    if (status && status !== 'pending' && status !== 'building') await ctx.store.setSceneStatus(jobId, scene.id, 'pending', 'orchestrator');
    const opts: BuildOptions =
      req.type === 'feedback'
        ? {
            reuseClip: true,
            reuseVoice: true,
            feedback: req.text,
            ...(req.source === 'critic' ? { feedbackByCritic: true } : {}),
            ...(req.images?.length ? { feedbackImages: req.images.map((f) => path.join(ctx.store.sceneRoot(jobId, scene.id), f)) } : {})
          }
        : req.type === 'narration'
          ? { reuseClip: true, reuseVoice: false, narrationText: req.text }
          : { reuseClip: true, reuseVoice: true };
    this.sceneLine(jobId, scene, req.type === 'feedback' ? (req.source === 'critic' ? `Applying the AI review to scene ${scene.title}.` : `Applying your feedback to scene ${scene.title}.`) : req.type === 'narration' ? `Changing the narration of scene ${scene.title}.` : `Rebuilding scene ${scene.title}.`);
    const outcome = await this.buildOne(run, scene, opts);
    if (outcome === 'ready' || outcome === 'failed') await ctx.store.completeRequest(jobId, req.id);
  }

  // ------------------------------------------------------------------ the app under recording

  private async ensureApp(jobId: string, signal: AbortSignal): Promise<string | undefined> {
    const run = this.runs.get(jobId);
    if (run?.app) return run.app.baseUrl;
    const { ctx } = this;
    const state = await ctx.store.get(jobId);
    const cfg = ctx.configOf(jobId).config.run;
    const spec = state.brief.run ?? {
      mode: cfg.mode as 'task' | 'launch' | 'url',
      ...(cfg.task ? { task: cfg.task } : {}),
      ...(cfg.launch ? { launch: cfg.launch } : {}),
      ...(cfg.url ? { url: cfg.url } : {}),
      ...(cfg.readyWhen ? { readyWhen: cfg.readyWhen } : {}),
      ...(cfg.timeoutSeconds ? { timeoutSeconds: cfg.timeoutSeconds } : {})
    };
    if (spec.mode === 'url' && !spec.url) return undefined;
    try {
      const app = await ctx.deps.ports.appRunner.start(spec, signal);
      if (run) run.app = app;
      else await app.stop();
      return app.baseUrl;
    } catch (err) {
      if (signal.aborted || (err instanceof PortError && err.code === 'ABORTED')) throw err;
      throw new SceneFailure(
        `The app did not become ready: ${ctx.redactor.redact((err as Error).message).slice(0, 300)}. Switch this scene to Staged in the storyboard, or fix the run settings, then rebuild.`
      );
    }
  }

  private async stopApp(run: Run): Promise<void> {
    const app = run.app;
    delete run.app;
    if (!app) return;
    try {
      await app.stop();
    } catch (err) {
      jobActivity(this.ctx, run.jobId, `Could not stop the app: ${(err as Error).message}`, 'warn');
    }
  }

  // ------------------------------------------------------------------ final cut

  /** Renders the final cut. The job must already be in `rendering`. */
  startFinalCut(jobId: string): void {
    if (this.finals.has(jobId)) return;
    const fin: FinalRun = { abort: new AbortController(), promise: Promise.resolve() };
    this.finals.set(jobId, fin);
    this.ctx.freezeConfig(jobId);
    fin.promise = this.runFinal(jobId, fin)
      .catch(async (err: Error) => {
        jobActivity(this.ctx, jobId, `The final cut stopped: ${err.message}`, 'error');
        await this.leaveRendering(jobId, `The final cut stopped: ${err.message}`);
      })
      .finally(() => {
        this.finals.delete(jobId);
        if (!this.isLive(jobId)) this.ctx.releaseConfig(jobId);
        this.ctx.emit(jobId, 'state');
      });
  }

  /**
   * A final cut that ends without `done` must not leave the job in `rendering`: back to scenes_review, or to failed
   * when even that write is refused. Never throws.
   */
  private async leaveRendering(jobId: string, error?: string): Promise<void> {
    const { store } = this.ctx;
    try {
      const s = await store.get(jobId);
      if (s.status !== 'rendering') return;
      await store.transition(jobId, 'scenes_review', 'orchestrator', error ? { error } : undefined);
    } catch (err) {
      jobActivity(this.ctx, jobId, `Could not leave rendering: ${(err as Error).message}`, 'error');
      await failJob(this.ctx, jobId, error ?? `The final cut stopped: ${(err as Error).message}`);
    }
  }

  private async runFinal(jobId: string, fin: FinalRun): Promise<void> {
    const { ctx } = this;
    const signal = fin.abort.signal;
    try {
      await ctx.store.acquireOwner(jobId);
    } catch (err) {
      if (err instanceof OwnerBusyError) {
        await this.leaveRendering(jobId, err.message);
        ctx.emit(jobId, 'error', err.message);
        return;
      }
      throw err;
    }
    const beat = setInterval(() => void ctx.store.touchOwner(jobId).catch(() => undefined), OWNER_HEARTBEAT_MS);
    beat.unref();
    const began = Date.now();
    const phaseLog = phaseThrottle();
    jobActivity(ctx, jobId, 'Rendering the final cut.');
    try {
      await this.renderSem.run(
        () =>
          renderFinalCut({ store: ctx.store, render: (m, s, p) => ctx.deps.ports.render.finalCut(m, s, p) }, jobId, signal, (p) => {
            if (p.percent !== undefined) fin.progress = p.percent / 100;
            const line = phaseLog(p.label ?? 'Rendering the final cut', p.percent === undefined ? undefined : p.percent / 100);
            if (line) jobActivity(ctx, jobId, line);
            ctx.emit(jobId, 'progress', p.label ?? 'Rendering the final cut', p.percent);
          }),
        signal
      );
      await ctx.store.transition(jobId, 'done', 'orchestrator');
      jobActivity(ctx, jobId, `Rendered the final cut in ${took(Date.now() - began)}.`);
      try {
        const target = await copyOutputs(ctx.store.outDir(jobId), ctx.deps.workspaceRoot, ctx.configOf(jobId).config.output.copyFinalTo, jobId);
        if (target) {
          jobActivity(ctx, jobId, `Copied the final files to ${target}.`);
          await ctx.chat.say(jobId, 'note', `Copied the final files to ${target}.`);
        }
      } catch (err) {
        jobActivity(ctx, jobId, `Could not copy the final files: ${(err as Error).message}`, 'warn');
        await ctx.chat.say(jobId, 'note', `Could not copy the final files: ${(err as Error).message}`);
      }
      ctx.emit(jobId, 'finished', 'The final cut is ready.');
    } catch (err) {
      const aborted = signal.aborted || (err instanceof PortError && err.code === 'ABORTED');
      const message = aborted ? 'The final cut was cancelled.' : err instanceof FinalCutError ? err.message : `The final cut failed: ${ctx.redactor.redact((err as Error).message).slice(0, 400)}`;
      jobActivity(ctx, jobId, message, aborted ? 'info' : 'error');
      await this.leaveRendering(jobId, aborted ? undefined : message);
      // Every end of a final cut is 'finished' or 'error', so a progress notification waiting for it always closes.
      ctx.emit(jobId, aborted ? 'finished' : 'error', message);
    } finally {
      clearInterval(beat);
      await ctx.store.releaseOwner(jobId).catch(() => undefined);
    }
  }
}
