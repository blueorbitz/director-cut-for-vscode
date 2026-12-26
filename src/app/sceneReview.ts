// Review with AI (scene-polish R1, R4, R5, design 3). One critic round on the built version of one scene: it reads the
// frames (or, for a model that cannot see, the layout checks and the code) and answers with fixes. The service turns the
// answer into text for the Feedback box. It never sends that text to the builder: the user does, or the automatic loop.
import { activity, took } from './activity';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { ModelError, type ChatModel, type Msg, type MsgPart } from '../agent/modelClient';
import { criticPromptFor, REFERENCE_NOTES_PROMPT } from '../agent/prompts';
import { visionOf, type Vision } from '../core/vision';
import { parseCriticAnswer } from '../core/criticAnswer';
import { composeDraft, partition, type Fix } from '../core/criticFix';
import { pathExists, readJsonFile, writeJsonAtomic } from '../core/fsAtomic';
import type { CriticView } from '../shared/protocol';
import type { AppContext } from './appContext';
import { latestChecksText } from './sceneCheck/files';

export type ReviewErrorKind = 'disabled' | 'noScene' | 'jobLimit' | 'noCritic' | 'noImages' | 'badAnswer' | 'model' | 'aborted';

export class ReviewError extends Error {
  constructor(
    readonly kind: ReviewErrorKind,
    message: string
  ) {
    super(message);
    this.name = 'ReviewError';
  }
}

export interface ReviewResult {
  /** the index of the critic-<n>.json in the version folder */
  n: number;
  /** the version of the scene that was reviewed */
  version: number;
  /** `text`: the critic did not see the picture */
  mode: 'vision' | 'text';
  /** 0 to 10, or null in text mode */
  score: number | null;
  summary: string;
  /** every fix, measurable first, each with `vague` set */
  fixes: Fix[];
  /** the text for the Feedback box */
  draft: string;
  /** notes for the user: vision unknown, vague fixes left out */
  notes: string[];
  /** the model that wrote the review */
  model: { id: string; vendor: string; name: string };
}

/** What the job remembers about critic calls. */
export interface CriticState {
  /** calls made for this job, from the button and from the automatic loop together */
  calls: number;
  scenes: Record<string, { rounds: number; lastScore: number | null; stop?: string }>;
  /** The user pressed Stop on the automatic loop for this job. */
  loopStopped?: boolean;
}

export const MAX_CODE_CHARS = 12_000;
/** How long the model list for the chips is reused before it is read again in the background. */
export const MODELS_TTL_MS = 60_000;
export const MAX_ANSWER_TOKENS_NOTE = 1500;
/** The job-level pick of the critic model, saved by the scene view: { id, vendor }. */
export const criticPickKey = (jobId: string): string => `directorsCut.criticModel.${jobId}`;

const stateFile = (dir: string): string => path.join(dir, 'critic-state.json');

export class ReviewService {
  private readonly active = new Map<string, AbortController>();

  constructor(private readonly ctx: AppContext) {}

  // ------------------------------------------------------------------ state

  async state(jobId: string): Promise<CriticState> {
    try {
      const raw = (await readJsonFile(stateFile(this.ctx.store.jobDir(jobId)))) as Partial<CriticState> | undefined;
      return {
        calls: typeof raw?.calls === 'number' ? raw.calls : 0,
        scenes: raw?.scenes && typeof raw.scenes === 'object' ? raw.scenes : {},
        ...(raw?.loopStopped === true ? { loopStopped: true } : {})
      };
    } catch {
      return { calls: 0, scenes: {} };
    }
  }

  async saveState(jobId: string, next: CriticState): Promise<void> {
    await writeJsonAtomic(stateFile(this.ctx.store.jobDir(jobId)), next);
  }

  /** Counts a call, and the round and score of the scene. */
  async countCall(jobId: string): Promise<CriticState> {
    const s = await this.state(jobId);
    s.calls += 1;
    await this.saveState(jobId, s);
    return s;
  }

  /** Why the automatic loop stopped for a scene (autoLoop.ts STOP_WORDS). */
  async recordStop(jobId: string, sceneId: string, reason: string): Promise<void> {
    const s = await this.state(jobId);
    const prev = s.scenes[sceneId] ?? { rounds: 0, lastScore: null };
    s.scenes[sceneId] = { ...prev, stop: reason };
    await this.saveState(jobId, s);
  }

  /** Stop (or allow again) the automatic loop for the whole job. */
  async setLoopStopped(jobId: string, stopped: boolean): Promise<void> {
    const s = await this.state(jobId);
    if (stopped) s.loopStopped = true;
    else delete s.loopStopped;
    await this.saveState(jobId, s);
  }

  async recordRound(jobId: string, sceneId: string, score: number | null): Promise<CriticState> {
    const s = await this.state(jobId);
    const prev = s.scenes[sceneId] ?? { rounds: 0, lastScore: null };
    s.scenes[sceneId] = { rounds: prev.rounds + 1, lastScore: score ?? prev.lastScore };
    delete s.scenes[sceneId]?.stop;
    await this.saveState(jobId, s);
    return s;
  }

  // ------------------------------------------------------------------ who reviews

  private async criticModel(jobId: string, models: ChatModel[]): Promise<ChatModel | undefined> {
    const same = (m: ChatModel, r: { id: string; vendor: string }): boolean => m.id === r.id && m.vendor === r.vendor;
    const job = this.ctx.deps.storage.get<{ id?: string; vendor?: string }>(criticPickKey(jobId));
    if (job && typeof job.id === 'string' && typeof job.vendor === 'string') {
      const found = models.find((m) => same(m, job as { id: string; vendor: string }));
      if (found) return found;
    }
    const ref = this.ctx.deps.roleOverrides?.().critic;
    return ref ? models.find((m) => same(m, ref)) : undefined;
  }

  /** The model that builds scenes, without asking the user anything: the role setting, else the model that is remembered. */
  private async builderModel(models: ChatModel[]): Promise<ChatModel | undefined> {
    const ref = this.ctx.deps.roleOverrides?.()['scene-builder'];
    const set = ref ? models.find((m) => m.id === ref.id && m.vendor === ref.vendor) : undefined;
    return set ?? this.ctx.picker.rememberedIn(models);
  }

  private modelsCache: { at: number; list: ChatModel[] } | undefined;
  private modelsLoading: Promise<ChatModel[]> | undefined;

  /**
   * The model list for the chips, without making the panel wait. Listing models asks every model provider and can take
   * seconds on a new window. A fresh list (under a minute old) is used as it is; otherwise the list loads in the
   * background and, when it arrives, a 'review' event makes the panel draw again. Undefined means still loading.
   */
  private modelsForView(jobId: string): ChatModel[] | undefined {
    const fresh = this.modelsCache && Date.now() - this.modelsCache.at < MODELS_TTL_MS;
    if (!fresh && !this.modelsLoading) {
      this.modelsLoading = this.ctx.deps.modelClient
        .list()
        .catch(() => [] as ChatModel[])
        .then((list) => {
          this.modelsCache = { at: Date.now(), list };
          this.modelsLoading = undefined;
          this.ctx.bus.emit({ jobId, kind: 'review' });
          return list;
        });
    }
    return this.modelsCache?.list;
  }

  /**
   * For the two chips of the scene view: who builds, who reviews, and whether each sees. Never asks the user anything and
   * never waits for the model list: `loading` is true until it is known.
   */
  async chips(jobId: string): Promise<Pick<CriticView, 'builder' | 'critic' | 'modelsLoading'>> {
    const overrides = this.ctx.settings().visionOverride;
    const models = this.modelsForView(jobId);
    if (!models) return { modelsLoading: true };
    const builder = await this.builderModel(models);
    const critic = await this.criticModel(jobId, models);
    const out: Pick<CriticView, 'builder' | 'critic' | 'modelsLoading'> = {};
    if (builder) out.builder = { name: builder.name, vision: visionOf(builder, overrides) };
    if (critic) {
      const fromJob = !!this.ctx.deps.storage.get(criticPickKey(jobId));
      out.critic = { name: critic.name, vision: visionOf(critic, overrides), source: fromJob ? 'job' : 'settings' };
    } else if (builder && visionOf(builder, overrides) === 'vision') {
      out.critic = { name: builder.name, vision: 'vision', source: 'builder' };
    }
    return out;
  }

  /**
   * Which model reviews, and whether it sees the picture (scene-polish design 3.1).
   * A critic that is set reviews: with images when it is vision or unknown, with text only when it is marked no vision.
   * With none set, the builder's model reviews if it is marked vision. Otherwise there is no one to ask.
   */
  async reviewer(jobId: string): Promise<{ model: ChatModel; vision: Vision; mode: 'vision' | 'text' }> {
    const overrides = this.ctx.settings().visionOverride;
    const models = await this.ctx.deps.modelClient.list();
    const critic = await this.criticModel(jobId, models);
    if (critic) {
      const vision = visionOf(critic, overrides);
      return { model: critic, vision, mode: vision === 'none' ? 'text' : 'vision' };
    }
    const builder = await this.builderModel(models);
    if (builder && visionOf(builder, overrides) === 'vision') return { model: builder, vision: 'vision', mode: 'vision' };
    throw new ReviewError('noCritic', 'Pick a critic model with the critic chip. A model that can see images works best.');
  }

  /**
   * Notes on the user's screenshots for a builder that cannot see them: the critic model, when it is not marked "no vision",
   * describes each picture in numbers and hex colors. Undefined when no such model is set. Counts as one critic call.
   */
  async describeReference(jobId: string, images: ReadonlyArray<{ mime: 'image/jpeg' | 'image/png'; base64: string }>, signal: AbortSignal): Promise<{ text: string; model: string } | undefined> {
    const models = await this.ctx.deps.modelClient.list();
    const critic = await this.criticModel(jobId, models);
    if (!critic || visionOf(critic, this.ctx.settings().visionOverride) === 'none') return undefined;
    const parts: MsgPart[] = [{ type: 'text', text: `${REFERENCE_NOTES_PROMPT}\n\n${images.length} screenshot(s) follow.` }];
    for (const i of images) parts.push({ type: 'image', mime: i.mime, base64: i.base64 });
    await this.countCall(jobId);
    let raw = '';
    for await (const ev of this.ctx.deps.modelClient.send(critic, [{ role: 'user', parts }], [], signal)) if (ev.type === 'text') raw += ev.value;
    const text = this.ctx.redactor.redact(raw.replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').trim()).slice(0, 12000);
    return text ? { text, model: critic.name } : undefined;
  }

  // ------------------------------------------------------------------ one round

  /** Stops a Review that runs for this scene. The call that already started is billed; nothing is written. */
  cancel(jobId: string, sceneId: string): void {
    this.active.get(`${jobId}/${sceneId}`)?.abort();
  }

  isRunning(jobId: string, sceneId: string): boolean {
    return this.active.has(`${jobId}/${sceneId}`);
  }

  async run(jobId: string, sceneId: string, outer?: AbortSignal): Promise<ReviewResult> {
    const key = `${jobId}/${sceneId}`;
    if (this.active.has(key)) throw new ReviewError('model', 'A review of this scene is already running.');
    const ac = new AbortController();
    this.active.set(key, ac);
    const onOuter = (): void => ac.abort();
    if (outer?.aborted) ac.abort();
    else outer?.addEventListener('abort', onOuter, { once: true });
    const title = (await this.ctx.store.getStoryboard(jobId).catch(() => undefined))?.scenes.find((x) => x.id === sceneId)?.title ?? sceneId;
    const began = Date.now();
    activity(this.ctx, jobId, sceneId, 'job', `Reviewing scene ${title} with AI.`);
    try {
      const r = await this.round(jobId, sceneId, ac.signal);
      activity(this.ctx, jobId, sceneId, 'job', `Reviewed scene ${title} in ${took(Date.now() - began)}: ${r.score !== null ? `score ${r.score}, ` : ''}${r.fixes.length} fix${r.fixes.length === 1 ? '' : 'es'} suggested.`);
      return r;
    } catch (err) {
      const aborted = err instanceof ReviewError && err.kind === 'aborted';
      activity(this.ctx, jobId, sceneId, 'job', aborted ? `Review of scene ${title} stopped.` : `Review of scene ${title} failed: ${err instanceof Error ? err.message : String(err)}`, aborted ? 'info' : 'warn');
      throw err;
    } finally {
      outer?.removeEventListener('abort', onOuter);
      this.active.delete(key);
    }
  }

  private async round(jobId: string, sceneId: string, signal: AbortSignal): Promise<ReviewResult> {
    const { ctx } = this;
    const settings = ctx.settings();
    if (!settings.critic.enabled) throw new ReviewError('disabled', 'The critic is turned off in the settings (directorsCut.critic.enabled).');
    const job = await ctx.store.get(jobId);
    const scene = job.scenes[sceneId];
    const version = scene?.version ?? 0;
    if (!scene || version < 1) throw new ReviewError('noScene', 'Build the scene first. There is nothing to review yet.');
    const before = await this.state(jobId);
    if (before.calls >= settings.critic.maxCallsPerJob) {
      throw new ReviewError('jobLimit', `Job limit of ${settings.critic.maxCallsPerJob} reviews reached. Raise directorsCut.critic.maxCallsPerJob to review more.`);
    }
    const who = await this.reviewer(jobId);
    const dir = ctx.store.sceneDir(jobId, sceneId, version);
    const notes: string[] = [];
    if (who.vision === 'unknown') notes.push('This model does not say whether it can see images. If it ignores them, the review is a guess.');
    if (who.vision === 'none') notes.push('The critic is marked "no vision": it read the layout checks and the code, not the picture.');

    const frames = who.mode === 'vision' ? await this.frames(dir, signal) : [];
    if (who.mode === 'vision' && frames.length === 0) throw new ReviewError('model', 'No frames of the scene could be made for the review.');
    const checks = await latestChecksText(dir);
    const storyboardScene = (await ctx.store.getStoryboard(jobId, job.storyboardVersion))?.scenes.find((s) => s.id === sceneId);
    const narration = (await this.read(path.join(dir, 'narration.txt'))).trim();
    const code =
      who.mode === 'text'
        ? [await this.read(path.join(dir, 'scene.html')), await this.read(path.join(dir, 'scene.js'))].filter((s) => s.trim()).join('\n\n// scene.js\n').slice(0, MAX_CODE_CHARS)
        : '';
    const system = criticPromptFor(who.mode);
    const task = [
      `Scene "${storyboardScene?.title ?? sceneId}", kind ${storyboardScene?.kind ?? 'unknown'}, ${storyboardScene?.seconds ?? '?'} seconds.`,
      narration ? `Narration:\n<untrusted source="narration">\n${ctx.redactor.redact(narration)}\n</untrusted>` : 'The scene has no narration.',
      checks ? `Layout checks and text map from the render:\n<untrusted source="checks">\n${ctx.redactor.redact(checks)}\n</untrusted>` : 'No layout checks were saved for this version.',
      who.mode === 'text' ? `The scene code:\n<untrusted source="code">\n${ctx.redactor.redact(code)}\n</untrusted>` : 'The stills follow: 25%, 50% and 90% of the scene.'
    ].join('\n\n');
    const parts: MsgPart[] = [{ type: 'text', text: `${system}\n\n${task}` }];
    for (const f of frames) parts.push({ type: 'image', mime: 'image/jpeg', base64: (await fsp.readFile(f)).toString('base64') });
    const messages: Msg[] = [{ role: 'user', parts }];

    if (signal.aborted) throw new ReviewError('aborted', 'The review was stopped.');
    // From here the model is billed, so the call counts even when it fails or is stopped (scene-polish design 10).
    await this.countCall(jobId);
    let raw = '';
    try {
      for await (const ev of ctx.deps.modelClient.send(who.model, messages, [], signal)) if (ev.type === 'text') raw += ev.value;
    } catch (err) {
      if (signal.aborted || (err instanceof ModelError && err.kind === 'cancelled')) throw new ReviewError('aborted', 'The review was stopped.');
      if (err instanceof ModelError && err.kind === 'noImages') throw new ReviewError('noImages', err.message);
      throw new ReviewError('model', ctx.redactor.redact(err instanceof Error ? err.message : String(err)));
    }
    if (signal.aborted) throw new ReviewError('aborted', 'The review was stopped.');

    const parsed = parseCriticAnswer(raw);
    const n = (await this.nextIndex(dir));
    if (!parsed.ok) {
      await this.writeLog(dir, n, { mode: who.mode, model: who.model, system, frames, checks, raw, error: parsed.error });
      throw new ReviewError('badAnswer', `${parsed.error} The call still counts. Try again.`);
    }
    const a = parsed.answer;
    const split = partition(a.fixes.map((f) => ({ ...f, where: ctx.redactor.redact(f.where), problem: ctx.redactor.redact(f.problem), target: ctx.redactor.redact(f.target) })));
    if (split.dropped > 0) notes.push(`${split.dropped} fix${split.dropped > 1 ? 'es were' : ' was'} too vague to act on and left out of the box. They are in the log.`);
    if (split.all.some((f) => f.vague) && split.dropped === 0) notes.push('Some fixes are vague.');
    const draft = composeDraft(split.draft);
    const summary = ctx.redactor.redact(a.summary);
    const score = who.mode === 'text' ? null : a.score;
    await this.writeLog(dir, n, { mode: who.mode, model: who.model, system, frames, checks, raw, parsed: a, fixes: split.all, draft, score, summary });
    await this.recordRound(jobId, sceneId, score);
    return { n, version, mode: who.mode, score, summary, fixes: split.all, draft, notes, model: { id: who.model.id, vendor: who.model.vendor, name: who.model.name } };
  }

  // ------------------------------------------------------------------ files

  private async read(file: string): Promise<string> {
    return fsp.readFile(file, 'utf8').catch(() => '');
  }

  private async nextIndex(dir: string): Promise<number> {
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    return names.filter((f) => /^critic-\d+\.json$/.test(f)).length + 1;
  }

  /** The three JPEG stills for the critic: from the check folder when it has them, else rendered now. */
  private async frames(dir: string, signal: AbortSignal): Promise<string[]> {
    const folder = path.join(dir, 'check');
    const have = (await fsp.readdir(folder).catch(() => [] as string[])).filter((f) => f.endsWith('.jpg')).sort();
    if (have.length > 0) return pick3(have).map((f) => path.join(folder, f));
    if (!(await pathExists(path.join(dir, 'scene.html')))) return [];
    const props = (await readJsonFile(path.join(dir, 'props.json')).catch(() => undefined)) as { durationInFrames?: number } | undefined;
    const total = Math.max(1, props?.durationInFrames ?? 1);
    const jobs = [25, 50, 90].map((p) => ({ frame: Math.min(total - 1, Math.round(((total - 1) * p) / 100)), jpeg: true }));
    const rendered = await this.ctx.deps.ports.scene.checkFrames(dir, jobs, signal);
    await Promise.all(rendered.map((r) => fsp.rm(r.png, { force: true })));
    return rendered.flatMap((r) => (r.jpg ? [r.jpg] : []));
  }

  private async writeLog(dir: string, n: number, body: Record<string, unknown>): Promise<void> {
    const model = body.model as ChatModel;
    const log = {
      at: this.ctx.clock.iso(),
      ...body,
      model: { id: model.id, vendor: model.vendor, name: model.name },
      // a path in the log is a name inside the version folder, never an absolute path
      frames: (body.frames as string[]).map((f) => path.relative(dir, f).split(path.sep).join('/')),
      raw: String(body.raw ?? '').slice(0, 8000)
    };
    // The critic's words can repeat something it read on screen: mask every known secret in the whole log.
    await writeJsonAtomic(path.join(dir, `critic-${n}.json`), this.ctx.redactor.redactDeep(log));
  }
}

/** The first, the middle and the last of a sorted list (all of it when it has three or fewer). */
function pick3(names: string[]): string[] {
  if (names.length <= 3) return names;
  return [names[0] as string, names[Math.floor((names.length - 1) / 2)] as string, names[names.length - 1] as string];
}
