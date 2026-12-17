import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendJsonl, defaultOps, pathExists, readJsonFile, readJsonl, writeAtomic, writeJsonAtomic, type FsOps } from '../../src/core/fsAtomic';
import { makeTempDir } from '../helpers/tmp';

describe('writeAtomic', () => {
  it('writes a new file and creates folders', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'a', 'b', 'c.json');
    await writeJsonAtomic(f, { x: 1 });
    expect(await readJsonFile(f)).toEqual({ x: 1 });
  });

  it('leaves the old file intact and no temp file when the rename fails', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'state.json');
    await writeAtomic(f, 'old');
    const ops: FsOps = { ...defaultOps, rename: async () => Promise.reject(Object.assign(new Error('boom'), { code: 'EIO' })) };
    await expect(writeAtomic(f, 'new', ops)).rejects.toThrow('boom');
    expect(await fsp.readFile(f, 'utf8')).toBe('old');
    expect((await fsp.readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('retries a busy rename on Windows-style errors', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'state.json');
    let calls = 0;
    const ops: FsOps = {
      ...defaultOps,
      rename: async (a, b) => {
        calls++;
        if (calls < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        return fsp.rename(a, b);
      }
    };
    await writeAtomic(f, 'ok', ops);
    expect(calls).toBe(3);
    expect(await fsp.readFile(f, 'utf8')).toBe('ok');
  });

  it('reports invalid JSON with the file name', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'bad.json');
    await fsp.writeFile(f, '{oops');
    await expect(readJsonFile(f)).rejects.toThrow(/bad\.json: invalid JSON/);
  });

  it('reads JSON with a BOM', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'bom.json');
    await fsp.writeFile(f, '\uFEFF{"a":1}');
    expect(await readJsonFile(f)).toEqual({ a: 1 });
  });
});

describe('jsonl', () => {
  it('appends and reads lines, skipping a torn last line', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'log.jsonl');
    expect(await readJsonl(f)).toEqual([]);
    await appendJsonl(f, { a: 1 });
    await appendJsonl(f, { b: 2 });
    await fsp.appendFile(f, '{"c":');
    expect(await readJsonl(f)).toEqual([{ a: 1 }, { b: 2 }]);
    expect(await pathExists(f)).toBe(true);
  });
});

describe('appendJsonl after a torn line', () => {
  it('starts a new line so the next record survives (C-6)', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'chat.jsonl');
    await appendJsonl(f, { id: 'one' });
    await fsp.appendFile(f, '{"id":"torn","kind":"us', 'utf8');
    await appendJsonl(f, { id: 'after' });
    expect(await readJsonl(f)).toEqual([{ id: 'one' }, { id: 'after' }]);
  });

  it('does not create the folder when createDir is false', async () => {
    const dir = makeTempDir();
    const f = path.join(dir, 'gone', 'chat.jsonl');
    await expect(appendJsonl(f, { id: 'x' }, { createDir: false })).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await pathExists(path.join(dir, 'gone'))).toBe(false);
  });
});
