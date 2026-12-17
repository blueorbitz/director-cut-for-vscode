// Rebuilds the literal secrets to mask from the workspace's .env files. Call it on every activation
// (and after a .env change) so a reload does not forget values that only exist in files.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { harvestEnvSecrets } from './redact';

const SKIP_DIRS = new Set(['node_modules', '.git', '.director-cut', 'dist', 'out', 'build', '.next', '.venv', 'venv', 'target', 'coverage']);
const MAX_FILE_BYTES = 256 * 1024;

export interface HarvestOptions {
  /** How many folder levels below the root to scan. Default 3. */
  maxDepth?: number;
  /** Stop after this many .env files. Default 200. */
  maxFiles?: number;
  /** Extra folder names to skip (a custom data or runtime folder). */
  skipDirs?: Iterable<string>;
}

/** True for `.env`, `.env.local`, `.env.production`, `prod.env`. Not `.env.example` templates. */
export function isEnvFileName(name: string): boolean {
  if (/\.(example|sample|template|dist)$/i.test(name)) return false;
  return /^\.env(\..+)?$/i.test(name) || /\.env$/i.test(name);
}

/** Reads every .env-style file in the workspace (depth limited, links not followed) and returns the secret values in them. */
export async function harvestWorkspaceSecrets(root: string, opts: HarvestOptions = {}): Promise<string[]> {
  const maxDepth = opts.maxDepth ?? 3;
  const maxFiles = opts.maxFiles ?? 200;
  const skip = new Set([...SKIP_DIRS, ...(opts.skipDirs ?? [])]);
  const values = new Set<string>();
  let files = 0;
  async function visit(dir: string, depth: number): Promise<void> {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (files >= maxFiles) return;
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (depth < maxDepth && !skip.has(e.name)) await visit(full, depth + 1);
      } else if (e.isFile() && isEnvFileName(e.name)) {
        files++;
        try {
          const st = await fsp.stat(full);
          if (st.size > MAX_FILE_BYTES) continue;
          for (const v of harvestEnvSecrets(await fsp.readFile(full, 'utf8'))) values.add(v);
        } catch {
          // unreadable file: skip
        }
      }
    }
  }
  await visit(root, 0);
  return [...values];
}
