import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { writeAtomic } from './fsAtomic';
import type { DirectorCutConfig } from './config';

export const BLOCK_START = '# >>> director-cut (managed, edit outside this block)';
export const BLOCK_END = '# <<< director-cut';

const IGNORE_RULES: Record<string, string[]> = {
  media: [
    'jobs/*/scenes/*/v*/*.mp4',
    'jobs/*/scenes/*/v*/*.webm',
    'jobs/*/scenes/*/v*/*.wav',
    'jobs/*/scenes/*/v*/*.png',
    'jobs/*/scenes/*/v*/scene.bundle.mjs',
    'jobs/*/scenes/*/.building/',
    'jobs/*/out/'
  ],
  auth: ['auth/'],
  chat: ['jobs/*/chat.jsonl', 'jobs/*/agent-runs.jsonl'],
  jobs: ['jobs/']
};

/** Lines for the managed block. The sign-in session (`auth/`), `runtime/` and temp files are always ignored, whatever `git.ignore` says. */
export function renderBlock(config: Pick<DirectorCutConfig, 'git'>, extra: readonly string[] = []): string {
  const lines = [BLOCK_START, 'auth/', 'runtime/', '*.tmp', '.npm-cache/'];
  for (const key of config.git.ignore) lines.push(...(IGNORE_RULES[key] ?? []));
  for (const line of extra) if (!lines.includes(line)) lines.push(line);
  lines.push(BLOCK_END);
  return lines.join('\n');
}

/**
 * Paths for the project's own .gitignore: the sign-in file and the runtime folder when the config puts
 * them outside the data folder, so the data folder's .gitignore does not cover them (A-09).
 */
export function outsideDataIgnoreLines(config: Pick<DirectorCutConfig, 'folder' | 'auth' | 'runtime'>, workspaceRoot: string): string[] {
  const dataRoot = path.resolve(workspaceRoot, config.folder);
  const out: string[] = [];
  const add = (abs: string, dir: boolean): void => {
    const rel = path.relative(workspaceRoot, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return; // outside the project: no .gitignore of ours reaches it
    const inData = path.relative(dataRoot, abs);
    if (inData && !inData.startsWith('..') && !path.isAbsolute(inData)) return;
    out.push(`/${rel.split(path.sep).join('/')}${dir ? '/' : ''}`);
  };
  if (config.auth.storage) add(path.resolve(workspaceRoot, config.auth.storage), false);
  if (config.runtime.folder) add(path.resolve(workspaceRoot, config.runtime.folder), true);
  return out;
}

/** Writes the managed block with `lines` into <workspaceRoot>/.gitignore. Does nothing when there are none. */
export async function writeRootGitignore(workspaceRoot: string, lines: readonly string[]): Promise<boolean> {
  if (lines.length === 0) return false;
  const file = path.join(workspaceRoot, '.gitignore');
  let existing = '';
  try {
    existing = await fsp.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const next = applyBlock(existing, [BLOCK_START, ...lines, BLOCK_END].join('\n'));
  if (next === existing.replace(/\r\n/g, '\n')) return false;
  await writeAtomic(file, next);
  return true;
}

/** Replaces the managed block, or appends it, keeping everything else the user wrote. */
export function applyBlock(existing: string, block: string): string {
  const text = existing.replace(/\r\n/g, '\n');
  const start = text.indexOf(BLOCK_START);
  const end = text.indexOf(BLOCK_END);
  if (start >= 0 && end > start) {
    return text.slice(0, start) + block + text.slice(end + BLOCK_END.length);
  }
  const sep = text.length === 0 || text.endsWith('\n') ? '' : '\n';
  return `${text}${sep}${block}\n`;
}

/** Writes <dataRoot>/.gitignore. When `runtimeInside` is false the runtime line is harmless. */
export async function writeDataGitignore(dataRoot: string, config: Pick<DirectorCutConfig, 'git'>): Promise<boolean> {
  const file = path.join(dataRoot, '.gitignore');
  let existing = '';
  try {
    existing = await fsp.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const next = applyBlock(existing, renderBlock(config));
  if (next === existing.replace(/\r\n/g, '\n')) return false;
  await writeAtomic(file, next);
  return true;
}
