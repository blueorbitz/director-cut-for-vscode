import { existsSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { resolveInside } from '../core/paths';
import { PortError } from '../core/ports';
import type { ProcessRunner, RunSpec } from './processRunner';
import { browsersDir, ffmpegBinary, resolveNode, tmpDir } from './runtimePaths';

export interface ScriptHostOptions {
  runtimeRoot: string;
  runner: ProcessRunner;
  nodePath?: string;
  /** Workspace Trust. The scripts live in a folder a repository can fill, so none runs while this is false. */
  isTrusted?: () => boolean;
  /** From the setting directorsCut.ffmpegPath: its folder goes first on PATH, so HyperFrames and the scripts find it. */
  ffmpegPath?: string;
  /** From the setting directorsCut.ffprobePath. */
  ffprobePath?: string;
}

/**
 * Environment of every runtime script: Playwright uses the runtime's own browsers folder, and the folders of the FFmpeg
 * and FFprobe the user set (or the runtime downloaded) go first on PATH. HyperFrames finds FFmpeg on PATH.
 */
export function scriptEnv(o: ScriptHostOptions): Record<string, string> {
  const env: Record<string, string> = { PLAYWRIGHT_BROWSERS_PATH: browsersDir(o.runtimeRoot) };
  const dirs: string[] = [];
  for (const file of [o.ffmpegPath, o.ffprobePath, ffmpegBinary(o.runtimeRoot)]) {
    if (file && existsSync(file)) {
      const d = path.dirname(file);
      if (!dirs.includes(d)) dirs.push(d);
    }
  }
  if (dirs.length > 0) {
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    env[key] = [...dirs, process.env[key] ?? ''].filter(Boolean).join(path.delimiter);
  }
  return env;
}

export interface PreparedScript {
  /** Spec fields to pass to ProcessRunner (cmd, args, cwd, env). */
  base: Pick<RunSpec, 'cmd' | 'args' | 'cwd' | 'env'>;
  /** Removes the temp input file. */
  cleanup(): Promise<void>;
}

/**
 * Writes `input` to a temp file inside runtimeRoot/tmp and returns how to run `<runtimeRoot>/<script> <input>`.
 * Playwright is pointed at the runtime's own browsers folder.
 */
export async function resolveScript(o: ScriptHostOptions, script: string): Promise<{ node: string; scriptPath: string }> {
  if (o.isTrusted && !o.isTrusted()) throw new PortError('UNTRUSTED', 'Running the video runtime is blocked in an untrusted workspace. Trust the workspace first.');
  const node = resolveNode(o.nodePath);
  if (!node) throw new PortError('NODE_MISSING', 'Node.js 22.19 or newer was not found. Install it from https://nodejs.org');
  const scriptPath = resolveInside(o.runtimeRoot, script);
  try {
    await fsp.access(scriptPath);
  } catch {
    throw new PortError('RUNTIME_MISSING', 'The video runtime is not installed. Run the setup check and press Install.');
  }
  return { node, scriptPath };
}

export async function prepareScript(o: ScriptHostOptions, script: string, input: unknown): Promise<PreparedScript> {
  const { node, scriptPath } = await resolveScript(o, script);
  const dir = tmpDir(o.runtimeRoot);
  await fsp.mkdir(dir, { recursive: true });
  const inputFile = resolveInside(o.runtimeRoot, path.join('tmp', `${path.basename(script, '.mjs')}-${randomBytes(6).toString('hex')}.json`));
  await fsp.writeFile(inputFile, JSON.stringify(input), 'utf8');
  return {
    base: { cmd: node, args: [scriptPath, inputFile], cwd: o.runtimeRoot, env: scriptEnv(o) },
    cleanup: () => fsp.rm(inputFile, { force: true })
  };
}

/** Last `{"type":"error"}` line seen on stdout, if any. */
export class ErrorCollector {
  code: string | undefined;
  message: string | undefined;
  accept(obj: Record<string, unknown>): void {
    if (obj.type === 'error') {
      if (typeof obj.code === 'string') this.code = obj.code;
      if (typeof obj.message === 'string') this.message = obj.message;
    }
  }
}

