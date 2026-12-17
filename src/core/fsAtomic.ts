import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

export interface FsOps {
  open: typeof fsp.open;
  rename: typeof fsp.rename;
  unlink: typeof fsp.unlink;
  mkdir: typeof fsp.mkdir;
}

export const defaultOps: FsOps = {
  open: fsp.open.bind(fsp),
  rename: fsp.rename.bind(fsp),
  unlink: fsp.unlink.bind(fsp),
  mkdir: fsp.mkdir.bind(fsp)
};

const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function renameWithRetry(ops: FsOps, from: string, to: string): Promise<void> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await ops.rename(from, to);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException).code;
      if (!code || !RETRYABLE.has(code)) throw err;
      await sleep(20 * (attempt + 1));
    }
  }
  throw lastErr;
}

/**
 * Writes `data` to `file` so a reader sees either the old or the new content, never a mix:
 * write a temp file in the same folder, flush it, then rename over the target.
 */
export async function writeAtomic(file: string, data: string | Uint8Array, ops: FsOps = defaultOps): Promise<void> {
  await ops.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const fh = await ops.open(tmp, 'w');
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await renameWithRetry(ops, tmp, file);
  } catch (err) {
    await ops.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export async function writeJsonAtomic(file: string, value: unknown, ops: FsOps = defaultOps): Promise<void> {
  await writeAtomic(file, JSON.stringify(value, null, 2) + '\n', ops);
}

export async function readJsonFile(file: string): Promise<unknown> {
  const text = await fsp.readFile(file, 'utf8');
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`${file}: invalid JSON (${(err as Error).message})`);
  }
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Appends one JSON object as a line. Lines are short, so one append is effectively atomic. When the file does not end
 * with a newline (a crash tore the last line), a newline goes first so the torn line cannot swallow the new record.
 * `createDir: false` appends only when the folder exists (a removed job must not come back).
 */
export async function appendJsonl(file: string, value: unknown, opts: { createDir?: boolean } = {}): Promise<void> {
  if (opts.createDir !== false) await fsp.mkdir(path.dirname(file), { recursive: true });
  const fh = await fsp.open(file, 'a+');
  try {
    const { size } = await fh.stat();
    let prefix = '';
    if (size > 0) {
      const last = Buffer.alloc(1);
      await fh.read(last, 0, 1, size - 1);
      if (last[0] !== 0x0a) prefix = '\n';
    }
    await fh.appendFile(prefix + JSON.stringify(value) + '\n', 'utf8');
  } finally {
    await fh.close();
  }
}
/** Reads a JSON-lines file. A damaged or partial line is skipped. */
export async function readJsonl(file: string): Promise<unknown[]> {
  let text: string;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const out: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // ignore a torn last line
    }
  }
  return out;
}
