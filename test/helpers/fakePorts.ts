import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { PortError } from '../../src/core/ports';
import type {
  CheckedFrame,
  AppRunnerPort,
  AuthPort,
  CapturePort,
  CaptureRequest,
  CaptureResult,
  FinalCutManifest,
  Ports,
  ProgressFn,
  RenderPort,
  RunningApp,
  ScenePort,
  SetupPort,
  SetupReport,
  SignInHandle,
  TypeIssue,
  VoicePort,
  VoiceRequest,
  VoiceResult
} from '../../src/core/ports';

export interface PortCall {
  /** For example `capture.capture`. */
  key: string;
  args: unknown[];
}

interface Gate {
  promise: Promise<void>;
  release(): void;
}

function makeGate(): Gate {
  let release!: () => void;
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { promise, release };
}

/**
 * Scriptable fakes for every port. Records calls, writes small real files so the code under
 * test can find them, honours AbortSignal, and can fail or hold any call by key (`capture.capture`).
 */
export class FakePorts {
  readonly calls: PortCall[] = [];
  /** Keys that run right now, and the highest number that ran at the same time per key. */
  readonly active = new Map<string, number>();
  readonly maxActive = new Map<string, number>();
  private readonly failures = new Map<string, Array<Error>>();
  private readonly holds = new Map<string, Gate>();
  private readonly holdAll = new Set<string>();

  /** Results of successive typechecks. When empty, the typecheck is clean. */
  typecheckResults: TypeIssue[][] = [];
  /** What checkFrames returns. Without it the fake renders nothing, so the layout checks have nothing to say. */
  onCheckFrames?: (sceneDir: string, frames: Array<{ frame: number; jpeg?: boolean }>) => Promise<CheckedFrame[]> | CheckedFrame[];
  /** File name the fake capture writes. The real capture.mjs writes clip.webm (no ffmpeg step). */
  clipName = 'clip.mp4';
  appStarts = 0;
  appStops = 0;
  authExists = false;
  signInSaves = 0;
  /** Seconds of audio per word for the fake voice. */
  secondsPerWord = 0.4;
  setupReport: SetupReport = { items: [], ready: true };

  // ---------------------------------------------------------------- scripting

  /** Makes the next `times` calls of `key` throw `error`. */
  failNext(key: string, error: Error, times = 1): this {
    const list = this.failures.get(key) ?? [];
    for (let i = 0; i < times; i++) list.push(error);
    this.failures.set(key, list);
    return this;
  }

  /** Makes every call of `key` wait until `release(key)`, or until its signal aborts. */
  hold(key: string): void {
    this.holdAll.add(key);
    this.holds.set(key, makeGate());
  }

  release(key: string): void {
    this.holdAll.delete(key);
    this.holds.get(key)?.release();
    this.holds.delete(key);
  }

  callsOf(key: string): PortCall[] {
    return this.calls.filter((c) => c.key === key);
  }

  count(key: string): number {
    return this.callsOf(key).length;
  }

  /** Resolves when `key` has been called `n` times. */
  async waitForCalls(key: string, n = 1, timeoutMs = 20_000): Promise<void> {
    const start = Date.now();
    while (this.count(key) < n) {
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${key} x${n}`);
      await new Promise((r) => setTimeout(r, 2));
    }
  }

  private async enter<T>(key: string, args: unknown[], signal: AbortSignal | undefined, body: () => Promise<T>): Promise<T> {
    this.calls.push({ key, args });
    const n = (this.active.get(key) ?? 0) + 1;
    this.active.set(key, n);
    this.maxActive.set(key, Math.max(this.maxActive.get(key) ?? 0, n));
    try {
      if (signal?.aborted) throw new PortError('ABORTED', `${key} aborted`);
      const gate = this.holdAll.has(key) ? this.holds.get(key) : undefined;
      if (gate) {
        await new Promise<void>((resolve, reject) => {
          void gate.promise.then(resolve);
          signal?.addEventListener('abort', () => reject(new PortError('ABORTED', `${key} aborted`)), { once: true });
        });
      }
      const fail = this.failures.get(key)?.shift();
      if (fail) throw fail;
      return await body();
    } finally {
      this.active.set(key, (this.active.get(key) ?? 1) - 1);
    }
  }

  // ---------------------------------------------------------------- ports

  /** What the fake capture writes to events.json. */
  captureEvents: unknown = { events: [] };

  readonly capture: CapturePort = {
    capture: (req: CaptureRequest): Promise<CaptureResult> =>
      this.enter('capture.capture', [{ ...req, signal: undefined, onProgress: undefined }], req.signal, async () => {
        await fsp.mkdir(req.outDir, { recursive: true });
        const clip = path.join(req.outDir, this.clipName);
        const still = path.join(req.outDir, 'still.png');
        const events = path.join(req.outDir, 'events.json');
        await fsp.writeFile(clip, 'fake-clip');
        await fsp.writeFile(still, 'fake-still');
        await fsp.writeFile(events, JSON.stringify(this.captureEvents));
        req.onProgress?.({ percent: 100, label: 'captured' });
        return { clip, still, events };
      })
  };

  readonly auth: AuthPort = {
    signIn: (loginUrl: string, statePath: string): SignInHandle => {
      this.calls.push({ key: 'auth.signIn', args: [loginUrl, statePath] });
      return {
        ready: Promise.resolve(),
        save: async () => {
          this.calls.push({ key: 'auth.save', args: [] });
          this.signInSaves += 1;
          this.authExists = true;
          await fsp.mkdir(path.dirname(statePath), { recursive: true });
          await fsp.writeFile(statePath, '{"cookies":[]}');
        },
        cancel: async () => {
          this.calls.push({ key: 'auth.cancel', args: [] });
        }
      };
    },
    forget: async (statePath: string) => {
      this.calls.push({ key: 'auth.forget', args: [statePath] });
      this.authExists = false;
      await fsp.rm(statePath, { force: true });
    },
    exists: async (statePath: string) => {
      this.calls.push({ key: 'auth.exists', args: [statePath] });
      return this.authExists;
    }
  };

  readonly voice: VoicePort = {
    synthesize: (req: VoiceRequest): Promise<VoiceResult> =>
      this.enter('voice.synthesize', [{ ...req, signal: undefined }], req.signal, async () => {
        const words = req.text.split(/\s+/).filter(Boolean).length;
        const durationSeconds = Math.max(1, Math.round(words * this.secondsPerWord * 10) / 10);
        if (req.provider === 'none') return { durationSeconds };
        await fsp.mkdir(path.dirname(req.outWav), { recursive: true });
        await fsp.writeFile(req.outWav, 'fake-wav');
        return { wavPath: req.outWav, durationSeconds };
      })
  };

  readonly scene: ScenePort = {
    typecheck: (sceneDir: string, signal: AbortSignal): Promise<TypeIssue[]> =>
      this.enter('scene.typecheck', [sceneDir], signal, async () => this.typecheckResults.shift() ?? []),
    bundleAndStill: (sceneDir: string, signal: AbortSignal) =>
      this.enter('scene.bundleAndStill', [sceneDir], signal, async () => {
        await fsp.mkdir(sceneDir, { recursive: true });
        const bundle = path.join(sceneDir, 'scene.bundle.mjs');
        const still = path.join(sceneDir, 'still.png');
        await fsp.writeFile(bundle, 'export default {}');
        await fsp.writeFile(still, 'fake-still');
        return { bundle, still };
      }),
    checkFrames: (sceneDir: string, frames: Array<{ frame: number; jpeg?: boolean }>, signal: AbortSignal): Promise<CheckedFrame[]> =>
      this.enter('scene.checkFrames', [sceneDir, frames], signal, async () => (this.onCheckFrames ? this.onCheckFrames(sceneDir, frames) : [])),
    renderPreview: (sceneDir: string, outMp4: string, signal: AbortSignal, onProgress?: ProgressFn) =>
      this.enter('scene.renderPreview', [sceneDir, outMp4], signal, async () => {
        await fsp.mkdir(path.dirname(outMp4), { recursive: true });
        await fsp.writeFile(outMp4, 'fake-preview');
        onProgress?.({ percent: 100 });
        return outMp4;
      })
  };

  readonly render: RenderPort = {
    finalCut: (manifest: FinalCutManifest, signal: AbortSignal, onProgress?: ProgressFn) =>
      this.enter('render.finalCut', [manifest], signal, async () => {
        await fsp.mkdir(path.dirname(manifest.output), { recursive: true });
        await fsp.writeFile(manifest.output, 'fake-final');
        onProgress?.({ percent: 100 });
        return { output: manifest.output };
      })
  };

  readonly appRunner: AppRunnerPort = {
    start: (spec, signal): Promise<RunningApp> =>
      this.enter('appRunner.start', [spec], signal, async () => {
        this.appStarts += 1;
        let stopped = false;
        return {
          baseUrl: spec.url ?? 'http://localhost:3000',
          stop: async () => {
            if (stopped) return;
            stopped = true;
            this.appStops += 1;
            this.calls.push({ key: 'appRunner.stop', args: [] });
          }
        };
      })
  };

  readonly setup: SetupPort = {
    check: async () => {
      this.calls.push({ key: 'setup.check', args: [] });
      return this.setupReport;
    },
    installRuntime: async () => {
      this.calls.push({ key: 'setup.installRuntime', args: [] });
    },
    installPlaywright: async () => {
      this.calls.push({ key: 'setup.installPlaywright', args: [] });
    },
    installPiper: async () => {
      this.calls.push({ key: 'setup.installPiper', args: [] });
    },
    removeRuntime: async () => {
      this.calls.push({ key: 'setup.removeRuntime', args: [] });
    }
  };

  /** The object to hand to code that wants `Ports`. */
  asPorts(): Ports {
    return {
      capture: this.capture,
      auth: this.auth,
      voice: this.voice,
      scene: this.scene,
      render: this.render,
      appRunner: this.appRunner,
      setup: this.setup
    };
  }
}
