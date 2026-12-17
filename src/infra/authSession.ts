import { promises as fsp } from 'node:fs';
import { PortError, type AuthPort, type SignInHandle } from '../core/ports';
import { redact } from '../core/redact';
import type { ProcessRunner, RunningProcess } from './processRunner';
import { ErrorCollector, prepareScript } from './scriptHost';

export interface AuthOptions {
  runtimeRoot: string;
  runner: ProcessRunner;
  nodePath?: string;
  /** Workspace Trust. When it returns false, sign-in is refused. */
  isTrusted?: () => boolean;
  /** How long cancel waits for the browser to close before the tree is killed. Default 5000. */
  cancelGraceMs?: number;
}

export class AuthSession implements AuthPort {
  constructor(private readonly o: AuthOptions) {}

  signIn(loginUrl: string, statePath: string): SignInHandle {
    if (this.o.isTrusted && !this.o.isTrusted()) throw new PortError('UNTRUSTED', 'Signing in is blocked in an untrusted workspace. Trust the workspace first.');
    const errors = new ErrorCollector();
    let proc: RunningProcess | undefined;
    let outcome: 'saved' | 'cancelled' | undefined;
    let cancelled = false;
    let cleanup: (() => Promise<void>) | undefined;
    let readyResolve!: () => void;
    let readyReject!: (e: unknown) => void;
    const ready = new Promise<void>((res, rej) => {
      readyResolve = res;
      readyReject = rej;
    });
    ready.catch(() => undefined);
    let isReady = false;

    const finished = (async (): Promise<number | null> => {
      try {
        const prepared = await prepareScript(this.o, 'auth.mjs', { loginUrl, statePath, viewport: { width: 1280, height: 800 } });
        cleanup = prepared.cleanup;
        // cancel() may have been called while the script was being prepared: never start the browser then.
        if (cancelled) return null;
        proc = this.o.runner.start({
          ...prepared.base,
          label: 'auth',
          onJson: (obj) => {
            errors.accept(obj);
            if (obj.type === 'ready') {
              isReady = true;
              readyResolve();
            } else if (obj.type === 'saved') outcome = 'saved';
            else if (obj.type === 'cancelled') outcome = 'cancelled';
          }
        });
        const res = await proc.done;
        return res.code;
      } catch (err) {
        readyReject(err);
        throw err;
      } finally {
        await cleanup?.();
      }
    })();
    finished.catch(() => undefined);
    void finished.then((code) => {
      if (!isReady) {
        if (cancelled) readyReject(new PortError('SIGNIN_CANCELLED', 'Sign-in was cancelled.'));
        else readyReject(new PortError('SIGNIN_FAILED', redact(errors.message ?? `The sign-in browser closed before it was ready (exit ${String(code)}).`)));
      }
    }, () => undefined);

    const waitExit = async (): Promise<number | null> => finished;

    return {
      ready,
      save: async () => {
        await ready;
        proc?.writeLine(JSON.stringify({ cmd: 'save' }));
        const code = await waitExit();
        if (code === 0 && outcome === 'saved') return;
        if (code === 3 || outcome === 'cancelled') throw new PortError('SIGNIN_CANCELLED', 'The sign-in browser was closed before the session was saved.');
        throw new PortError('SIGNIN_FAILED', redact(errors.message ?? `Saving the session failed (exit ${String(code)}).`));
      },
      cancel: async () => {
        cancelled = true;
        if (!proc) {
          // The browser has not started yet; the sign-in promise sees the flag and ends without starting it.
          await waitExit().catch(() => undefined);
          return;
        }
        proc.writeLine(JSON.stringify({ cmd: 'cancel' }));
        const timer = setTimeout(() => void proc?.kill(), this.o.cancelGraceMs ?? 5000);
        try {
          await waitExit();
        } finally {
          clearTimeout(timer);
        }
      }
    };
  }

  /** Deletes the one session file. Never a folder, never a file that is not a .json state file. */
  async forget(statePath: string): Promise<void> {
    if (!/\.json$/i.test(statePath)) throw new PortError('REFUSED', 'Only a .json session file can be forgotten.');
    let st;
    try {
      st = await fsp.lstat(statePath);
    } catch {
      return;
    }
    if (st.isDirectory()) throw new PortError('REFUSED', 'The session path is a folder. Nothing was deleted.');
    await fsp.unlink(statePath);
  }

  async exists(statePath: string): Promise<boolean> {
    try {
      return (await fsp.stat(statePath)).isFile();
    } catch {
      return false;
    }
  }
}
