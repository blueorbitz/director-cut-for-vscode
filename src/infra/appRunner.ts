import { PortError, type AppRunnerPort, type Logger, type RunningApp, type TaskHandle, type TaskHost } from '../core/ports';

export const POLL_MS = 500;
export const DEFAULT_TIMEOUT_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 5000;

type Spec = Parameters<AppRunnerPort['start']>[0];

export interface AppRunnerOptions {
  taskHost: TaskHost;
  isTrusted: () => boolean;
  log: Logger;
  fetch?: typeof fetch;
  /** Poll interval. Default 500 ms. */
  pollMs?: number;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done(): void {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

export class AppRunner implements AppRunnerPort {
  constructor(private readonly o: AppRunnerOptions) {}

  /** One request. True when the server answered with anything below 500. */
  private async probe(url: string, signal: AbortSignal): Promise<boolean> {
    const ctl = new AbortController();
    const onAbort = (): void => ctl.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await (this.o.fetch ?? fetch)(url, { method: 'GET', signal: ctl.signal, redirect: 'manual' });
      await res.body?.cancel().catch(() => undefined);
      return res.status < 500;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  async start(spec: Spec, signal: AbortSignal): Promise<RunningApp> {
    if (!this.o.isTrusted() || !this.o.taskHost.isTrusted()) {
      throw new PortError('UNTRUSTED', 'Running the app is blocked in an untrusted workspace. Trust the workspace first.');
    }
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    const readyUrl = spec.readyWhen || spec.url;
    let baseUrl = spec.url;
    if (!baseUrl && spec.readyWhen) {
      try {
        baseUrl = new URL(spec.readyWhen).origin;
      } catch {
        throw new PortError('BAD_INPUT', `Not a valid URL: ${spec.readyWhen}`);
      }
    }
    if (!readyUrl || !baseUrl) {
      throw new PortError('BAD_INPUT', 'Set run.url (or run.readyWhen) in director-cut.yaml so the app can be checked.');
    }
    try {
      new URL(readyUrl);
      new URL(baseUrl);
    } catch {
      throw new PortError('BAD_INPUT', `Not a valid URL: ${readyUrl}`);
    }

    if (spec.mode === 'url') {
      if (!(await this.probe(readyUrl, signal))) {
        if (signal.aborted) throw new PortError('ABORTED', 'aborted');
        throw new PortError('APP_NOT_READY', `Nothing answered at ${readyUrl}. Start the app, then try again.`);
      }
      return { baseUrl, stop: () => Promise.resolve() };
    }

    let handle: TaskHandle;
    if (spec.mode === 'task') {
      if (!spec.task) throw new PortError('BAD_INPUT', 'run.task is empty. Name a task from tasks.json.');
      this.o.log.info(`Starting task "${spec.task}"`);
      handle = await this.o.taskHost.runTask(spec.task);
    } else {
      if (!spec.launch) throw new PortError('BAD_INPUT', 'run.launch is empty. Name a configuration from launch.json.');
      this.o.log.info(`Starting launch configuration "${spec.launch}"`);
      handle = await this.o.taskHost.startLaunch(spec.launch);
    }

    let stopped = false;
    const stop = async (): Promise<void> => {
      if (stopped) return;
      stopped = true;
      await handle.stop();
    };

    const timeoutMs = (spec.timeoutSeconds && spec.timeoutSeconds > 0 ? spec.timeoutSeconds : DEFAULT_TIMEOUT_SECONDS) * 1000;
    const deadline = Date.now() + timeoutMs;
    try {
      for (;;) {
        if (signal.aborted) throw new PortError('ABORTED', 'aborted');
        if (await this.probe(readyUrl, signal)) return { baseUrl, stop };
        if (Date.now() >= deadline) {
          throw new PortError('APP_NOT_READY', `The app did not answer at ${readyUrl} within ${Math.round(timeoutMs / 1000)} s.`);
        }
        await sleep(Math.min(this.o.pollMs ?? POLL_MS, Math.max(0, deadline - Date.now())), signal);
      }
    } catch (err) {
      await stop().catch((e: unknown) => this.o.log.warn(`stop failed: ${e instanceof Error ? e.message : String(e)}`));
      throw err;
    }
  }
}
