import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertJobId, assertSceneId, isInside, PathEscapeError, resolveInside } from '../../src/core/paths';
import { makeTempDir } from '../helpers/tmp';

describe('resolveInside', () => {
  it('resolves a normal relative path', () => {
    const root = makeTempDir();
    expect(resolveInside(root, 'a/b.txt')).toBe(path.join(root, 'a', 'b.txt'));
  });

  it.each(['../x', 'a/../../x', 'a/../..', '..\\x'])('rejects traversal %s', (rel) => {
    const root = makeTempDir();
    expect(() => resolveInside(root, rel)).toThrow(PathEscapeError);
  });

  it('rejects absolute paths and drive letters', () => {
    const root = makeTempDir();
    expect(() => resolveInside(root, path.resolve('/etc/passwd'))).toThrow(PathEscapeError);
    expect(() => resolveInside(root, 'C:\\Windows\\win.ini')).toThrow(PathEscapeError);
    expect(() => resolveInside(root, '\\\\server\\share')).toThrow(PathEscapeError);
  });

  it('rejects NUL bytes', () => {
    expect(() => resolveInside(makeTempDir(), 'a\0b')).toThrow(PathEscapeError);
  });

  it('allows a path that does not exist yet', () => {
    const root = makeTempDir();
    expect(() => resolveInside(root, 'new/dir/file.json')).not.toThrow();
  });

  it('rejects a link that leads outside the root', () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    writeFileSync(path.join(outside, 'secret.txt'), 'x');
    try {
      symlinkSync(outside, path.join(root, 'link'), 'junction');
    } catch {
      return; // links not permitted on this machine
    }
    expect(() => resolveInside(root, 'link/secret.txt')).toThrow(PathEscapeError);
  });

  it('allows a link that stays inside the root', () => {
    const root = makeTempDir();
    mkdirSync(path.join(root, 'real'));
    try {
      symlinkSync(path.join(root, 'real'), path.join(root, 'link'), 'junction');
    } catch {
      return;
    }
    expect(() => resolveInside(root, 'link/f.txt')).not.toThrow();
  });
});

describe('isInside', () => {
  it('treats the root itself as inside and a sibling prefix as outside', () => {
    const root = makeTempDir();
    expect(isInside(root, root)).toBe(true);
    expect(isInside(root, root + '-other')).toBe(false);
  });
});

describe('ids', () => {
  it('accepts safe ids and rejects others', () => {
    expect(assertJobId('my-video-2')).toBe('my-video-2');
    expect(() => assertJobId('../x')).toThrow(PathEscapeError);
    expect(() => assertJobId('Upper')).toThrow(PathEscapeError);
    expect(() => assertJobId('')).toThrow(PathEscapeError);
    expect(assertSceneId('s1')).toBe('s1');
    expect(() => assertSceneId('a/b')).toThrow(PathEscapeError);
  });
});
