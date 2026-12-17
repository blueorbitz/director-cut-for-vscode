// Reads a git range (for example main..HEAD) as data for analyze_project: changed files and commit
// subjects. Uses `git` with an argument array and no shell. The range is validated first, so it can
// never be taken as an option.
import { execFile } from 'node:child_process';
import type { GitRangeInput } from '../agent/tools/analyzeProject';

export type GitRunner = (args: string[], cwd: string, signal?: AbortSignal) => Promise<string>;

const RANGE_RE = /^[A-Za-z0-9_][A-Za-z0-9_./~^@{}:-]*(?:\.\.\.?[A-Za-z0-9_][A-Za-z0-9_./~^@{}:-]*)?$/;

export function isValidRange(range: string): boolean {
  return range.length <= 200 && RANGE_RE.test(range);
}

export const runGit: GitRunner = (args, cwd, signal) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { cwd, shell: false, maxBuffer: 8 * 1024 * 1024, windowsHide: true, ...(signal ? { signal } : {}) }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0] ?? ''} failed: ${(stderr || err.message).toString().trim().split('\n')[0] ?? ''}`));
      else resolve(stdout.toString());
    });
  });

/** Changed files and commit subjects for `range`. Throws a readable error when the range is not valid. */
export async function readGitRange(root: string, range: string, run: GitRunner = runGit, signal?: AbortSignal): Promise<GitRangeInput> {
  if (!isValidRange(range)) throw new Error(`"${range}" is not a git range. Use something like main..HEAD or v1.0..HEAD.`);
  const files = await run(['diff', '--name-only', range, '--'], root, signal);
  const log = await run(['log', '--format=%s', '--max-count=100', range, '--'], root, signal);
  return {
    range,
    changedFiles: files.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
    commits: log.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  };
}
