// Restarts the stack for a config or trust change without killing work in flight (D-7).
// Disposing the stack aborts every running build and render, so while a job is live the restart waits for it.
// Pure (no `vscode` import), so the timing is unit tested.
import type { JobServiceApi } from '../app/jobServiceApi';

/** Job statuses where the crew is working right now. Paused, review and finished jobs are idle. */
const LIVE: readonly string[] = ['understanding', 'building', 'rendering'];

/** True when some job is running (not merely interrupted by a closed window). */
export async function hasLiveWork(api: Pick<JobServiceApi, 'listJobs'>): Promise<boolean> {
  try {
    return (await api.listJobs()).jobs.some((j) => LIVE.includes(j.status) && !j.interrupted);
  } catch {
    // No running service (start-up failed): there is nothing to protect.
    return false;
  }
}

export interface DeferredRestartDeps {
  isBusy(): Promise<boolean>;
  restart(): Promise<void>;
  /** Called once when a restart starts waiting for running work to finish. */
  onDeferred?(): void;
}

export class DeferredRestart {
  private waiting = false;
  private checking = false;

  constructor(private readonly d: DeferredRestartDeps) {}

  get isWaiting(): boolean {
    return this.waiting;
  }

  /** Restarts now when idle, else remembers and restarts when the running work ends. */
  async request(): Promise<void> {
    if (await this.d.isBusy()) {
      if (!this.waiting) {
        this.waiting = true;
        this.d.onDeferred?.();
      }
      return;
    }
    this.waiting = false;
    await this.d.restart();
  }

  /** Call when a job changes state. Does the waiting restart as soon as nothing is running. */
  async recheck(): Promise<void> {
    if (!this.waiting || this.checking) return;
    this.checking = true;
    try {
      if (await this.d.isBusy()) return;
      this.waiting = false;
      await this.d.restart();
    } finally {
      this.checking = false;
    }
  }
}
