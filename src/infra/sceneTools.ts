import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { resolveInside } from '../core/paths';
import { PortError, type CheckedFrame, type ProgressFn, type ScenePort, type TypeIssue } from '../core/ports';
import { redact } from '../core/redact';
import type { ProcessRunner } from './processRunner';
import { ErrorCollector, prepareScript, resolveScript } from './scriptHost';
import { browsersDir, resolveNode, tmpDir } from './runtimePaths';
import type { Semaphore } from './semaphore';

export interface SceneToolsOptions {
  runtimeRoot: string;
  /** Workspace Trust. Nothing runs while this returns false. */
  isTrusted?: () => boolean;
  runner: ProcessRunner;
  nodePath?: string;
  /** Serializes Remotion renders (R21.4). */
  renderLock?: Semaphore;
}

const slash = (p: string): string => p.split(path.sep).join('/');

/**
 * Parses `tsc --pretty false` output: `path(line,col): error TS1234: message`, with indented continuation lines.
 * Only issues in files under `sceneDir` are kept: the kit is ours.
 */
export function parseTscOutput(output: string, sceneDir: string, cwd: string): TypeIssue[] {
  const issues: TypeIssue[] = [];
  const re = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
  let current: TypeIssue | undefined;
  let keep = false;
  for (const raw of output.split(/\r?\n/)) {
    const m = re.exec(raw);
    if (m) {
      const abs = path.resolve(cwd, m[1] ?? '');
      keep = path.relative(sceneDir, abs) !== '' && !path.relative(sceneDir, abs).startsWith('..') && !path.isAbsolute(path.relative(sceneDir, abs));
      current = { file: path.relative(sceneDir, abs).split(path.sep).join('/'), line: Number(m[2]), column: Number(m[3]), message: `${m[4] ?? ''}: ${m[5] ?? ''}` };
      if (keep) issues.push(current);
    } else if (current && keep && /^\s+\S/.test(raw)) {
      current.message += '\n' + raw.trim();
    }
  }
  return issues;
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

  async typecheck(sceneDir: string, signal: AbortSignal): Promise<TypeIssue[]> {
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    const root = this.o.runtimeRoot;
    const node = resolveNode(this.o.nodePath);
    if (!node) throw new PortError('NODE_MISSING', 'Node.js 18 or newer was not found. Install it from https://nodejs.org');
    const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
    try {
      await fsp.access(tsc);
    } catch {
      throw new PortError('RUNTIME_MISSING', 'The video runtime is not installed. Run the setup check and press Install.');
    }
    const dir = path.resolve(sceneDir);
    const sceneFile = path.join(dir, 'Scene.tsx');
    try {
      await fsp.access(sceneFile);
    } catch {
      return [{ file: 'Scene.tsx', line: 0, column: 0, message: 'Scene.tsx not found' }];
    }
    const nm = path.join(root, 'node_modules');
    const config = {
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        jsx: 'react-jsx',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        esModuleInterop: true,
        allowImportingTsExtensions: true,
        resolveJsonModule: true,
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        types: [],
        baseUrl: slash(root),
        paths: {
          '@dc/kit': [slash(path.join(root, 'src', 'kit', 'index.ts'))],
          '@dc/stageshow': [slash(path.join(root, 'src', 'stageshow', 'kit', 'index.ts'))],
          '*': [slash(path.join(nm, '@types', '*')), slash(path.join(nm, '*'))]
        },
        typeRoots: [slash(path.join(nm, '@types'))]
      },
      files: [slash(sceneFile)]
    };
    await fsp.mkdir(tmpDir(root), { recursive: true });
    const cfgFile = resolveInside(root, path.join('tmp', `tsconfig-${randomBytes(6).toString('hex')}.json`));
    await fsp.writeFile(cfgFile, JSON.stringify(config), 'utf8');
    try {
      const lines: string[] = [];
      const res = await this.o.runner.run({
        cmd: node,
        args: [tsc, '-p', cfgFile, '--noEmit', '--pretty', 'false'],
        cwd: root,
        signal,
        label: 'tsc',
        tailLines: 400,
        onLine: (l) => lines.push(l)
      });
      if (res.aborted) throw new PortError('ABORTED', 'aborted');
      const issues = parseTscOutput(lines.join('\n'), dir, root);
      if (res.code === 0) return [];
      if (issues.length > 0) return issues;
      // Errors only in the kit are not the scene's: bundle-scene.mjs ignores them too.
      if (lines.some((l) => /error TS\d+/.test(l))) return [];
      throw new PortError('TYPECHECK_FAILED', redact(`tsc failed (exit ${String(res.code)}): ${(lines.join('\n') || res.stderrTail).slice(-500)}`));
    } finally {
      await fsp.rm(cfgFile, { force: true });
    }
  }

  async bundleAndStill(sceneDir: string, signal: AbortSignal): Promise<{ bundle: string; still: string }> {
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    return this.locked(signal, async () => {
      const errors = new ErrorCollector();
      const { node, scriptPath } = await resolveScript(this.o, 'bundle-scene.mjs');
      let result: Record<string, unknown> | undefined;
      const res = await this.o.runner.run({
        cmd: node,
        args: [scriptPath, path.resolve(sceneDir)],
        env: { PLAYWRIGHT_BROWSERS_PATH: browsersDir(this.o.runtimeRoot) },
        cwd: this.o.runtimeRoot,
        signal,
        label: 'bundle-scene',
        onJson: (o) => {
          errors.accept(o);
          if (typeof o.ok === 'boolean') result = o;
        }
      });
      if (res.aborted || res.code === 130 || result?.stage === 'aborted') throw new PortError('ABORTED', 'aborted');
      if (res.code === 0 && result?.ok === true && typeof result.bundle === 'string' && typeof result.still === 'string') {
        return { bundle: result.bundle, still: result.still };
      }
      const stage = typeof result?.stage === 'string' ? result.stage.toUpperCase() : 'FAILED';
      const detail = formatIssues(result?.errors) || errors.message || res.stderrTail || `exit ${String(res.code)}`;
      throw new PortError(`SCENE_${stage}`, redact(detail.slice(0, 800)));
    });
  }

  async checkFrames(sceneDir: string, frames: Array<{ frame: number; jpeg?: boolean }>, signal: AbortSignal): Promise<CheckedFrame[]> {
    if (signal.aborted) throw new PortError('ABORTED', 'aborted');
    return this.locked(signal, async () => {
      const errors = new ErrorCollector();
      const { node, scriptPath } = await resolveScript(this.o, 'bundle-scene.mjs');
      const spec = frames.map((f) => `${Math.max(0, Math.floor(f.frame))}${f.jpeg ? ':j' : ''}`).join(',');
      let result: Record<string, unknown> | undefined;
      const res = await this.o.runner.run({
        cmd: node,
        args: [scriptPath, path.resolve(sceneDir), '--frames', spec],
        env: { PLAYWRIGHT_BROWSERS_PATH: browsersDir(this.o.runtimeRoot) },
        cwd: this.o.runtimeRoot,
        signal,
        label: 'check-frames',
        onJson: (o) => {
          errors.accept(o);
          if (typeof o.ok === 'boolean') result = o;
        }
      });
      if (res.aborted || res.code === 130) throw new PortError('ABORTED', 'aborted');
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

