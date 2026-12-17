import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

export class PathEscapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathEscapeError';
  }
}

const isWin = process.platform === 'win32';
const norm = (p: string): string => (isWin ? p.toLowerCase() : p);

/** True when `child` is `root` or inside it (lexical, after normalisation). */
export function isInside(root: string, child: string): boolean {
  const r = norm(path.resolve(root));
  const c = norm(path.resolve(child));
  if (c === r) return true;
  const withSep = r.endsWith(path.sep) ? r : r + path.sep;
  return c.startsWith(withSep);
}

function realOfDeepestExisting(p: string): string {
  let cur = path.resolve(p);
  const tail: string[] = [];
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  let real = cur;
  try {
    real = realpathSync.native(cur);
  } catch {
    // keep lexical path
  }
  return path.join(real, ...tail);
}

/**
 * Resolves `rel` under `root`. Throws PathEscapeError for absolute paths, `..` escapes,
 * NUL bytes, and symlinks that lead outside `root`.
 */
export function resolveInside(root: string, rel: string): string {
  if (rel.includes('\0')) throw new PathEscapeError('path contains a NUL byte');
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel.startsWith('\\\\')) {
    throw new PathEscapeError(`absolute path not allowed: ${rel}`);
  }
  const full = path.resolve(root, rel);
  if (!isInside(root, full)) throw new PathEscapeError(`path escapes root: ${rel}`);
  const realRoot = realOfDeepestExisting(root);
  const realFull = realOfDeepestExisting(full);
  if (!isInside(realRoot, realFull)) throw new PathEscapeError(`path escapes root through a link: ${rel}`);
  return full;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SCENE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

export function assertJobId(id: string): string {
  if (!ID_RE.test(id)) throw new PathEscapeError(`invalid job id: ${JSON.stringify(id)}`);
  return id;
}

export function assertSceneId(id: string): string {
  if (!SCENE_ID_RE.test(id)) throw new PathEscapeError(`invalid scene id: ${JSON.stringify(id)}`);
  return id;
}
