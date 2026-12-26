// Builds the JobView the panel shows (src/shared/protocol.ts). Everything here is derived from files
// and the store: no polling, no hidden state. File URIs are set only when the file exists.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { pathExists, readJsonFile } from '../core/fsAtomic';
import type { JobState, Scene, StepName, Storyboard } from '../core/schemas';
import { diffScenes, estimate } from '../core/storyboardOps';
import type {
  AiChangeView,
  CriticView,
  JobView,
  OutputFileView,
  ReviewView,
  RefView,
  RunView,
  SceneView,
  StepState
} from '../shared/protocol';
import type { UriMapper } from './jobServiceApi';
import type { AppContext } from './appContext';
import { readPendingUrl } from './director';
import type { OrchRunView } from './orchestrator';
import { AI_CHANGE_FILE, type AiChangeMarker } from '../agent/tools/storyboardTools';
import { findClip, OUT_FILES, oldFormatScenes } from './finalCut';
import { FEEDBACK_NOTE_FILE, type FeedbackNote } from './sceneBuild';
import { projectRefsDir, readRefIndex, sceneRefsDir } from './references';

const STEP_ORDER: readonly StepName[] = ['brief', 'storyboard', 'scenes', 'final'];

export interface ViewInputs {
  /** Live work the service itself runs: first storyboard or an AI edit. */
  serviceBusy: boolean;
  orch: OrchRunView;
  /** Versions the user picked to look at, by scene id (JobService.selectSceneVersion). */
  selected?: ReadonlyMap<string, number>;
  /** Review with AI per scene: running, a draft waiting, or failed. */
  reviews?: ReadonlyMap<string, ReviewView>;
  /** Who builds, who reviews, and the call count of the job. */
  critic?: CriticView;
}

async function listVersions(root: string): Promise<number[]> {
  try {
    return (await fsp.readdir(root))
      .map((n) => /^v(\d+)$/.exec(n)?.[1])
      .filter((n): n is string => !!n)
      .map(Number)
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

export async function readAiChange(ctx: AppContext, jobId: string): Promise<AiChangeMarker | undefined> {
  try {
    const v = JSON.parse(await fsp.readFile(path.join(ctx.store.jobDir(jobId), AI_CHANGE_FILE), 'utf8')) as Partial<AiChangeMarker>;
    return typeof v.fromVersion === 'number' && typeof v.toVersion === 'number' ? { fromVersion: v.fromVersion, toVersion: v.toVersion } : undefined;
  } catch {
    return undefined;
  }
}

async function pendingAiChange(ctx: AppContext, state: JobState): Promise<AiChangeView | undefined> {
  const marker = await readAiChange(ctx, state.id);
  if (!marker || marker.toVersion !== state.storyboardVersion) return undefined;
  const [from, to] = await Promise.all([ctx.store.getStoryboard(state.id, marker.fromVersion), ctx.store.getStoryboard(state.id, marker.toVersion)]);
  if (!from || !to) return undefined;
  const d = diffScenes(from.scenes, to.scenes);
  return { fromVersion: marker.fromVersion, toVersion: marker.toVersion, summary: to.summary, added: d.added, removed: d.removed, changed: d.changed };
}

/** Highest step the job has reached. The user may open any step up to it. */
export function reachedStep(state: JobState, allAccepted: boolean): StepName {
  switch (state.status) {
    case 'rendering':
    case 'done':
      return 'final';
    case 'building':
    case 'paused':
    case 'scenes_review':
      return allAccepted && state.status === 'scenes_review' ? 'final' : 'scenes';
    case 'storyboard_review':
      return Object.values(state.scenes).some((s) => s.version > 0) ? 'scenes' : 'storyboard';
    default: {
      const built = Object.values(state.scenes).some((s) => s.version > 0);
      return built ? 'scenes' : state.storyboardVersion > 0 ? 'storyboard' : 'brief';
    }
  }
}

export async function buildJobView(ctx: AppContext, id: string, uris: UriMapper, inputs: ViewInputs): Promise<JobView> {
  const store = ctx.store;
  const state = await store.get(id);
  const sb: Storyboard | undefined = state.storyboardVersion > 0 ? await store.getStoryboard(id) : undefined;
  const sceneList: Scene[] = sb?.scenes ?? [];
  const uri = async (abs: string): Promise<string | undefined> => ((await pathExists(abs)) ? uris.toWebviewUri(abs) : undefined);

  // Reference images the user added (storyboard step). Names that are not on disk are left out.
  const refIndex = await readRefIndex(store, id);
  const refViews = async (dir: string, names: string[]): Promise<RefView[]> => {
    const out: RefView[] = [];
    for (const name of names) {
      const u = await uri(path.join(dir, name));
      if (u) out.push({ name, uri: u });
    }
    return out;
  };
  const projectRefs = await refViews(projectRefsDir(store, id), refIndex.project);
  const builder = inputs.critic?.builder;
  const describer = inputs.critic?.critic;

  const scenes: SceneView[] = [];
  for (const sc of sceneList) {
    const st = state.scenes[sc.id];
    const version = st?.version ?? 0;
    const view: SceneView = {
      id: sc.id,
      title: sc.title,
      kind: sc.kind,
      seconds: sc.seconds,
      narration: sc.narration,
      status: st?.status ?? 'pending',
      version,
      versions: await listVersions(store.sceneRoot(id, sc.id))
    };
    if (sc.roadmap) view.roadmap = true;
    const ownRefs = await refViews(sceneRefsDir(store, id, sc.id), refIndex.scenes[sc.id] ?? []);
    if (ownRefs.length) view.refs = ownRefs;
    if (ownRefs.length + projectRefs.length > 0) {
      // Same rule as the builder (sceneBuild.seeingContext): a builder labelled Vision gets the pictures, any other gets notes.
      const how = inputs.critic?.modelsLoading ? undefined : builder?.vision === 'vision' ? 'images' : describer && describer.vision !== 'none' ? 'notes' : 'unread';
      view.refsUsed = { scene: ownRefs.length, project: projectRefs.length, ...(how ? { how } : {}), ...(how === 'notes' && describer ? { by: describer.name } : {}) };
    }
    const waiting = state.requests.find((r) => r.sceneId === sc.id && (r.type === 'feedback' || r.type === 'rebuild' || r.type === 'narration'));
    if (waiting) view.queued = waiting.type as 'feedback' | 'rebuild' | 'narration';
    if (waiting?.source === 'critic') view.queuedByCritic = true;
    // Every feedback still waiting for this scene, in order, so the user sees what they sent (and its screenshots).
    const queuedFb: NonNullable<SceneView['queuedFeedback']> = [];
    for (const r of state.requests) {
      if (r.sceneId !== sc.id || r.type !== 'feedback') continue;
      const imageUris = (await Promise.all((r.images ?? []).map((f) => uri(path.join(store.sceneRoot(id, sc.id), f))))).filter((u): u is string => !!u);
      queuedFb.push({ text: r.text, ...(imageUris.length ? { imageUris } : {}), ...(r.source === 'critic' ? { byCritic: true } : {}) });
    }
    if (queuedFb.length) view.queuedFeedback = queuedFb;
    if (st?.acceptedVersion) view.acceptedVersion = st.acceptedVersion;
    if (st?.error) view.error = st.error;
    const picked = inputs.selected?.get(sc.id);
    const shown = picked !== undefined && picked !== version && view.versions.includes(picked) ? picked : version;
    if (shown !== version) view.selectedVersion = shown;
    if (shown > 0) {
      const dir = store.sceneDir(id, sc.id, shown);
      const preview = sc.kind === 'record' ? ((await uri((await findClip(dir)) ?? path.join(dir, 'clip.mp4'))) ?? (await uri(path.join(dir, 'preview.mp4')))) : await uri(path.join(dir, 'preview.mp4'));
      const still = await uri(path.join(dir, 'still.png'));
      const captions = await uri(path.join(dir, 'captions.vtt'));
      const audio = await uri(path.join(dir, 'voice.wav'));
      if (preview) view.previewUri = preview;
      if (still) view.stillUri = still;
      if (captions) view.captionsUri = captions;
      if (audio) view.audioUri = audio;
    }
    if (inputs.orch.sceneId === sc.id && inputs.orch.live) view.active = true;
    const review = inputs.reviews?.get(sc.id);
    if (review) view.review = review;
    if (shown > 0) {
      const logs = (await fsp.readdir(store.sceneDir(id, sc.id, shown)).catch(() => [] as string[]))
        .map((n) => /^critic-(\d+)\.json$/.exec(n)?.[1])
        .filter((n): n is string => !!n)
        .map(Number)
        .sort((a, b) => a - b);
      if (logs.length) view.criticLogs = logs;
      const note = (await readJsonFile(path.join(store.sceneDir(id, sc.id, shown), FEEDBACK_NOTE_FILE)).catch(() => undefined)) as Partial<FeedbackNote> | undefined;
      if (note && typeof note.feedback === 'string' && note.feedback) {
        const imageUris = (
          await Promise.all((Array.isArray(note.images) ? note.images : []).filter((f) => typeof f === 'string' && /^[\w.-]+$/.test(f)).map((f) => uri(path.join(store.sceneRoot(id, sc.id), 'refs', f))))
        ).filter((u): u is string => !!u);
        const changes = Array.isArray(note.changes) ? note.changes.filter((c): c is string => typeof c === 'string') : [];
        view.builtFrom = {
          version: shown,
          text: note.feedback,
          ...(imageUris.length ? { imageUris } : {}),
          ...(note.byCritic ? { byCritic: true } : {}),
          ...(changes.length ? { changes } : {})
        };
      }
    }
    scenes.push(view);
  }

  const allAccepted = sceneList.length > 0 && sceneList.every((s) => state.scenes[s.id]?.status === 'accepted');
  const oldScenes = sb ? await oldFormatScenes(store, id, state, sb) : [];
  const owner = store.ownerStatus(state);
  const live = inputs.orch.live || inputs.serviceBusy;
  const pendingUrl = inputs.orch.needsUrlConfirm ?? (state.status === 'awaiting_confirmation' || state.status === 'understanding' ? await readPendingUrl(ctx, id) : undefined);
  const run: RunView = {
    live,
    paused: inputs.orch.paused || state.status === 'paused',
    interrupted: !live && store.isInterrupted(state) && owner !== 'live',
    ...(inputs.orch.sceneId ? { sceneId: inputs.orch.sceneId } : {}),
    ...(inputs.orch.label ? { label: inputs.orch.label } : {}),
    ...(inputs.orch.progress !== undefined ? { progress: inputs.orch.progress } : {}),
    ...(inputs.orch.needsSignIn ? { needsSignIn: true } : {}),
    ...(inputs.orch.keepGoing ? { keepGoing: true } : {}),
    ...(inputs.orch.holdMessage ? { holdReason: ctx.redactor.redact(inputs.orch.holdMessage) } : {}),
    ...(pendingUrl ? { needsUrlConfirm: pendingUrl } : {})
  };

  const output: OutputFileView[] = [];
  if (state.status === 'done' || state.status === 'scenes_review' || state.status === 'rendering') {
    for (const name of OUT_FILES) {
      const abs = path.join(store.outDir(id), name);
      const st = await fsp.stat(abs).catch(() => undefined);
      if (st?.isFile()) output.push({ name, uri: uris.toWebviewUri(abs), bytes: st.size });
    }
  }

  const reached = STEP_ORDER.indexOf(reachedStep(state, allAccepted));
  const step: StepName = STEP_ORDER.indexOf(state.lastStep) > reached ? (STEP_ORDER[reached] as StepName) : state.lastStep;
  const steps = Object.fromEntries(
    STEP_ORDER.map((s, i): [StepName, StepState] => [s, s === step ? 'current' : i <= reached ? 'reached' : 'locked'])
  ) as Record<StepName, StepState>;

  const versions = await store.listStoryboards(id);
  const view: JobView = {
    id,
    title: state.title,
    status: state.status,
    step,
    steps,
    brief: state.brief,
    versions,
    run,
    output,
    canConfirm: state.status === 'storyboard_review' && !!sb && sceneList.length > 0 && !live && state.requests.length === 0,
    canStartBuilding: state.status === 'building' && !live,
    canMakeFinalCut: state.status === 'scenes_review' && allAccepted && !live && oldScenes.length === 0,
    storyboardLocked: state.status === 'rendering',
    requestsPending: state.requests.length,
    aiRequestsPending: state.requests.filter((r) => r.type === 'ai').length
  };
  if (oldScenes.length > 0) view.oldScenes = oldScenes;
  if (projectRefs.length) view.refs = projectRefs;
  if (sb) {
    view.storyboard = {
      version: sb.version,
      by: sb.by,
      at: sb.at,
      summary: sb.summary,
      scenes,
      totalSeconds: sceneList.reduce((a, s) => a + s.seconds, 0),
      estimate: estimate(sceneList)
    };
  }
  const ai = await pendingAiChange(ctx, state);
  if (ai) view.pendingAiChange = ai;
  if (inputs.critic) view.critic = inputs.critic;
  if (state.error) view.error = state.error;
  return view;
}
