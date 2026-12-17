import { promises as fsp } from 'node:fs';
import { PortError, type CapturePort, type CaptureRequest, type CaptureResult } from '../core/ports';
import { redact } from '../core/redact';
import type { ProcessRunner } from './processRunner';
import type { Semaphore } from './semaphore';
import { ErrorCollector, prepareScript } from './scriptHost';

export interface CaptureOptions {
  runtimeRoot: string;
  /** Workspace Trust. Nothing runs while this returns false. */
  isTrusted?: () => boolean;
  runner: ProcessRunner;
  nodePath?: string;
  /** Mask selectors from the config, added to the request's. */
  masks?: string[];
  /** Serializes browser recordings (R21.4). */
  browserLock?: Semaphore;
}

const KNOWN_CODES = new Set(['BAD_INPUT', 'BAD_STEP', 'STEP_FAILED', 'AUTH_STATE_MISSING', 'SECRET_FIELD_REFUSED', 'LOGIN_REQUIRED', 'ABORTED', 'CAPTURE_FAILED']);

export class Capture implements CapturePort {
  constructor(private readonly o: CaptureOptions) {}

  capture(req: CaptureRequest): Promise<CaptureResult> {
    if (req.signal.aborted) return Promise.reject(new PortError('ABORTED', 'aborted'));
    return this.o.browserLock ? this.o.browserLock.run(req.signal, () => this.record(req)) : this.record(req);
  }

  private async record(req: CaptureRequest): Promise<CaptureResult> {
    await fsp.mkdir(req.outDir, { recursive: true });
    const masks = [...(this.o.masks ?? []), ...(req.masks ?? [])];
    const input = {
      url: req.url,
      outDir: req.outDir,
      steps: req.steps,
      viewport: req.viewport,
      ...(req.authStatePath ? { authState: req.authStatePath } : {}),
      ...(masks.length ? { masks } : {})
    };
    const prepared = await prepareScript(this.o, 'capture.mjs', input);
    const errors = new ErrorCollector();
    let done: Record<string, unknown> | undefined;
    try {
      const res = await this.o.runner.run({
        ...prepared.base,
        signal: req.signal,
        label: `capture ${req.sceneId}`,
        onJson: (o) => {
          errors.accept(o);
          if (o.type === 'progress') {
            req.onProgress?.({
              ...(typeof o.percent === 'number' ? { percent: o.percent } : {}),
              ...(typeof o.stage === 'string' ? { label: o.stage } : {})
            });
          } else if (o.type === 'done') {
            done = o;
          }
        }
      });
      if (res.aborted || res.code === 130) throw new PortError('ABORTED', 'aborted');
      if (res.code === 42 || errors.code === 'LOGIN_REQUIRED') {
        throw new PortError('LOGIN_REQUIRED', errors.message ?? 'The app asked for a login. Sign in, then try again.');
      }
      if (res.code === 0 && done && typeof done.clip === 'string' && typeof done.still === 'string' && typeof done.events === 'string') {
        return { clip: done.clip, still: done.still, events: done.events };
      }
      const code = errors.code && KNOWN_CODES.has(errors.code) ? errors.code : 'CAPTURE_FAILED';
      const message = errors.message ?? (res.stderrTail || `capture exited with code ${String(res.code)}`);
      throw new PortError(code, redact(message.slice(0, 600)));
    } finally {
      await prepared.cleanup();
    }
  }
}

