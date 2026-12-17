import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { resolveInside } from '../core/paths';
import { PortError } from '../core/ports';
import type { ProcessRunner, RunSpec } from './processRunner';
import { browsersDir, resolveNode, tmpDir } from './runtimePaths';

export interface ScriptHostOptions {
  runtimeRoot: string;
  runner: ProcessRunner;
  nodePath?: string;
  /** Workspace Trust. The scripts live in a folder a repository can fill, so none runs while this is false. */
  isTrusted?: () => boolean;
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
  if (!node) throw new PortError('NODE_MISSING', 'Node.js 18 or newer was not found. Install it from https://nodejs.org');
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
    base: { cmd: node, args: [scriptPath, inputFile], cwd: o.runtimeRoot, env: { PLAYWRIGHT_BROWSERS_PATH: browsersDir(o.runtimeRoot) } },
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

