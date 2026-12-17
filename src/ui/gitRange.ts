// Reads a git range for "New Video from Git Range". Uses execFile with an argument array, never a shell (R20.5).
import { execFile } from 'node:child_process';

export type GitExec = (args: string[], cwd: string) => Promise<string>;

export interface GitRangeInfo {
  range: string;
  files: string[];
  commits: string[];
}

/** Accepts `a..b`, `a...b`, or one ref. Refuses anything that could be read as an option. */
export function isSafeRange(range: string): boolean {
  if (range.length === 0 || range.length > 200 || range.startsWith('-')) return false;
  return /^[A-Za-z0-9_./@^~{}-]+(\.\.\.?[A-Za-z0-9_./@^~{}-]+)?$/.test(range);
}

export const execGit: GitExec = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell: false }, (err, stdout) => {
      if (err) reject(new Error(`git ${args[0] ?? ''} failed: ${err.message.split('\n')[0] ?? ''}`));
      else resolve(stdout);
    });
  });

const lines = (s: string): string[] => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export async function readGitRange(cwd: string, range: string, git: GitExec = execGit): Promise<GitRangeInfo> {
  if (!isSafeRange(range)) throw new Error(`"${range}" is not a valid git range. Use something like main..HEAD.`);
  const files = lines(await git(['diff', '--name-only', range, '--'], cwd));
  const commits = lines(await git(['log', '--format=%s', '-n', '50', range, '--'], cwd));
  return { range, files: files.slice(0, 500), commits };
}

/** `<base>..HEAD` where base is the first of origin/HEAD, main, master that exists. Undefined when none does. */
export async function defaultBranchRange(cwd: string, git: GitExec = execGit): Promise<string | undefined> {
  for (const base of ['origin/HEAD', 'main', 'master']) {
    try {
      await git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], cwd);
      return `${base}..HEAD`;
    } catch {
      continue;
    }
  }
  return undefined;
}

/** Text for the brief from a range: commit subjects plus the changed files. */
export function briefTextFromRange(info: GitRangeInfo): string {
  const commits = info.commits.length ? `Commits:\n${info.commits.map((c) => `- ${c}`).join('\n')}\n\n` : '';
  const files = info.files.length ? `Changed files:\n${info.files.slice(0, 40).map((f) => `- ${f}`).join('\n')}` : '';
  return `Make a demo of what changed in ${info.range}.\n\n${commits}${files}`.trim();
}
