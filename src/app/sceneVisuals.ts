// Pictures for a scene builder that can see (vision label "Vision"). A builder with no vision gets none of this: it works
// from the layout map and the checks. Two sources: the stills of the version it is changing, and, for a faux scene, real
// screenshots of the product found in the project (so the faux looks like the real screen).
import { promises as fsp } from 'node:fs';
import path from 'node:path';

const SHOT_DIRS = ['docs/demo', 'demo', 'docs/screenshots', 'screenshots', 'docs/images', 'docs/img'];
const IMAGE_RE = /\.(png|jpe?g)$/i;
const MAX_SHOT_BYTES = 1_500_000;

/** The stills the render checks kept next to a version (check/*.jpg): what the version looks like. At most `n`. */
export async function priorStills(versionDir: string, n = 3): Promise<string[]> {
  const folder = path.join(versionDir, 'check');
  const have = (await fsp.readdir(folder).catch(() => [] as string[])).filter((f) => /\.jpe?g$/i.test(f)).sort();
  if (have.length <= n) return have.map((f) => path.join(folder, f));
  const at = [0, Math.floor((have.length - 1) / 2), have.length - 1];
  return [...new Set(at)].slice(0, n).map((i) => path.join(folder, have[i] as string));
}

/** Words of a scene title that can match a file name. */
export function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);
}

/** Ranks file names: the ones that share a word with the scene title first, then the rest by name. Pure. */
export function rankShots(files: readonly string[], title: string): string[] {
  const words = titleWords(title);
  const score = (f: string): number => words.filter((w) => path.basename(f).toLowerCase().includes(w)).length;
  return [...files].sort((a, b) => score(b) - score(a) || a.localeCompare(b));
}

/** Real screenshots of the product kept in the project, at most `n`, best match for the scene title first. */
export async function projectShots(workspaceRoot: string, title: string, n = 2, extraDirs: readonly string[] = []): Promise<string[]> {
  const found: string[] = [];
  const own: string[] = [];
  const dirs = [...extraDirs, ...SHOT_DIRS.map((rel) => path.join(workspaceRoot, rel))];
  for (const [i, dir] of dirs.entries()) {
    for (const f of await fsp.readdir(dir).catch(() => [] as string[])) {
      if (!IMAGE_RE.test(f)) continue;
      const full = path.join(dir, f);
      const st = await fsp.stat(full).catch(() => undefined);
      if (st?.isFile() && st.size <= MAX_SHOT_BYTES) (i < extraDirs.length ? own : found).push(full);
    }
  }
  // Screenshots the user put in the reference folder come first: they chose them for this video.
  return [...own.sort((a, b) => a.localeCompare(b)), ...rankShots(found, title)].slice(0, n);
}