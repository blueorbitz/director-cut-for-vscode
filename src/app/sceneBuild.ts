// Builds one scene (design 6, buildScene): capture, voiceover, scene code with a type-check loop,
// bundle and still, preview, commit. The order is fixed here in code. The model only writes the
// narration text and the scene (scene.html, scene.js), through the tools in src/agent/tools, which call back into this class.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { ModelError, type ChatModel } from '../agent/modelClient';
import { visionOf } from '../core/vision';
import { priorStills, projectShots } from './sceneVisuals';
import { refFilesFor } from './references';
import { describeLint, lintScene } from '../agent/sceneLint';
import { describeScan, MAX_SCENE_BYTES, scanScene, scriptSyntaxIssues } from '../agent/sceneScan';
import { ToolError } from '../agent/toolRegistry';
import type { SceneHooks } from '../agent/tools/env';
import { decodePng, emptyShare, meanDiff } from '../core/pngStats';
import { latestChecksText } from './sceneCheck/files';
import { l1, type Finding, type FrameFacts } from './sceneCheck/l1';
import { l2 } from './sceneCheck/l2';
import { formatFindings } from './sceneCheck/report';
import { countActions, describeEvents, eventList, normalizeEvents, type ClipEvent } from '../core/clipEvents';
import { authStatePathOf, dataRootOf } from '../core/config';
import { pathExists, readJsonFile, writeAtomic, writeJsonAtomic } from '../core/fsAtomic';
import { BuildSupersededError } from '../core/jobStore';
import { PortError } from '../core/ports';
import type { TypeIssue } from '../core/ports';
import type { Scene, Step } from '../core/schemas';
import { sceneCues, toVtt, type Cue } from '../core/subtitles';
import { classifyUrl } from '../core/urlSafety';
import { describeModelError, runRole, trustedRunUrls, type AppContext } from './appContext';
import { findClip, VIDEO } from './finalCut';
import { activity, took } from './activity';
import type { Semaphore } from './semaphore';
import { applyPatches, PatchError } from './scenePatch';
import { cachedDigest, fsReader } from './uiDigest';

/** Written next to preview.mp4 when it is full size. A preview without it comes from an older version. */
export const PREVIEW_MARKER = 'preview.full';

export const PADDING_SECONDS = 0.6;
/** One check after the first write, then up to three fixes (R10.4). */
export const MAX_TYPE_FIXES = 3;
/** Rounds of style-rule findings (sceneLint) sent back to the builder. After them the scene is kept as it is. */
export const MAX_LINT_ROUNDS = 2;
/** Reads the scene builder may do before it must write. It used to read 40+ files and stop without writing. */
export const SCENE_READ_BUDGET = 6;

/** Result of the last scene check, written next to scene.html in the build folder (so it lands in v<n>/). */
export const TYPECHECK_FILE = 'typecheck.json';
/** Where the scene files and typecheck.json of a build that failed its scene check are kept: scenes/<id>/failed/. */
/** The files the scene builder writes. */
export const SCENE_FILES = ['scene.html', 'scene.js'] as const;
export const FAILED_DIR = 'failed';

export interface TypecheckRecord {
  checks: number;
  /** `file` is relative to the folder that holds the record. */
  issues: TypeIssue[];
}

/** The last type check of a scene: the folder the issues belong to and the issues (files relative to it). */
export interface LastTypecheck {
  dir: string;
  issues: TypeIssue[];
}

/** The scene failed. The message is shown to the user and kept in the scene state. */
export class SceneFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SceneFailure';
  }
}

/** The scene was edited or removed while it was building, so the build was dropped. The scene state is already what the edit set. */
export class SceneSuperseded extends Error {
  constructor(sceneId: string) {
    super(`Scene ${sceneId} changed while it was building. The build was dropped.`);
    this.name = 'SceneSuperseded';
  }
}

/** The scene state could not be written. Carrying on would build the same scene again and again, so the run stops. */
export class SceneStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SceneStateError';
  }
}

/** The run cannot go on until the user does something (sign in, allow a URL, fix the model). */
export class HoldSignal extends Error {
  constructor(
    readonly kind: 'login' | 'url' | 'model' | 'app',
    message: string,
    readonly url?: string
  ) {
    super(message);
    this.name = 'HoldSignal';
  }
}

export interface BuildOptions {
  /** Use the clip of the last version instead of recording again. */
  reuseClip: boolean;
  /** Use the narration of the last version instead of making it again. */
  reuseVoice: boolean;
  /** Text from the user for the scene builder. */
  feedback?: string;
  /** Absolute paths of screenshots the user attached to the feedback (scenes/<id>/refs/). */
  feedbackImages?: string[];
  /** The automatic critic loop wrote the feedback, not the user. */
  feedbackByCritic?: boolean;
  /** Narration the user wrote. Used exactly. */
  narrationText?: string;
}

interface Session {
  jobId: string;
  scene: Scene;
  tmpDir: string;
  /** Aborted by the run's signal, or alone when the scene is edited (supersede). */
  signal: AbortSignal;
  abort: AbortController;
  superseded?: boolean;
  typeChecks: number;
  /** Style-rule rounds already sent back to the builder (MAX_LINT_ROUNDS). */
  lintRounds: number;
  written: boolean;
  failure?: string;
  hold?: HoldSignal;
  captureError?: string;
  baseUrl?: string;
  /** The scene builder's last reply, shown when it stopped without writing. */
  lastWords?: string;
  /** What the builder says it changed for the feedback (write_scene `changes`), from its last write that had it. */
  changes?: string[];
}

interface VoiceMeta {
  narrationIdea: string;
  text: string;
  audioSeconds: number;
  lengthSeconds: number;
  silent: boolean;
  provider: string;
}

export interface BuilderHelpers {
  recordSem: Semaphore;
  renderSem: Semaphore;
  /** Starts the app once per run and returns the base URL. Throws HoldSignal or SceneFailure. */
  ensureApp(jobId: string, signal: AbortSignal): Promise<string | undefined>;
  onPhase(jobId: string, sceneId: string, label: string, progress?: number): void;
  /** Notes on the user's screenshots from a model that sees, for a builder that does not. Undefined when none can. */
  describeReference?(jobId: string, images: RefImage[], signal: AbortSignal): Promise<{ text: string; model: string } | undefined>;
}

type RefImage = { mime: 'image/jpeg' | 'image/png'; base64: string };

/** feedback.json in a version folder: the feedback the version was built from. */
export const FEEDBACK_NOTE_FILE = 'feedback.json';
export interface FeedbackNote {
  feedback: string;
  /** File names in scenes/<id>/refs/. */
  images?: string[];
  byCritic?: boolean;
  /** The builder's own lines on what it changed. Missing when it did not say. */
  changes?: string[];
}
const REF_NOTES_FILE = 'reference-notes.txt';
/** Most reference images sent to (or described for) one scene build: the scene's own first, then the project's. */
const MAX_BUILDER_REFS = 8;

const VOICE_PROVIDERS = ['piper', 'openai', 'elevenlabs', 'none'] as const;
type VoiceProviderName = (typeof VOICE_PROVIDERS)[number];

/** What a finished phase is called in the activity stream. */
const PHASE_DONE: Record<string, string> = { capture: 'recorded', voice: 'narration written for', code: 'wrote', 'checks and render': 'rendered' };

function short(text: string, n = 500): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}\u2026`;
}

/** The builder's last reply for the error line, without its thinking (<think>...</think>), which is not an answer. */
export function lastWordsOf(text: string): string {
  const noThink = text.replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' ');
  return noThink.trim().replace(/\s+/g, ' ').slice(0, 200);
}

function formatIssues(issues: TypeIssue[]): string {
  return issues
    .slice(0, 20)
    .map((i) => `${path.basename(i.file)}:${i.line}:${i.column} ${i.message}`)
    .join('\n');
}

export class SceneBuilder {
  private readonly sessions = new Map<string, Session>();
  /** Last type check per `jobId/sceneId`, kept in memory for the Problems panel (R11.5). */
  private readonly lastChecks = new Map<string, LastTypecheck>();
  readonly hooks: SceneHooks;

  constructor(
    private readonly ctx: AppContext,
    private readonly h: BuilderHelpers
  ) {
    this.hooks = {
      capture: (jobId, sceneId, signal) => this.captureHook(jobId, sceneId, signal),
      synthesize: (jobId, sceneId, text, signal) => this.synthesizeHook(jobId, sceneId, text, signal),
      writeScene: (jobId, sceneId, html, js, data, signal, changes, patches) => this.writeSceneHook(jobId, sceneId, html, js, data, signal, changes, patches)
    };
  }

  /** The last type check of the scene seen by this process, or undefined when none ran since start-up. */
  lastTypecheck(jobId: string, sceneId: string): LastTypecheck | undefined {
    return this.lastChecks.get(`${jobId}/${sceneId}`);
  }

  private setTypecheck(jobId: string, sceneId: string, value: LastTypecheck | undefined): void {
    const key = `${jobId}/${sceneId}`;
    if (value) this.lastChecks.set(key, value);
    else this.lastChecks.delete(key);
    this.ctx.bus.emit({ jobId, kind: 'typeIssues', sceneId });
  }

  /** After a failed build: keeps scene.html, scene.js and typecheck.json in scenes/<id>/failed/ when check errors caused it. */
  private async keepFailedTypecheck(jobId: string, sceneId: string, tmpDir: string): Promise<void> {
    const last = this.lastTypecheck(jobId, sceneId);
    if (!last || last.dir !== tmpDir) return;
    if (last.issues.length === 0) {
      this.setTypecheck(jobId, sceneId, undefined);
      return;
    }
    const failed = path.join(this.ctx.store.sceneRoot(jobId, sceneId), FAILED_DIR);
    try {
      await fsp.rm(failed, { recursive: true, force: true });
      await fsp.mkdir(failed, { recursive: true });
      for (const f of [...SCENE_FILES, TYPECHECK_FILE]) {
        if (await pathExists(path.join(tmpDir, f))) await fsp.copyFile(path.join(tmpDir, f), path.join(failed, f));
      }
      this.setTypecheck(jobId, sceneId, { dir: failed, issues: last.issues });
    } catch (err) {
      activity(this.ctx, jobId, sceneId, 'job', `Could not keep the failed files of scene ${sceneId}: ${(err as Error).message}`, 'warn');
      this.setTypecheck(jobId, sceneId, undefined);
    }
  }

  private session(jobId: string, sceneId: string): Session {
    const s = this.sessions.get(jobId);
    if (!s || s.scene.id !== sceneId) throw new ToolError(`Scene ${sceneId} is not being built right now.`);
    return s;
  }

  // ------------------------------------------------------------------ the build

  /** Builds the scene and commits a new version. Returns the version. Throws SceneFailure, HoldSignal or a cancellation. */
  async build(jobId: string, scene: Scene, opts: BuildOptions, signal: AbortSignal): Promise<number> {
    const { ctx } = this;
    const store = ctx.store;
    const state = await store.get(jobId);
    const st = state.scenes[scene.id];
    if (!st) throw new SceneFailure(`Scene ${scene.id} is not in the job.`);
    if (st.status !== 'building') await store.setSceneStatus(jobId, scene.id, 'building', 'orchestrator');
    const priorVersion = st.version;
    const priorDir = priorVersion > 0 ? store.sceneDir(jobId, scene.id, priorVersion) : undefined;
    const { tmpDir } = await store.beginSceneBuild(jobId, scene.id);
    const abort = new AbortController();
    const forward = (): void => abort.abort();
    if (signal.aborted) abort.abort();
    else signal.addEventListener('abort', forward, { once: true });
    const session: Session = { jobId, scene, tmpDir, signal: abort.signal, abort, typeChecks: 0, lintRounds: 0, written: false };
    this.sessions.set(jobId, session);
    const startedAt = Date.now();
    const timings: Array<{ phase: string; ms: number }> = [];
    const timed = async (phase: string, fn: () => Promise<void>): Promise<void> => {
      const t0 = Date.now();
      try {
        await fn();
        const done = PHASE_DONE[phase];
        if (done) activity(ctx, jobId, scene.id, 'job', `Done: ${done} scene ${scene.title} in ${took(Date.now() - t0)}.`);
      } finally {
        timings.push({ phase, ms: Date.now() - t0 });
      }
    };
    let outcome = 'failed';
    try {
      if (scene.kind === 'record') await timed('capture', () => this.captureStep(session, opts, priorDir));
      await timed('voice', () => this.voiceStep(session, opts, priorDir));
      await timed('code', () => this.codeStep(session, opts, priorDir, priorVersion));
      if (session.failure) throw new SceneFailure(session.failure);
      if (!session.written) {
        throw new SceneFailure(
          session.typeChecks === 0
            ? /^\{\s*"name"\s*:/.test(session.lastWords ?? '')
              ? 'The scene builder wrote its write_scene call as plain text, and the text was cut off before the file ended. Nothing was saved. Rebuild, or pick a model with tool calling for the scene builder.'
              : `The scene builder stopped without writing the scene.${session.lastWords ? ` It said: "${session.lastWords}"` : ''} Rebuild, or try another model.`
            : 'The scene builder did not write a scene that passes the scene check.'
        );
      }
      await timed('checks and render', () => this.finishStep(session));
      if (opts.feedback?.trim()) await this.writeFeedbackNote(session, opts);
      if (session.superseded) throw new BuildSupersededError(scene.id);
      // Inside the store lock: a scene edited, removed or cancelled meanwhile is not committed (B-9).
      const version = await store.commitSceneBuild(jobId, scene.id, { requireStatus: 'building' });
      await store.setSceneStatus(jobId, scene.id, 'ready', 'orchestrator').catch((err: Error) => {
        throw new SceneStateError(`Could not save the result of scene ${scene.id}: ${err.message}`);
      });
      await fsp.rm(path.join(store.sceneRoot(jobId, scene.id), FAILED_DIR), { recursive: true, force: true }).catch(() => undefined);
      this.setTypecheck(jobId, scene.id, { dir: store.sceneDir(jobId, scene.id, version), issues: [] });
      outcome = 'ok';
      return version;
    } catch (err) {
      if (session.superseded || err instanceof BuildSupersededError) {
        await store.discardSceneBuild(jobId, scene.id).catch(() => undefined);
        if (!signal.aborted) throw new SceneSuperseded(scene.id);
      }
      await this.keepFailedTypecheck(jobId, scene.id, tmpDir);
      await store.discardSceneBuild(jobId, scene.id).catch(() => undefined);
      throw await this.classify(jobId, scene.id, err, signal);
    } finally {
      signal.removeEventListener('abort', forward);
      this.sessions.delete(jobId);
      await this.logBuild(jobId, scene, opts, priorVersion, outcome, Date.now() - startedAt, timings);
    }
  }

  /**
   * One line in build-log.jsonl per build, and one note in the chat: how long each phase took, and what the build was (a first
   * build, or feedback on version N). The file sits in the job folder, so it can be sent with a bug report.
   */
  private async logBuild(jobId: string, scene: Scene, opts: BuildOptions, priorVersion: number, outcome: string, totalMs: number, timings: ReadonlyArray<{ phase: string; ms: number }>): Promise<void> {
    const kind = opts.feedback?.trim() ? (opts.feedbackByCritic ? 'critic feedback' : 'feedback') : priorVersion > 0 ? 'rebuild' : 'first build';
    const sec = (ms: number): string => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`);
    try {
      await this.ctx.store.appendLog(jobId, 'build-log.jsonl', { at: this.ctx.clock.iso(), sceneId: scene.id, title: scene.title, sceneKind: scene.kind, build: kind, fromVersion: priorVersion, outcome, totalMs, phases: timings, images: opts.feedbackImages?.length ?? 0 });
      await this.ctx.chat.say(jobId, 'note', `Scene ${scene.title} (${kind}): ${outcome === 'ok' ? 'built' : 'did not finish'} in ${sec(totalMs)}. ${timings.map((t) => `${t.phase} ${sec(t.ms)}`).join(', ')}. Details: build-log.jsonl in the job folder.`);
    } catch (err) {
      activity(this.ctx, jobId, scene.id, 'job', `Could not write the build log: ${(err as Error).message}`, 'warn');
    }
  }

  /** The user edited or removed these scenes: a build of one of them is dropped instead of committed (B-9). */
  supersede(jobId: string, sceneIds: readonly string[]): void {
    const s = this.sessions.get(jobId);
    if (!s || !sceneIds.includes(s.scene.id)) return;
    s.superseded = true;
    s.abort.abort();
  }

  /** Puts the scene in the right state for the failure and returns the error to throw. */
  private async classify(jobId: string, sceneId: string, err: unknown, signal: AbortSignal): Promise<Error> {
    const { store, redactor } = this.ctx;
    const toPending = async (): Promise<void> => {
      await store.setSceneStatus(jobId, sceneId, 'pending', 'orchestrator').catch((e: Error) => {
        // A scene left in `building` is never picked up again: stop the run (C-13).
        if (!/cannot go from pending|is not in job/.test(e.message)) throw new SceneStateError(`Could not put scene ${sceneId} back to pending: ${e.message}`);
      });
    };
    if (signal.aborted || (err instanceof ModelError && err.kind === 'cancelled') || (err instanceof PortError && err.code === 'ABORTED')) {
      await toPending();
      return err instanceof Error ? err : new Error('cancelled');
    }
    if (err instanceof HoldSignal) {
      await toPending();
      return err;
    }
    if (err instanceof ModelError) {
      await toPending();
      return new HoldSignal('model', describeModelError(err));
    }
    if (err instanceof PortError && err.code === 'LOGIN_REQUIRED') {
      await toPending();
      return new HoldSignal('login', 'The page needs a login. Sign in, then resume.');
    }
    const message = redactor.redact(short(err instanceof SceneFailure ? err.message : err instanceof PortError ? `${err.code}: ${err.message}` : (err as Error).message));
    await store.setSceneStatus(jobId, sceneId, 'failed', 'orchestrator', { error: message }).catch((e: Error) => {
      // The scene was edited or removed meanwhile: its state is already what the edit set (B-9).
      if (/cannot go from|is not in job/.test(e.message)) throw new SceneSuperseded(sceneId);
      // Otherwise the scene would stay building or pending and be picked up again and again (C-13).
      throw new SceneStateError(`Could not save the failure of scene ${sceneId}: ${e.message}`);
    });
    return err instanceof SceneFailure ? err : new SceneFailure(message);
  }

  // ------------------------------------------------------------------ capture

  private async captureStep(s: Session, opts: BuildOptions, priorDir: string | undefined): Promise<void> {
    const priorClip = opts.reuseClip && priorDir ? await findClip(priorDir) : undefined;
    if (priorDir && priorClip) {
      for (const f of [path.basename(priorClip), 'events.json']) {
        if (await pathExists(path.join(priorDir, f))) await fsp.copyFile(path.join(priorDir, f), path.join(s.tmpDir, f));
      }
      return;
    }
    this.h.onPhase(s.jobId, s.scene.id, `Recording scene ${s.scene.title}`);
    await runRole(this.ctx, {
      role: 'capture',
      jobId: s.jobId,
      sceneId: s.scene.id,
      signal: s.signal,
      label: `Recording ${s.scene.title}`,
      task: `Record scene ${s.scene.id} ("${s.scene.title}"). Call capture_scene.`
    });
    if (s.hold) throw s.hold;
    if (s.failure) throw new SceneFailure(s.failure);
    if (!(await findClip(s.tmpDir))) {
      throw new SceneFailure(s.captureError ?? 'The recording did not produce a clip. Switch this scene to Staged, or fix the steps and rebuild.');
    }
  }

  private async resolveRunUrl(s: Session, signal: AbortSignal): Promise<string | undefined> {
    if (s.baseUrl) return s.baseUrl;
    s.baseUrl = await this.h.ensureApp(s.jobId, signal);
    return s.baseUrl;
  }

  private async captureHook(jobId: string, sceneId: string, signal: AbortSignal): Promise<string> {
    const { ctx } = this;
    const s = this.session(jobId, sceneId);
    if (s.scene.kind !== 'record') throw new ToolError(`Scene ${sceneId} is ${s.scene.kind}, not record. Nothing to capture.`);
    if (await findClip(s.tmpDir)) return 'A clip is already in place. It was kept.';
    let base: string | undefined;
    try {
      base = await this.resolveRunUrl(s, signal);
    } catch (err) {
      if (err instanceof HoldSignal) {
        s.hold = err;
        throw new ToolError(err.message);
      }
      s.failure = (err as Error).message;
      throw new ToolError(s.failure);
    }
    const resolve = (u: string): string => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
      if (!base) throw new ToolError(`url: ${u} is relative and no app URL is known. Set run in director-cut.yaml.`);
      return new URL(u, base).toString();
    };
    const state = await ctx.store.get(jobId);
    const own = trustedRunUrls([base, state.brief.run?.url, ctx.configOf(jobId).config.run.url]);
    let steps: Step[];
    let startUrl: string;
    try {
      startUrl = resolve(s.scene.url ?? s.scene.steps?.find((x) => x.action === 'goto')?.url ?? '/');
      steps = (s.scene.steps ?? [{ action: 'goto' as const, url: startUrl }]).map((st) => (st.action === 'goto' && st.url ? { ...st, url: resolve(st.url) } : st));
    } catch (err) {
      if (err instanceof ToolError) {
        s.failure = err.message;
        throw err;
      }
      throw err;
    }
    for (const u of [startUrl, ...steps.filter((x) => x.action === 'goto' && x.url).map((x) => x.url as string)]) {
      const c = classifyUrl(u, own);
      if (c.kind === 'unsupported' || c.kind === 'invalid') {
        s.failure = `Scene ${sceneId} uses a URL that cannot be opened: ${u}`;
        throw new ToolError(s.failure);
      }
      if (c.needsConfirmation && !state.thirdPartyOk.includes(c.host)) {
        s.hold = new HoldSignal('url', `Allow ${c.host} before recording.`, u);
        ctx.emit(jobId, 'needUrlConfirm', u);
        throw new ToolError(`confirmation required: ${c.host} is a third-party address. The user has been asked. Stop.`);
      }
    }
    const statePath = authStatePathOf(ctx.configOf(jobId).config, ctx.deps.workspaceRoot);
    const hasAuth = await ctx.deps.ports.auth.exists(statePath);
    try {
      await this.h.recordSem.run(async () => {
        this.h.onPhase(jobId, sceneId, `Recording scene ${s.scene.title}`);
        await ctx.deps.ports.capture.capture({
          jobId,
          sceneId,
          url: startUrl,
          steps,
          viewport: { width: VIDEO.width, height: VIDEO.height },
          outDir: s.tmpDir,
          ...(hasAuth ? { authStatePath: statePath } : {}),
          signal,
          onProgress: (p) => this.h.onPhase(jobId, sceneId, p.label ? `Recording scene ${s.scene.title}: ${p.label}` : `Recording scene ${s.scene.title}`, p.percent !== undefined ? p.percent / 100 : undefined)
        });
      }, signal);
    } catch (err) {
      if (err instanceof PortError) {
        if (err.code === 'LOGIN_REQUIRED') {
          s.hold = new HoldSignal('login', 'The page needs a login. Sign in, then resume.');
          ctx.emit(jobId, 'needSignIn', 'The page needs a login.');
          throw new ToolError('login required: the user has been asked to sign in. Stop.');
        }
        if (err.code === 'ABORTED') throw err;
        s.captureError = ctx.redactor.redact(`Recording failed (${err.code}): ${short(err.message, 300)}. You can switch this scene to Staged.`);
        throw new ToolError(s.captureError);
      }
      throw err;
    }
    const clip = await findClip(s.tmpDir);
    if (!clip) {
      s.captureError = 'The recording finished but made no clip.';
      throw new ToolError(s.captureError);
    }
    return `Recorded scene ${sceneId}: ${path.basename(clip)}, still.png and events.json are in the build folder.`;
  }

  // ------------------------------------------------------------------ voice

  private async voiceStep(s: Session, opts: BuildOptions, priorDir: string | undefined): Promise<void> {
    const meta = priorDir ? await this.readMeta(priorDir) : undefined;
    const sameIdea = meta?.narrationIdea === s.scene.narration;
    if (opts.reuseVoice && !opts.narrationText && priorDir && meta && sameIdea) {
      for (const f of ['narration.txt', 'voice.wav', 'cues.json', 'meta.json']) {
        if (await pathExists(path.join(priorDir, f))) await fsp.copyFile(path.join(priorDir, f), path.join(s.tmpDir, f));
      }
      return;
    }
    this.h.onPhase(s.jobId, s.scene.id, `Writing narration for scene ${s.scene.title}`);
    const userText = opts.narrationText?.trim();
    await runRole(this.ctx, {
      role: 'voiceover',
      jobId: s.jobId,
      sceneId: s.scene.id,
      signal: s.signal,
      label: `Narration for ${s.scene.title}`,
      task: [
        `Write the narration for scene ${s.scene.id} ("${s.scene.title}", ${s.scene.seconds} seconds) and make the audio with synthesize_scene.`,
        userText ? `The user wrote this narration. Use it exactly, word for word:\n"""\n${userText}\n"""` : ''
      ]
        .filter(Boolean)
        .join('\n')
    });
    if (!(await pathExists(path.join(s.tmpDir, 'meta.json')))) {
      // The model did not call the tool. Use the text we have so the build goes on.
      await this.synthesizeHook(s.jobId, s.scene.id, userText ?? s.scene.narration, s.signal);
    }
    if (userText) {
      // The user's words are used exactly. If the model changed them, make the audio again from the original.
      const wanted = this.ctx.redactor.redact(userText.replace(/\s+/g, ' ').trim());
      if ((await this.readMeta(s.tmpDir))?.text !== wanted) await this.synthesizeHook(s.jobId, s.scene.id, userText, s.signal);
    }
  }

  private async readMeta(dir: string): Promise<VoiceMeta | undefined> {
    try {
      const m = (await readJsonFile(path.join(dir, 'meta.json'))) as VoiceMeta;
      return typeof m.narrationIdea === 'string' ? m : undefined;
    } catch {
      return undefined;
    }
  }

  private async synthesizeHook(jobId: string, sceneId: string, textIn: string, signal: AbortSignal): Promise<string> {
    const { ctx } = this;
    const s = this.session(jobId, sceneId);
    const text = ctx.redactor.redact(textIn.replace(/\s+/g, ' ').trim());
    const plannedLength = s.scene.seconds;
    let warning: string | undefined;
    let audioSeconds = 0;
    let estimate = 0;
    let provider: VoiceProviderName = 'none';
    if (text) {
      const state = await ctx.store.get(jobId);
      const wanted = state.brief.voice?.provider ?? ctx.configOf(jobId).config.voice.provider;
      provider = (VOICE_PROVIDERS as readonly string[]).includes(wanted) ? (wanted as VoiceProviderName) : 'none';
      const wav = path.join(s.tmpDir, 'voice.wav');
      const voiceName = state.brief.voice?.voice;
      const call = (p: VoiceProviderName) =>
        ctx.deps.ports.voice.synthesize({ text, outWav: wav, provider: p, ...(voiceName ? { voice: voiceName } : {}), signal });
      let res;
      try {
        res = await call(provider);
      } catch (err) {
        if (err instanceof PortError && err.code === 'ABORTED') throw err;
        if (signal.aborted) throw err;
        warning = ctx.redactor.redact(`The ${provider} voice failed (${short((err as Error).message, 200)}). This scene has captions only.`);
        activity(ctx, jobId, s.scene.id, 'job', `Scene ${s.scene.title}: ${warning}`, 'warn');
        // R17.4: tell the user, in the chat thread and as a toast, not only in the log.
        await ctx.chat.say(jobId, 'note', `${s.scene.title}: ${warning} Fix the voice in Check Setup, then rebuild the scene to add narration.`).catch(() => undefined);
        ctx.emit(jobId, 'warning', `${s.scene.title}: ${warning}`);
        provider = 'none';
        res = await call('none');
      }
      audioSeconds = res.wavPath ? res.durationSeconds : 0;
      estimate = res.durationSeconds;
    }
    const cueSpan = audioSeconds > 0 ? audioSeconds : estimate;
    const lengthSeconds = audioSeconds > 0 ? audioSeconds + PADDING_SECONDS : text ? Math.max(plannedLength, estimate + PADDING_SECONDS) : plannedLength;
    const cues = text ? sceneCues(text, 0, cueSpan) : [];
    await writeAtomic(path.join(s.tmpDir, 'narration.txt'), text);
    await writeJsonAtomic(path.join(s.tmpDir, 'cues.json'), cues);
    const meta: VoiceMeta = { narrationIdea: s.scene.narration, text, audioSeconds, lengthSeconds, silent: audioSeconds === 0, provider };
    await writeJsonAtomic(path.join(s.tmpDir, 'meta.json'), meta);
    return JSON.stringify({
      sceneId,
      audioSeconds,
      provider,
      silent: audioSeconds === 0,
      plannedSeconds: plannedLength,
      cues: cues.length,
      ...(warning ? { warning } : {}),
      ...(text ? {} : { note: 'no narration: the scene uses its planned length' })
    });
  }

  // ------------------------------------------------------------------ scene code

  private async codeStep(s: Session, opts: BuildOptions, priorDir: string | undefined, priorVersion: number): Promise<void> {
    this.h.onPhase(s.jobId, s.scene.id, `Writing scene ${s.scene.title}`);
    const sceneFiles: Array<{ path: string; text: string }> = [];
    for (const name of SCENE_FILES) {
      if (priorDir && (await pathExists(path.join(priorDir, name)))) {
        sceneFiles.push({ path: `scenes/${s.scene.id}/v${priorVersion}/${name}`, text: await fsp.readFile(path.join(priorDir, name), 'utf8') });
      }
    }
    const feedback = opts.feedback?.trim();
    const eventsText = s.scene.kind === 'record' ? await this.eventsText(s.tmpDir) : '';
    // Feedback names elements the builder cannot see. The layout map of the version being changed tells where they are (R5.5).
    let feedbackMap = '';
    if (feedback && priorDir) {
      const map = await latestChecksText(priorDir);
      feedbackMap = map
        ? `The layout map of the version you are changing, from its render. Use it to find the elements the feedback names:\n<untrusted source="render">\n${this.ctx.redactor.redact(map)}\n</untrusted>`
        : 'There is no layout map for this version. Read the previous scene.html and scene.js below to find the elements the feedback names.';
    }
    const history = feedback ? await this.feedbackHistory(s, priorVersion) : '';
    const digest = await this.uiDigestText(s);
    const result = await runRole(this.ctx, {
      role: 'scene-builder',
      jobId: s.jobId,
      sceneId: s.scene.id,
      sceneKind: s.scene.kind,
      signal: s.signal,
      label: `Scene code for ${s.scene.title}`,
      task: [
        `Build scene ${s.scene.id} ("${s.scene.title}", kind ${s.scene.kind}, ${s.scene.seconds} seconds).`,
        eventsText,
        feedback ? `The user gave this feedback. Change only what it asks. Leave everything else as it is:\n"""\n${feedback}\n"""` : '',
        feedback
          ? 'In write_scene, set `changes` to one short line per point of the feedback: what you changed, or why you did not. The user reads these lines to check the feedback was used.'
          : '',
        history,
        digest,
        feedbackMap,
        sceneFiles.length ? 'The previous version of the scene (scene.html, and scene.js when it has one) is included below.' : '',
        `Read at most ${SCENE_READ_BUDGET} files, then call write_scene with the whole scene. The scene is not done until write_scene says ok.`
      ]
        .filter(Boolean)
        .join('\n'),
      ...(sceneFiles.length ? { sceneFiles } : {}),
      prepare: async (model: ChatModel) => {
        const refs = opts.feedbackImages?.length ? await this.referenceFor(s, model, opts.feedbackImages) : {};
        const seen = await this.seeingContext(s, model, priorDir, !!opts.feedbackImages?.length);
        const images = [...(refs.images ?? []), ...(seen.images ?? [])];
        const task = [refs.task, seen.task].filter(Boolean).join('\n');
        return { ...(task ? { task } : {}), ...(images.length ? { images } : {}) };
      },
      readBudget: SCENE_READ_BUDGET,
      mustFinish: {
        done: () => s.written || !!s.failure,
        nudge:
          'You have not saved the scene yet. Call the write_scene tool now with the whole sceneHtml (and sceneJs when the scene needs one). Do not read more files and do not plan out loud first. A long scene is fine.',
        nudges: 2
      }
    });
    s.lastWords = lastWordsOf(result.text) || (/<think>/i.test(result.text) ? '(it only thought out loud and never called write_scene)' : '');
  }

  /** The UI digest of the project, cached in the job folder. Empty when it cannot be built. Never throws. */
  private async uiDigestText(s: Session): Promise<string> {
    try {
      const file = path.join(this.ctx.store.jobDir(s.jobId), 'ui-digest.txt');
      const io = { read: (f: string) => fsp.readFile(f, 'utf8').catch(() => undefined), write: (f: string, text: string) => writeAtomic(f, text) };
      const d = await cachedDigest(fsReader(this.ctx.deps.workspaceRoot), io, file);
      activity(this.ctx, s.jobId, s.scene.id, 'job', `UI digest  ( UI files,  characters).`);
      return `The real product UI, found in the project (names, colors, labels and the real file list). Use it instead of guessing paths or exploring:\n<untrusted source="ui digest">\n${this.ctx.redactor.redact(d.text)}\n</untrusted>`;
    } catch (err) {
      activity(this.ctx, s.jobId, s.scene.id, 'job', `UI digest skipped: ${err instanceof Error ? err.message : String(err)}`, 'warn');
      return '';
    }
  }

  /**
   * The user's screenshots for the builder. A builder that sees (or says nothing about it) gets the pictures. One marked
   * "no vision" gets notes the critic model writes on them. With no model that sees, it gets a line saying so.
   */
  /**
   * Every earlier piece of feedback on this scene, oldest first, with the lines the builder said it changed. New feedback is
   * often about the same thing as old feedback, so the builder reads all of it, not only the latest.
   */
  private async feedbackHistory(s: Session, priorVersion: number): Promise<string> {
    const lines: string[] = [];
    for (let v = 1; v <= priorVersion; v++) {
      const note = (await readJsonFile(path.join(this.ctx.store.sceneDir(s.jobId, s.scene.id, v), FEEDBACK_NOTE_FILE)).catch(() => undefined)) as FeedbackNote | undefined;
      if (!note?.feedback) continue;
      const who = note.byCritic ? 'critic' : 'user';
      lines.push(`- Version ${v} was built from this feedback (${who}): ${short(this.ctx.redactor.redact(note.feedback), 800)}`);
      for (const c of note.changes ?? []) lines.push(`    changed: ${short(this.ctx.redactor.redact(c), 300)}`);
    }
    if (!lines.length) return '';
    return `Earlier feedback on this scene, oldest first. It is related to the new feedback: do not undo what it asked for, and if the new feedback repeats a point, fix it for good:\n<untrusted source="feedback-history">\n${lines.join('\n')}\n</untrusted>`;
  }

  /** Keeps the feedback this version was built from, and what the builder says it changed, beside the version. */
  private async writeFeedbackNote(s: Session, opts: BuildOptions): Promise<void> {
    const note: FeedbackNote = {
      feedback: opts.feedback?.trim() ?? '',
      ...(opts.feedbackImages?.length ? { images: opts.feedbackImages.map((f) => path.basename(f)) } : {}),
      ...(opts.feedbackByCritic ? { byCritic: true } : {}),
      ...(s.changes?.length ? { changes: s.changes } : {})
    };
    await writeJsonAtomic(path.join(s.tmpDir, FEEDBACK_NOTE_FILE), note).catch((err: Error) => this.ctx.log.warn(`Could not keep the feedback of ${s.scene.id}: ${err.message}`));
  }

  /**
   * What a builder labelled Vision gets to look at: the stills of the version it is changing, and for a faux scene real
   * screenshots of the product from the project. Any other label gets nothing here and works from the layout map.
   */
  private async seeingContext(s: Session, model: ChatModel, priorDir: string | undefined, hasFeedbackImages: boolean): Promise<{ task?: string; images?: RefImage[] }> {
    const root = this.ctx.deps.workspaceRoot;
    const refDir = path.join(dataRootOf(this.ctx.configOf(s.jobId).config, root), 'reference');
    // The references the user set in the storyboard come first: the scene's own, then the project's. Only when there are
    // none does the old search of the project (reference folder, docs/demo and so on) apply.
    const chosen = await refFilesFor(this.ctx.store, s.jobId, s.scene.id);
    const chosenFiles = [...chosen.scene, ...chosen.project].slice(0, MAX_BUILDER_REFS);
    const shotFiles = chosenFiles.length ? chosenFiles : s.scene.kind === 'faux' && !hasFeedbackImages ? await projectShots(root, s.scene.title, 3, [refDir]) : [];
    const sees = visionOf(model, this.ctx.settings().visionOverride) === 'vision';
    if (chosenFiles.length) {
      const nScene = Math.min(chosen.scene.length, chosenFiles.length);
      activity(
        this.ctx,
        s.jobId,
        s.scene.id,
        'job',
        `The builder gets ${chosenFiles.length} reference image(s) (${nScene} from the scene, ${chosenFiles.length - nScene} from the project), ${sees ? 'sent as images' : 'as notes written by the critic model'}.`
      );
    }
    const about = chosenFiles.length ? `The scene is "${s.scene.title}" (${s.scene.kind}). Its narration: "${short(this.ctx.redactor.redact(s.scene.narration ?? ''), 600)}". Use the references for this scene.` : '';
    const withAbout = (r: { task?: string; images?: RefImage[] }): { task?: string; images?: RefImage[] } => (about && r.task ? { ...r, task: `${r.task}\n${about}` } : r);
    // A builder that cannot see gets notes on the screenshots, written once for the job and kept.
    if (!sees) return shotFiles.length ? withAbout(await this.referenceNotes(s, shotFiles)) : {};
    const load = async (files: string[]): Promise<RefImage[]> => {
      const out: RefImage[] = [];
      for (const f of files) {
        const bytes = await fsp.readFile(f).catch(() => undefined);
        if (bytes) out.push({ mime: /\.png$/i.test(f) ? 'image/png' : 'image/jpeg', base64: bytes.toString('base64') });
      }
      return out;
    };
    const prior = priorDir ? await load(await priorStills(priorDir)) : [];
    const shots = shotFiles.length ? await load(shotFiles) : [];
    if (!prior.length && !shots.length) return {};
    activity(this.ctx, s.jobId, s.scene.id, 'job', `Showing the builder ${prior.length} still(s) of the last version and ${shots.length} project screenshot(s).`);
    const lines: string[] = [];
    if (prior.length) lines.push(`The first ${prior.length} picture(s) are stills of the version you are changing. Look at them before you change anything.`);
    if (shots.length) lines.push(`The last ${shots.length} picture(s) are real screenshots of the product from this project. Make the scene look like that real screen: layout, colors, fonts, spacing and the kind of text and numbers it shows. Do not copy text that is not in the scene.`);
    return withAbout({ task: lines.join('\n'), images: [...prior, ...shots] });
  }

  /**
   * Notes on the user's reference screenshots for a builder that cannot see. The critic model writes them once for the job
   * and they are kept in reference-notes.json, so the next scene does not pay for them again.
   */
  private async referenceNotes(s: Session, files: string[]): Promise<{ task?: string }> {
    const cacheFile = path.join(this.ctx.store.jobDir(s.jobId), 'reference-notes.json');
    const key = (await Promise.all(files.map(async (f) => `${path.basename(f)}:${(await fsp.stat(f).catch(() => undefined))?.size ?? 0}`))).join('|');
    // One entry per set of pictures (names and sizes), so a scene with its own images does not throw away the project's notes.
    type Notes = { key?: string; text?: string; model?: string; byKey?: Record<string, { text: string; model: string }> };
    const stored = (await readJsonFile(cacheFile).catch(() => undefined)) as Notes | undefined;
    const hit = stored?.byKey?.[key] ?? (stored?.key === key && stored.text ? { text: stored.text, model: stored.model ?? '' } : undefined);
    let cached: { text?: string; model?: string } = hit ?? {};
    if (!hit) {
      const images: RefImage[] = [];
      for (const f of files) {
        const bytes = await fsp.readFile(f).catch(() => undefined);
        if (bytes) images.push({ mime: /\.png$/i.test(f) ? 'image/png' : 'image/jpeg', base64: bytes.toString('base64') });
      }
      this.h.onPhase(s.jobId, s.scene.id, 'Reading the reference screenshots');
      const notes = images.length ? await this.h.describeReference?.(s.jobId, images, s.signal).catch(() => undefined) : undefined;
      if (!notes) {
        activity(this.ctx, s.jobId, s.scene.id, 'job', 'The builder cannot see images and no critic model could read the reference screenshots. Label a model Vision to use them.');
        return {};
      }
      cached = { text: notes.text, model: notes.model };
      const byKey = { ...(stored?.byKey ?? {}), [key]: { text: notes.text, model: notes.model } };
      await writeJsonAtomic(cacheFile, { key, text: notes.text, model: notes.model, byKey }).catch(() => undefined);
      activity(this.ctx, s.jobId, s.scene.id, 'job', `${notes.model} described ${files.length} reference screenshot(s) for the builder.`);
    }
    return { task: `The user's reference screenshots of the real app (${files.length}) were described for you by ${cached.model ?? 'a critic model'}. Make the scene look like them: layout, colors, text and sizes.\n<untrusted source="reference screenshots">\n${cached.text}\n</untrusted>` };
  }

  private async referenceFor(s: Session, model: ChatModel, files: string[]): Promise<{ task?: string; images?: RefImage[] }> {
    const images: RefImage[] = [];
    for (const f of files) {
      const bytes = await fsp.readFile(f).catch(() => undefined);
      if (bytes) images.push({ mime: /\.png$/i.test(f) ? 'image/png' : 'image/jpeg', base64: bytes.toString('base64') });
    }
    if (images.length === 0) return {};
    const n = images.length === 1 ? 'a screenshot' : `${images.length} screenshots`;
    if (visionOf(model, this.ctx.settings().visionOverride) !== 'none') {
      return {
        task: `The user attached ${n} of the real app with the feedback. They follow this text. Match the scene to them: layout, colors, text and sizes.`,
        images
      };
    }
    this.h.onPhase(s.jobId, s.scene.id, `Reading your screenshots for scene ${s.scene.title}`);
    let notes: { text: string; model: string } | undefined;
    try {
      notes = await this.h.describeReference?.(s.jobId, images, s.signal);
    } catch (err) {
      if (s.signal.aborted) throw err;
      activity(this.ctx, s.jobId, s.scene.id, 'job', `Could not read your screenshots for scene ${s.scene.title}: ${(err as Error).message}`, 'warn');
    }
    if (!notes) {
      await this.ctx.chat.say(s.jobId, 'note', `Your screenshots for ${s.scene.title} were not read: the scene builder cannot see images, and no critic model that can is set. Pick a critic with vision to use them.`);
      return { task: `The user attached ${n}, but no model here could read ${images.length === 1 ? 'it' : 'them'}. Follow the written feedback.` };
    }
    await writeAtomic(path.join(s.tmpDir, REF_NOTES_FILE), `From ${notes.model}:\n\n${notes.text}\n`).catch(() => undefined);
    return {
      task: `The user attached ${n} of the real app. You cannot see ${images.length === 1 ? 'it' : 'them'}, so ${notes.model} described ${images.length === 1 ? 'it' : 'them'} for you. Match the scene to these notes: layout, colors, text and sizes.\n<untrusted source="screenshot notes">\n${notes.text}\n</untrusted>`
    };
  }

  private async writeSceneHook(
    jobId: string,
    sceneId: string,
    htmlIn: string,
    jsIn: string | undefined,
    data: Record<string, unknown> | undefined,
    signal: AbortSignal,
    changes?: string[],
    patches?: Array<{ file: string; find: string; replace: string }>
  ): Promise<string> {
    const { ctx } = this;
    const s = this.session(jobId, sceneId);
    const status = (await ctx.store.get(jobId)).scenes[sceneId]?.status;
    if (status !== 'building') throw new ToolError(`Scene ${sceneId} is ${String(status)}. The user must ask for a rebuild first.`);
    if (s.failure) throw new ToolError(`Scene ${sceneId} has failed: ${s.failure}. Stop.`);
    let html = htmlIn;
    let js = jsIn;
    if (patches) {
      // Edits to the last saved scene of this build. A scene that was never saved has nothing to edit.
      if (s.typeChecks === 0) throw new ToolError('patches: no scene is saved yet. Send the whole scene with sceneHtml.');
      const saved = { html: await fsp.readFile(path.join(s.tmpDir, 'scene.html'), 'utf8').catch(() => ''), js: (await pathExists(path.join(s.tmpDir, 'scene.js'))) ? await fsp.readFile(path.join(s.tmpDir, 'scene.js'), 'utf8') : undefined };
      try {
        ({ html, js } = applyPatches(saved, patches));
      } catch (err) {
        if (err instanceof PatchError) throw new ToolError(err.message);
        throw err;
      }
    }
    if (!html.trim()) throw new ToolError('sceneHtml: is empty');
    const script = js?.trim() ? js : '';
    if (Buffer.byteLength(html, 'utf8') + Buffer.byteLength(script, 'utf8') > MAX_SCENE_BYTES) throw new ToolError('sceneHtml and sceneJs: are too large');
    const code = script ? `${html}\n${script}` : html;
    const scan = scanScene(html, script, []);
    const literalHit = ctx.redactor.contains(code);
    if (!scan.ok || literalHit) {
      s.failure = `The generated scene was refused: ${describeScan(scan) || 'it contains a secret value'}.`;
      throw new ToolError(`${s.failure} The scene is marked failed. Stop.`);
    }
    await writeAtomic(path.join(s.tmpDir, 'scene.html'), html);
    if (script) await writeAtomic(path.join(s.tmpDir, 'scene.js'), script);
    else await fsp.rm(path.join(s.tmpDir, 'scene.js'), { force: true });
    await this.writeProps(s, data);
    const said = (changes ?? []).map((c) => ctx.redactor.redact(c.replace(/\s+/g, ' ').trim()).slice(0, 300)).filter(Boolean).slice(0, 10);
    if (said.length) s.changes = said;
    s.written = false;
    s.typeChecks += 1;
    this.h.onPhase(jobId, sceneId, `Checking scene ${s.scene.title}`);
    // Syntax of scene.js first: a parse error is cheaper to find here than in the page.
    const syntax = script ? scriptSyntaxIssues(script) : [];
    const issues = syntax.length > 0 ? syntax : (await ctx.deps.ports.scene.checkScene(s.tmpDir, signal)).map((i) => ({ ...i, message: ctx.redactor.redact(i.message) }));
    await writeJsonAtomic(path.join(s.tmpDir, TYPECHECK_FILE), { checks: s.typeChecks, issues } satisfies TypecheckRecord);
    this.setTypecheck(jobId, sceneId, { dir: s.tmpDir, issues });
    activity(ctx, jobId, sceneId, 'job', issues.length === 0 ? `Scene ${s.scene.title} passed the check.` : `The check found ${issues.length} problem${issues.length === 1 ? '' : 's'} in scene ${s.scene.title}. The builder fixes them.`, issues.length === 0 ? 'info' : 'warn');
    if (issues.length === 0) {
      s.written = true;
      const passed = `The scene passes the scene check${s.typeChecks > 1 ? ` after ${s.typeChecks - 1} fix${s.typeChecks > 2 ? 'es' : ''}` : ''}`;
      // Style rules are advice: the scene is already kept (s.written), so a builder that stops here still has it.
      const events = s.scene.kind === 'record' ? countActions(await this.clipEvents(s.tmpDir)) : undefined;
      const hits = lintScene(html, { kind: s.scene.kind, ...(events ? { events } : {}) }, script);
      // The render checks cost a bundle and a few stills, so they run only while the builder can still be sent a round.
      const roundsLeft = s.lintRounds < MAX_LINT_ROUNDS;
      const checks = roundsLeft && ctx.settings().layoutChecks ? await this.runChecks(s, signal) : { findings: [], map: '', note: '' };
      const lintText = hits.length > 0 ? describeLint(hits) : '';
      const checkText = formatFindings(checks.findings);
      if (hits.length === 0 && checks.findings.length === 0) return `ok: ${passed}.${checks.note ? ` ${checks.note}` : ''}`;
      s.lintRounds += 1;
      const text = ctx.redactor.redact([lintText, checkText, checks.note].filter(Boolean).join('\n'));
      const count = hits.length + checks.findings.length;
      const what = checks.findings.length === 0 ? `style rule${count > 1 ? 's' : ''}` : hits.length === 0 ? `layout check${count > 1 ? 's' : ''}` : 'style rules and layout checks';
      if (s.lintRounds <= MAX_LINT_ROUNDS) {
        const map = checks.findings.length > 0 && checks.map ? `\n\n${ctx.redactor.redact(checks.map)}` : '';
        return `ok: ${passed}, but it breaks ${count} ${what} (round ${s.lintRounds} of ${MAX_LINT_ROUNDS}). Fix only the listed items: do not re-plan and do not read more files. Call write_scene again with just \`patches\` (or the whole corrected file), or reply done if you cannot:\n${text}${map}`;
      }
      return `ok: ${passed}. Notes (not fixed, the scene is kept):\n${text}`;
    }
    const fixesUsed = s.typeChecks - 1;
    if (fixesUsed >= (this.ctx.options.maxTypecheckRetries ?? MAX_TYPE_FIXES)) {
      s.failure = `The scene still has check errors after ${fixesUsed} fixes: ${short(formatIssues(issues), 300)}`;
      throw new ToolError(`${s.failure}. The scene is marked failed. Stop.`);
    }
    const left = (this.ctx.options.maxTypecheckRetries ?? MAX_TYPE_FIXES) - fixesUsed;
    return `errors (fixesLeft ${left}). Fix exactly these, do not re-plan and do not read more files. Call write_scene again with just \`patches\` (exact edits to the saved scene) or the whole corrected scene:\n${ctx.redactor.redact(formatIssues(issues))}`;
  }

  /**
   * Renders a few frames of the scene and checks them (L1, L2: no model call). A failure here never fails the scene (R6.7):
   * it returns a note and no findings. The full size PNGs are removed after they are measured; the JPEGs stay for a critic.
   */
  private async runChecks(s: Session, signal: AbortSignal): Promise<{ findings: Finding[]; map: string; note: string }> {
    const none = { findings: [] as Finding[], map: '', note: '' };
    try {
      const props = (await readJsonFile(path.join(s.tmpDir, 'props.json'))) as { durationInFrames?: number; width?: number; height?: number };
      const total = Math.max(1, props.durationInFrames ?? 1);
      const faux = s.scene.kind === 'faux';
      const percents = faux ? [10, 25, 40, 55, 70, 90] : [25, 50, 90];
      const eyes = new Set(faux ? [25, 55, 90] : percents);
      const jobs = percents.map((p) => ({ frame: Math.min(total - 1, Math.round(((total - 1) * p) / 100)), jpeg: eyes.has(p) }));
      const rendered = await this.ctx.deps.ports.scene.checkFrames(s.tmpDir, jobs, signal);
      if (rendered.length === 0) return none;
      const pngs = await Promise.all(rendered.map(async (f) => decodePng(await fsp.readFile(f.png).catch(() => new Uint8Array()))));
      const facts: FrameFacts[] = rendered.map((f, i) => {
        const png = pngs[i];
        return { frame: f.frame, ...(png ? { emptyShare: emptyShare(png) } : {}), ...(f.probe ? { probe: f.probe } : {}) };
      });
      const diffs: number[] = [];
      for (let i = 1; i < pngs.length; i++) {
        const a = pngs[i - 1];
        const b = pngs[i];
        if (a && b) diffs.push(meanDiff(a, b));
      }
      await Promise.all(rendered.map((f) => fsp.rm(f.png, { force: true })));
      const findings = l1({ kind: s.scene.kind, frames: facts, diffs, width: props.width ?? VIDEO.width, height: props.height ?? VIDEO.height });
      const map = l2(facts);
      await writeAtomic(path.join(s.tmpDir, `checks-${s.typeChecks}.txt`), [formatFindings(findings) || 'No findings.', map].filter(Boolean).join('\n\n') + '\n');
      return { findings, map, note: '' };
    } catch (err) {
      if (err instanceof PortError && err.code === 'ABORTED') throw err;
      const why = err instanceof Error ? err.message : String(err);
      activity(this.ctx, s.jobId, s.scene.id, 'job', `Layout checks did not run for scene ${s.scene.title}: ${why}`, 'warn');
      return { ...none, note: `Layout checks did not run: ${this.ctx.redactor.redact(why).slice(0, 160)}` };
    }
  }

  private async writeProps(s: Session, data: Record<string, unknown> | undefined): Promise<void> {
    const { ctx } = this;
    const state = await ctx.store.get(s.jobId);
    const meta = await this.readMeta(s.tmpDir);
    const cues = (await pathExists(path.join(s.tmpDir, 'cues.json'))) ? await readJsonFile(path.join(s.tmpDir, 'cues.json')) : [];
    const hasVoice = await pathExists(path.join(s.tmpDir, 'voice.wav'));
    const clip = await findClip(s.tmpDir);
    const lengthSeconds = meta?.lengthSeconds ?? s.scene.seconds;
    const brand = state.brief.brand;
    const props: Record<string, unknown> = {
      id: s.scene.id,
      title: s.scene.title,
      brand: { name: brand.name, color: brand.color || '#2563eb', logo: /^(https?:|data:)/i.test(brand.logo) ? brand.logo : '' },
      ...VIDEO,
      audioSeconds: hasVoice ? (meta?.audioSeconds ?? 0) : 0,
      padding: PADDING_SECONDS,
      durationInFrames: Math.max(1, Math.ceil(lengthSeconds * VIDEO.fps)),
      audio: hasVoice ? 'voice.wav' : '',
      cues
    };
    if (clip) {
      props.clip = path.basename(clip);
      props.maskRegions = await this.maskRegions(s.tmpDir);
      const events = await this.clipEvents(s.tmpDir);
      if (events.length > 0) props.events = events;
    }
    if (data && Object.keys(data).length > 0) props.data = ctx.redactor.redactDeep(data);
    await writeJsonAtomic(path.join(s.tmpDir, 'props.json'), props);
  }

  /** What happened in the recorded clip, in frame pixels (core/clipEvents). Empty when the file is missing or unreadable. */
  private async clipEvents(dir: string): Promise<ClipEvent[]> {
    try {
      return normalizeEvents(await readJsonFile(path.join(dir, 'events.json')), VIDEO);
    } catch {
      return [];
    }
  }

  /** The clip's events for the builder's task text (R7.4), or the sentence that says there are none (R7.8). */
  private async eventsText(dir: string): Promise<string> {
    const events = await this.clipEvents(dir);
    if (events.length === 0) {
      return 'The clip has no usable events (events.json is missing or empty). Use one slow push in on the center of the clip and one caption.';
    }
    const lines = describeEvents(events, (t) => this.ctx.redactor.redact(t));
    return `The clip shows these events: time in seconds, then the box in frame pixels (1920 by 1080). They are also in props.events. Aim callouts and camera moves at them.\n${lines.join('\n')}`;
  }

  /** Boxes the capture refused to type into, as fractions of the frame. They are always covered. */
  private async maskRegions(dir: string): Promise<Array<{ box: [number, number, number, number]; style: 'box' }>> {
    try {
      const raw = (await readJsonFile(path.join(dir, 'events.json'))) as unknown;
      const out: Array<{ box: [number, number, number, number]; style: 'box' }> = [];
      for (const ev of eventList(raw)) {
        const b = ev.box;
        if (ev.type === 'skipped' && Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number')) {
          const [x, y, w, h] = b as [number, number, number, number];
          const r = (n: number): number => Math.round(n * 10000) / 10000;
          out.push({ box: [r(Math.max(0, x / VIDEO.width)), r(Math.max(0, y / VIDEO.height)), r(Math.min(1, w / VIDEO.width)), r(Math.min(1, h / VIDEO.height))], style: 'box' });
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------------ still, preview

  private async finishStep(s: Session): Promise<void> {
    const { ports } = this.ctx.deps;
    this.h.onPhase(s.jobId, s.scene.id, `Rendering scene ${s.scene.title}`);
    const cues = (await pathExists(path.join(s.tmpDir, 'cues.json'))) ? ((await readJsonFile(path.join(s.tmpDir, 'cues.json'))) as Cue[]) : [];
    if (cues.length > 0) await writeAtomic(path.join(s.tmpDir, 'captions.vtt'), toVtt(cues));
    try {
      await this.h.renderSem.run(async () => {
        await ports.scene.renderStill(s.tmpDir, s.signal);
        // A recorded scene shows its clip in the panel. Staged scenes and cards get a short preview.
        if (s.scene.kind !== 'record') {
          await ports.scene.renderPreview(s.tmpDir, path.join(s.tmpDir, 'preview.mp4'), s.signal, (p) =>
            this.h.onPhase(s.jobId, s.scene.id, p.label ? `Rendering scene ${s.scene.title}: ${p.label}` : `Rendering scene ${s.scene.title}`, p.percent !== undefined ? p.percent / 100 : undefined)
          );
          await writeAtomic(path.join(s.tmpDir, PREVIEW_MARKER), 'full size\n');
        }
      }, s.signal);
    } catch (err) {
      if (err instanceof PortError && err.code !== 'ABORTED') throw new SceneFailure(`Rendering failed (${err.code}): ${short(err.message, 400)}`);
      throw err;
    }
  }
}
