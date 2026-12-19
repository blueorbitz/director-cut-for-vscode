// Pure helpers that keep the jobs tree and the status bar from re-reading every job on every service event (D-14).
import { existsSync } from 'node:fs';
import type { JobEventKind, JobServiceApi, JobSummary } from '../app/jobServiceApi';

/** Event kinds that cannot change a job's row in the tree or the status bar text. */
const LIST_NEUTRAL: ReadonlySet<JobEventKind> = new Set<JobEventKind>(['progress', 'chat', 'typeIssues', 'warning', 'aiChange', 'needUrlConfirm', 'review']);

export function affectsJobList(kind: JobEventKind): boolean {
  return !LIST_NEUTRAL.has(kind);
}

/** Runs `fn` once, `ms` after the last call. Timers are injectable for tests. */
export class Debounced {
  private handle: unknown;

  constructor(
    private readonly fn: () => void,
    private readonly ms: number,
    private readonly timers: { set: (cb: () => void, ms: number) => unknown; clear: (h: unknown) => void } = {
      set: (cb, ms2) => setTimeout(cb, ms2),
      clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>)
    }
  ) {}

  call(): void {
    if (this.handle !== undefined) this.timers.clear(this.handle);
    this.handle = this.timers.set(() => {
      this.handle = undefined;
      this.fn();
    }, this.ms);
  }

  dispose(): void {
    if (this.handle !== undefined) this.timers.clear(this.handle);
    this.handle = undefined;
  }
}

export const REFRESH_DEBOUNCE_MS = 150;

/** True when the job's folder is not on disk (or the service cannot name it). Decides whether a failed state read closes the panel (D-16). */
export function jobFolderGone(api: Pick<JobServiceApi, 'jobDir'>, jobId: string): boolean {
  try {
    return !existsSync(api.jobDir(jobId));
  } catch {
    return true;
  }
}

/** True when a job has a run working on it, so restarting the service would cancel it (D-7). */
export function hasLiveJob(jobs: readonly Pick<JobSummary, 'status' | 'interrupted'>[]): boolean {
  return jobs.some((j) => !j.interrupted && (j.status === 'understanding' || j.status === 'building' || j.status === 'rendering'));
}
