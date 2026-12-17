// Keeps secrets out of Git (A-09, A-25): the data folder's .gitignore on every start, plus a managed block in the
// workspace's own .gitignore for the sign-in session and the runtime when they live outside the data folder.
// No `vscode` import, so it is unit tested.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { DirectorCutConfig } from '../core/config';
import { writeAtomic } from '../core/fsAtomic';
import { writeDataGitignore } from '../core/gitignore';

export const ROOT_BLOCK_START = '# >>> director-cut paths (managed, edit outside this block)';
export const ROOT_BLOCK_END = '# <<< director-cut paths';

/** The data folder block always carries `auth/` (and core always adds `runtime/`), whatever git.ignore says. */
export function withAuthIgnored<T extends Pick<DirectorCutConfig, 'git'>>(config: T): T {
  const ignore = config.git.ignore.includes('auth') ? config.git.ignore : [...config.git.ignore, 'auth'];
  return { ...config, git: { ...config.git, ignore } };
}

const inside = (parent: string, child: string): boolean => {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * Root .gitignore lines for the sign-in file and the runtime folder when they are outside the data folder but inside
 * the workspace. Paths outside the workspace cannot be ignored by its .gitignore and need no line.
 */
export function outsidePathLines(opts: { workspaceRoot: string; dataRoot: string; authStatePath: string; runtimeRoot: string }): string[] {
  const lines: string[] = [];
  const add = (abs: string, dir: boolean): void => {
    if (inside(opts.dataRoot, abs) || !inside(opts.workspaceRoot, abs)) return;
    const rel = path.relative(opts.workspaceRoot, abs).split(path.sep).join('/');
    lines.push(`/${rel}${dir ? '/' : ''}`);
  };
  add(opts.authStatePath, false);
  add(opts.runtimeRoot, true);
  return lines;
}

function applyRootBlock(existing: string, lines: string[]): string {
  const text = existing.replace(/\r\n/g, '\n');
  const start = text.indexOf(ROOT_BLOCK_START);
  const end = text.indexOf(ROOT_BLOCK_END);
  const hasBlock = start >= 0 && end > start;
  if (lines.length === 0) {
    if (!hasBlock) return text;
    const rest = text.slice(0, start) + text.slice(end + ROOT_BLOCK_END.length).replace(/^\n/, '');
    return rest;
  }
  const block = [ROOT_BLOCK_START, ...lines, ROOT_BLOCK_END].join('\n');
  if (hasBlock) return text.slice(0, start) + block + text.slice(end + ROOT_BLOCK_END.length);
  const sep = text.length === 0 || text.endsWith('\n') ? '' : '\n';
  return `${text}${sep}${block}\n`;
}

/** Writes or removes the managed block in <workspaceRoot>/.gitignore. Returns true when the file changed. */
export async function writeRootGitignore(workspaceRoot: string, lines: string[]): Promise<boolean> {
  const file = path.join(workspaceRoot, '.gitignore');
  let existing = '';
  try {
    existing = await fsp.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (existing === '' && lines.length === 0) return false;
  const next = applyRootBlock(existing, lines);
  if (next === existing.replace(/\r\n/g, '\n')) return false;
  await writeAtomic(file, next);
  return true;
}

/**
 * Called on every start of a trusted workspace. Creates the data folder when it is missing, refreshes its .gitignore
 * (a no-op when unchanged) and the root block. Never throws: a read-only folder only costs a warning.
 */
export async function refreshGitignores(opts: {
  workspaceRoot: string;
  dataRoot: string;
  authStatePath: string;
  runtimeRoot: string;
  config: Pick<DirectorCutConfig, 'git'>;
  warn: (message: string) => void;
}): Promise<void> {
  try {
    await fsp.mkdir(opts.dataRoot, { recursive: true });
    await writeDataGitignore(opts.dataRoot, withAuthIgnored(opts.config));
    // A data folder that is the workspace itself already has everything in its own block.
    if (path.resolve(opts.dataRoot) !== path.resolve(opts.workspaceRoot)) {
      await writeRootGitignore(opts.workspaceRoot, outsidePathLines(opts));
    }
  } catch (err) {
    opts.warn(`Could not update .gitignore: ${err instanceof Error ? err.message : String(err)}. Check that the sign-in session and runtime are not committed.`);
  }
}
