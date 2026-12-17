import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeFakeClock } from '../helpers/fakeClock';
import { makeTempDir } from '../helpers/tmp';

describe('test harness', () => {
  it('creates a writable temp dir', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'a.txt'), 'hi');
    expect(existsSync(join(dir, 'a.txt'))).toBe(true);
  });

  it('fake clock advances', () => {
    const clock = makeFakeClock();
    clock.advance(1500);
    expect(clock.iso()).toBe('2026-01-01T00:00:01.500Z');
  });
});
