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

/** Lines for the managed block. `runtime/` and temp files are always ignored. */
export function renderBlock(config: Pick<DirectorCutConfig, 'git'>): string {
  const lines = [BLOCK_START, 'runtime/', '*.tmp', '.npm-cache/'];
  for (const key of config.git.ignore) lines.push(...(IGNORE_RULES[key] ?? []));
  lines.push(BLOCK_END);
  return lines.join('\n');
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
