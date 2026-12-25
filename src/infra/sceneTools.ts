import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { PortError, type CheckedFrame, type ProgressFn, type ScenePort, type TypeIssue } from '../core/ports';
import { redact } from '../core/redact';
import type { ProcessRunner } from './processRunner';
import { ErrorCollector, prepareScript, resolveScript, scriptEnv } from './scriptHost';
import type { Semaphore } from './semaphore';

export interface SceneToolsOptions {
  /** From the settings directorsCut.ffmpegPath and ffprobePath: their folders go first on PATH (scriptHost.scriptEnv). */
  ffmpegPath?: string;
  ffprobePath?: string;
  runtimeRoot: string;
  /** Workspace Trust. Nothing runs while this returns false. */
  isTrusted?: () => boolean;
  runner: ProcessRunner;
  nodePath?: string;
  /** Serializes scene renders (R21.4). */
  renderLock?: Semaphore;
}

function formatIssues(errors: unknown): string {
  if (!Array.isArray(errors)) return '';
  return errors
    .slice(0, 5)
    .map((e: { file?: string; line?: number; column?: number; message?: string }) => `${e.file ?? ''}${e.line ? `:${e.line}:${e.column ?? 0}` : ''} ${e.message ?? ''}`.trim())
    .join('\n');
}

/** The preview is full size. Only the compression is a little stronger than the final cut. */
export const PREVIEW_SCALE = 1;
export const PREVIEW_CRF = 20;

export class SceneTools implements ScenePort {
  constructor(private readonly o: SceneToolsOptions) {}

  private locked<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
    return this.o.renderLock ? this.o.renderLock.run(signal, fn) : fn();
  }

  /** Runs check-scene.mjs on one scene folder. Returns its last JSON line. */
  private async runCheck(sceneDir: string, args: string[], signal: AbortSignal, label: string): Promise<{ res: { code: number | null; aborted?: boolean; stderrTail: string }; result?: Record<string, unknown>; errors: ErrorCollector }> {
    const errors = new ErrorCollector();
    const { node, scriptPath } = await resolveScript(this.o, 'check-scene.mjs');
    let result: Record<string, unknown> | undefined;
    const res = await this.o.runner.run({
      cmd: node,
      args: [scriptPath, path.resolve(sceneDir), ...args],
      env: scriptEnv(this.o),
      cwd: this.o.runtimeRoot,
      signal,
      label,
      onJson: (o) => {
        errors.accept(o);
        if (typeof o.ok === 'boolean') result = o;
      }
    });
    if (res.aborted || res.code === 130 || result?.stage === 'aborted') throw new PortError('ABORTED', 'aborted');
    return { res, ...(result ? { result } : {}), errors };
  }

  async checkScene(sceneDir: string, signal: AbortSignal): Promise<TypeIssue[]> {
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    const { res, result, errors } = await this.runCheck(sceneDir, ['--no-still'], signal, 'check-scene');
    if (result?.ok === true) return [];
    if (result && (result.stage === 'lint' || result.stage === 'input') && Array.isArray(result.errors)) {
      return (result.errors as Array<Partial<TypeIssue>>).map((e) => ({
        file: typeof e.file === 'string' && e.file ? e.file : 'scene.html',
        line: typeof e.line === 'number' ? e.line : 0,
        column: typeof e.column === 'number' ? e.column : 0,
        message: redact(String(e.message ?? ''))
      }));
    }
    const detail = formatIssues(result?.errors) || errors.message || res.stderrTail || `exit ${String(res.code)}`;
    throw new PortError('SCENE_CHECK_FAILED', redact(detail.slice(0, 800)));
  }

  async renderStill(sceneDir: string, signal: AbortSignal): Promise<{ still: string }> {
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    return this.locked(signal, async () => {
      const { res, result, errors } = await this.runCheck(sceneDir, [], signal, 'scene-still');
      if (res.code === 0 && result?.ok === true && typeof result.still === 'string') return { still: result.still };
      const stage = typeof result?.stage === 'string' ? result.stage.toUpperCase() : 'FAILED';
      const detail = formatIssues(result?.errors) || errors.message || res.stderrTail || `exit ${String(res.code)}`;
      throw new PortError(`SCENE_${stage}`, redact(detail.slice(0, 800)));
    });
  }
  async checkFrames(sceneDir: string, frames: Array<{ frame: number; jpeg?: boolean }>, signal: AbortSignal): Promise<CheckedFrame[]> {
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    return this.locked(signal, async () => {
      const spec = frames.map((f) => `${Math.max(0, Math.floor(f.frame))}${f.jpeg ? ':j' : ''}`).join(',');
      const { res, result, errors } = await this.runCheck(sceneDir, ['--frames', spec], signal, 'check-frames');
      if (res.code === 0 && result?.ok === true && Array.isArray(result.frames)) return result.frames as CheckedFrame[];
      const detail = formatIssues(result?.errors) || errors.message || res.stderrTail || `exit ${String(res.code)}`;
      throw new PortError('CHECK_FRAMES_FAILED', redact(detail.slice(0, 800)));
    });
  }

  async renderPreview(sceneDir: string, outMp4: string, signal: AbortSignal, onProgress?: ProgressFn): Promise<string> {
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    return this.locked(signal, async () => {
      await fsp.mkdir(path.dirname(outMp4), { recursive: true });
      const prepared = await prepareScript(this.o, 'preview.mjs', { sceneDir: path.resolve(sceneDir), output: path.resolve(outMp4), scale: PREVIEW_SCALE, crf: PREVIEW_CRF });
      const errors = new ErrorCollector();
      let output: string | undefined;
      try {
        const res = await this.o.runner.run({
          ...prepared.base,
          signal,
          label: 'preview',
          onJson: (o) => {
            errors.accept(o);
            if (o.type === 'progress') {
              onProgress?.({ ...(typeof o.percent === 'number' ? { percent: o.percent } : {}), ...(typeof o.stage === 'string' ? { label: o.stage } : {}) });
            } else if (o.type === 'done' && typeof o.output === 'string') output = o.output;
          }
        });
        if (res.aborted || res.code === 130) throw new PortError('ABORTED', 'aborted');
        if (res.code === 0 && output) return output;
        throw new PortError('PREVIEW_FAILED', redact((errors.message ?? (res.stderrTail || `preview exited with code ${String(res.code)}`)).slice(0, 800)));
      } finally {
        await prepared.cleanup();
      }
    });
  }
}

