// The understanding phase (T5.11) and AI storyboard edits.
//   analyze (no model) -> role director -> save_storyboard -> storyboard_review
// A failure leaves the job in `failed` with a message the user can read, or waits for the user to allow a URL.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { ChatModel } from '../agent/modelClient';
import { ModelError } from '../agent/modelClient';
import { analyzeProject } from '../agent/tools/analyzeProject';
import { resolveWorkspacePath, type AgentEvent } from '../agent/tools/env';
import { writeJsonAtomic } from '../core/fsAtomic';
import { classifyUrl } from '../core/urlSafety';
import type { Request } from '../core/schemas';
import { jobActivity, took } from './activity';
import { describeModelError, runRole, trustedRunUrls, type AppContext } from './appContext';
import { readGitRange, type GitRunner } from './gitRange';
import { projectRefNames } from './references';

/** The names of the reference images the user added for the whole video, so the director can say which scenes use which. Names only: it never sees the pictures. */
export async function refNamesNote(ctx: AppContext, jobId: string): Promise<string> {
  const names = await projectRefNames(ctx.store, jobId).catch(() => [] as string[]);
  if (names.length === 0) return '';
  return `The user added ${names.length} reference image(s) of the real product for the whole video: ${names.join(', ')}. You cannot see them. Where a scene should match one, say so in that scene's notes. The scene builder gets them.`;
}

export type UnderstandOutcome = 'storyboard' | 'needsUrl' | 'failed' | 'cancelled' | 'skipped';

const PENDING_URL = 'pending-url.json';
/** Reads the director may make before it must save. The step limit is 25, so this leaves room to write and fix the storyboard. */
export const DIRECTOR_READ_BUDGET = 14;

export async function readPendingUrl(ctx: AppContext, jobId: string): Promise<string | undefined> {
  try {
    const v = JSON.parse(await fsp.readFile(path.join(ctx.store.jobDir(jobId), PENDING_URL), 'utf8')) as { url?: unknown };
    return typeof v.url === 'string' ? v.url : undefined;
  } catch {
    return undefined;
  }
}

export async function setPendingUrl(ctx: AppContext, jobId: string, url: string): Promise<void> {
  await writeJsonAtomic(path.join(ctx.store.jobDir(jobId), PENDING_URL), { url });
}

export async function clearPendingUrl(ctx: AppContext, jobId: string): Promise<void> {
  await fsp.rm(path.join(ctx.store.jobDir(jobId), PENDING_URL), { force: true });
}

/** Moves the job to `failed` with a readable message. Never throws. */
export async function failJob(ctx: AppContext, jobId: string, message: string): Promise<void> {
  const text = ctx.redactor.redact(message);
  try {
    const s = await ctx.store.get(jobId);
    if (s.status === 'understanding' || s.status === 'building' || s.status === 'rendering') await ctx.store.transition(jobId, 'failed', 'orchestrator', { error: text });
  } catch (err) {
    jobActivity(ctx, jobId, `Could not mark the job as failed: ${(err as Error).message}`, 'error');
  }
  jobActivity(ctx, jobId, `Stopped: ${text}`, 'error');
  ctx.emit(jobId, 'error', text);
}

export interface UnderstandOptions {
  model?: ChatModel;
  gitRunner?: GitRunner;
}

/** True when the brief points at a URL the user has not allowed yet. */
export function needsThirdPartyConfirmation(url: string, allowedHosts: readonly string[], ownUrl?: string): boolean {
  const c = classifyUrl(url, trustedRunUrls([ownUrl]));
  return c.needsConfirmation && !allowedHosts.includes(c.host);
}

async function analyze(ctx: AppContext, jobId: string, signal: AbortSignal, gitRunner?: GitRunner): Promise<string> {
  const state = await ctx.store.get(jobId);
  const src = state.brief.source;
  const jobDir = ctx.store.jobDir(jobId);
  if (src.type === 'url') return `The source is the URL ${src.value}. Use explore_url.`;
  if (src.type === 'none') return 'There is no source. Plan from the brief text alone, with faux scenes.';
  const abs = resolveWorkspacePath(ctx.toolEnv, src.type === 'folder' ? src.value : '.');
  let range;
  if (src.type === 'gitRange') {
    range = await readGitRange(ctx.deps.workspaceRoot, src.range ?? src.value, gitRunner, signal);
    await writeJsonAtomic(path.join(jobDir, 'git-range.json'), range);
  }
  const analysis = await analyzeProject(abs, range);
  await writeJsonAtomic(path.join(jobDir, 'analysis.json'), ctx.redactor.redactDeep(analysis));
  const found = `${analysis.pages.length} pages, ${analysis.routes.length} routes`;
  return `A local scan found ${found}${analysis.devServer.url ? ` and a dev server at ${analysis.devServer.url}` : ''}. Call analyze_project to read it.`;
}

/**
 * Runs the first storyboard. The job must be in `understanding`. Returns what happened; it
 * never throws for a model or source problem, it marks the job failed with a message.
 */
export async function runUnderstanding(ctx: AppContext, jobId: string, signal: AbortSignal, opts: UnderstandOptions = {}): Promise<UnderstandOutcome> {
  const before = await ctx.store.get(jobId);
  if (before.status !== 'understanding') return 'skipped';
  await clearPendingUrl(ctx, jobId);
  let pendingUrl: string | undefined;
  const listener = (e: AgentEvent): void => {
    if (e.jobId === jobId && e.kind === 'needUrlConfirm' && e.url) pendingUrl = e.url;
  };
  ctx.agentEvents.push(listener);
  try {
    let scanNote: string;
    try {
      scanNote = await analyze(ctx, jobId, signal, opts.gitRunner);
    } catch (err) {
      if (signal.aborted) return 'cancelled';
      await failJob(ctx, jobId, `Could not read the source: ${(err as Error).message}`);
      return 'failed';
    }
    const b = before.brief;
    const task = [
      'Create the first storyboard for this job.',
      `Call get_job for the brief (target ${b.lengthSeconds} seconds, look ${b.look}${b.audience ? `, audience: ${b.audience}` : ''}${b.tone ? `, tone: ${b.tone}` : ''}).`,
      scanNote,
      await refNamesNote(ctx, jobId),
      'Finish by calling save_storyboard. Do not write scene code.'
    ].join('\n');
    let said = '';
    const began = Date.now();
    jobActivity(ctx, jobId, 'Writing the storyboard.');
    try {
      const result = await runRole(ctx, {
        role: 'director',
        task,
        jobId,
        signal,
        label: 'Writing the storyboard',
        ...(opts.model ? { model: opts.model } : {}),
        // Everything it said, not only the last answer: after a nudge the reason it gave first would be lost.
        onText: (t) => {
          if (said.length < 2000) said += t;
        },
        // A model that keeps reading the project runs out of steps before it saves (seen with 26 reads in 25 steps).
        readBudget: DIRECTOR_READ_BUDGET,
        mustFinish: {
          done: async () => !!pendingUrl || (await ctx.store.get(jobId)).status !== 'understanding',
          nudge: 'You have not saved the storyboard yet. Stop reading files. Call save_storyboard now with what you know.',
          nudges: 2
        }
      });
      const after = await ctx.store.get(jobId);
      if (after.status === 'storyboard_review') {
        jobActivity(ctx, jobId, `Wrote the storyboard in ${took(Date.now() - began)}.`);
        return 'storyboard';
      }
      if (pendingUrl) {
        await setPendingUrl(ctx, jobId, pendingUrl);
        return 'needsUrl';
      }
      const spoken = (said.trim() || result.text.trim()).replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
      await failJob(ctx, jobId, `The director did not save a storyboard.${spoken ? ` It said: ${spoken}` : ''}${result.status === 'maxSteps' ? ' It ran out of steps.' : ''}`);
      return 'failed';
    } catch (err) {
      if (signal.aborted || (err instanceof ModelError && err.kind === 'cancelled')) return 'cancelled';
      if (pendingUrl) {
        await setPendingUrl(ctx, jobId, pendingUrl);
        return 'needsUrl';
      }
      await failJob(ctx, jobId, describeModelError(err));
      return 'failed';
    }
  } finally {
    const i = ctx.agentEvents.indexOf(listener);
    if (i >= 0) ctx.agentEvents.splice(i, 1);
  }
}

/**
 * Applies an `ai` request: the director edits the storyboard with edit_storyboard.
 * Throws on a model error, so the caller decides whether to pause or report.
 * Returns the director's reply.
 */
export async function runAiRequest(ctx: AppContext, jobId: string, req: Request, signal: AbortSignal, model?: ChatModel): Promise<string> {
  const state = await ctx.store.get(jobId);
  const task = [
    'Apply this change to the storyboard.',
    req.sceneId ? `It is about scene ${req.sceneId}.` : '',
    `Request: ${req.text}`,
    `The storyboard is at version ${state.storyboardVersion}. Call get_job, then edit_storyboard with ops that change only what was asked. Reply with what changed.`,
    await refNamesNote(ctx, jobId)
  ]
    .filter(Boolean)
    .join('\n');
  const began = Date.now();
  jobActivity(ctx, jobId, `Editing the storyboard: ${req.text.replace(/\s+/g, ' ').slice(0, 120)}`);
  const result = await runRole(ctx, { role: 'director', task, jobId, signal, label: 'Editing the storyboard', ...(model ? { model } : {}) });
  jobActivity(ctx, jobId, `Edited the storyboard in ${took(Date.now() - began)}.`);
  // Say what happened: the change lands on the Storyboard step, a reply alone goes to the chat.
  const after = await ctx.store.get(jobId);
  const said = result.text.trim().replace(/\s+/g, ' ').slice(0, 240);
  if (after.storyboardVersion > state.storyboardVersion) {
    ctx.emit(jobId, 'notice', `The AI changed the storyboard (version ${after.storyboardVersion}). Keep or Undo it on the Storyboard step.`);
  } else {
    ctx.emit(jobId, 'warning', `The AI did not change the storyboard.${said ? ` It said: ${said}` : ' Try saying exactly what to change.'}`);
  }
  return result.text;
}
