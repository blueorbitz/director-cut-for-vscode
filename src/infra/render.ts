import { PortError, type FinalCutManifest, type ProgressFn, type RenderPort } from '../core/ports';
import { redact } from '../core/redact';
import type { ProcessRunner } from './processRunner';
import { ErrorCollector, prepareScript } from './scriptHost';
import type { Semaphore } from './semaphore';

export interface RenderOptions {
  /** From the settings directorsCut.ffmpegPath and ffprobePath: their folders go first on PATH (scriptHost.scriptEnv). */
  ffmpegPath?: string;
  ffprobePath?: string;
  runtimeRoot: string;
  /** Workspace Trust. Nothing runs while this returns false. */
  isTrusted?: () => boolean;
  runner: ProcessRunner;
  nodePath?: string;
  renderLock?: Semaphore;
}

export class Render implements RenderPort {
  constructor(private readonly o: RenderOptions) {}

  finalCut(manifest: FinalCutManifest, signal: AbortSignal, onProgress?: ProgressFn): Promise<{ output: string }> {
    if (signal.aborted) return Promise.reject(new PortError('ABORTED', 'aborted'));
    const run = async (): Promise<{ output: string }> => {
      if (manifest.scenes.length === 0) throw new PortError('BAD_INPUT', 'The storyboard has no scenes to render.');
      const prepared = await prepareScript(this.o, 'render.mjs', manifest);
      const errors = new ErrorCollector();
      let output: string | undefined;
      try {
        const res = await this.o.runner.run({
          ...prepared.base,
          signal,
          label: 'final cut',
          onJson: (o) => {
            errors.accept(o);
            if (o.type === 'progress') {
              onProgress?.({ ...(typeof o.percent === 'number' ? { percent: o.percent } : {}), ...(typeof o.stage === 'string' ? { label: o.stage } : {}) });
            } else if (o.type === 'done' && typeof o.output === 'string') output = o.output;
          }
        });
        if (res.aborted || res.code === 130) throw new PortError('ABORTED', 'aborted');
        if (res.code === 0 && output) return { output };
        throw new PortError('RENDER_FAILED', redact((errors.message ?? (res.stderrTail || `render exited with code ${String(res.code)}`)).slice(0, 800)));
      } finally {
        await prepared.cleanup();
      }
    };
    return this.o.renderLock ? this.o.renderLock.run(signal, run) : run();
  }
}
