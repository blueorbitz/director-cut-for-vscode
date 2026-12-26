// The automatic critic loop (scene-polish R2, design 5). Off unless directorsCut.critic.autoLoop is true. After a scene is
// built it runs one review and queues the feedback for the builder, until a limit says stop. Every stop has a named reason
// that the scene view shows. Pause is the job's own Pause: queued feedback waits for Resume.
import { jobActivity } from './activity';
import type { AppContext } from './appContext';
import { ReviewError, type CriticState, type ReviewService } from './sceneReview';

export type LoopStop = 'score' | 'noGain' | 'sceneLimit' | 'jobLimit' | 'user' | 'noCritic' | 'error' | 'noFixes';

/** A review round per scene, then stop: the scene-quality limit. */
export const MAX_ROUNDS_PER_SCENE = 2;
/** A score this high means ship it. */
export const GOOD_SCORE = 8;

export const STOP_WORDS: Record<LoopStop, string> = {
  score: 'the score reached 8',
  noGain: 'the score did not improve',
  sceneLimit: 'this scene had 2 review rounds',
  jobLimit: 'the job limit of reviews was reached',
  user: 'you pressed Stop',
  noCritic: 'no critic model is set',
  error: 'the review failed',
  noFixes: 'the critic had nothing to change'
};

/**
 * Whether one more round may start for the scene, before any call is made.
 * Returns the reason to stop, or undefined to go on.
 */
export function stopBefore(state: CriticState, sceneId: string, maxCalls: number): LoopStop | undefined {
  if (state.loopStopped) return 'user';
  if (state.calls >= maxCalls) return 'jobLimit';
  if ((state.scenes[sceneId]?.rounds ?? 0) >= MAX_ROUNDS_PER_SCENE) return 'sceneLimit';
  return undefined;
}

/** Whether the feedback of a finished round should go to the builder. `previous` is the scene's score before this round. */
export function stopAfter(score: number | null, previous: number | null, fixes: number): LoopStop | undefined {
  if (fixes === 0) return 'noFixes';
  if (score !== null && score >= GOOD_SCORE) return 'score';
  if (score !== null && previous !== null && score <= previous) return 'noGain';
  return undefined;
}

/**
 * Runs after a scene is ready. Does nothing unless the loop is on. Never throws: a failed review only records why the loop
 * stopped for the scene.
 */
export async function afterSceneBuilt(ctx: AppContext, review: ReviewService, jobId: string, sceneId: string, signal: AbortSignal): Promise<void> {
  const s = ctx.settings();
  if (!s.critic.enabled || !s.critic.autoLoop || signal.aborted) return;
  const before = await review.state(jobId);
  const early = stopBefore(before, sceneId, s.critic.maxCallsPerJob);
  if (early) {
    await review.recordStop(jobId, sceneId, early);
    jobActivity(ctx, jobId, `Automatic AI review of scene ${sceneId} skipped: ${STOP_WORDS[early]}.`);
    return;
  }
  const previous = before.scenes[sceneId]?.lastScore ?? null;
  try {
    const r = await review.run(jobId, sceneId, signal);
    const reason = stopAfter(r.score, previous, r.draft.trim() ? r.fixes.length : 0);
    if (reason) {
      await review.recordStop(jobId, sceneId, reason);
      jobActivity(ctx, jobId, `Automatic AI review of scene ${sceneId} stopped: ${STOP_WORDS[reason]}.`);
      ctx.emit(jobId, 'review', `Critic loop stopped for ${sceneId}: ${STOP_WORDS[reason]}.`);
      return;
    }
    await ctx.store.enqueue(jobId, { type: 'feedback', sceneId, text: r.draft, source: 'critic', criticLog: r.n });
    jobActivity(ctx, jobId, `The AI review sent feedback for scene ${sceneId}. It runs after the current scene.`);
    ctx.emit(jobId, 'review', `The critic sent feedback for ${sceneId} (review ${r.n}). It runs after the current scene.`);
  } catch (err) {
    if (err instanceof ReviewError && err.kind === 'aborted') return;
    const reason: LoopStop = err instanceof ReviewError ? (err.kind === 'jobLimit' ? 'jobLimit' : err.kind === 'noCritic' ? 'noCritic' : 'error') : 'error';
    jobActivity(ctx, jobId, `The automatic AI review of scene ${sceneId} stopped: ${err instanceof Error ? err.message : String(err)}`, 'warn');
    await review.recordStop(jobId, sceneId, reason).catch(() => undefined);
  }
}
