import { describe, expect, it } from 'vitest';
import { nextSceneId, slugify, uniqueJobId } from '../../src/core/ids';
import { assertJobId } from '../../src/core/paths';

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Checkout Flow Demo!')).toBe('checkout-flow-demo');
  });
  it('strips accents and unicode', () => {
    expect(slugify('Caf\u00e9 r\u00e9sum\u00e9')).toBe('cafe-resume');
    expect(slugify('\u6f22\u5b57\u306e\u30bf\u30a4\u30c8\u30eb')).toBe('video');
  });
  it('limits length without a trailing hyphen', () => {
    const s = slugify('a'.repeat(30) + ' ' + 'b'.repeat(30));
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s.endsWith('-')).toBe(false);
  });
  it('falls back to video', () => {
    expect(slugify('   ')).toBe('video');
  });
});

describe('uniqueJobId', () => {
  it('returns the slug when free', () => {
    expect(uniqueJobId('My Video', [])).toBe('my-video');
  });
  it('adds a counter on collisions', () => {
    expect(uniqueJobId('My Video', ['my-video'])).toBe('my-video-2');
    expect(uniqueJobId('My Video', ['my-video', 'my-video-2'])).toBe('my-video-3');
  });
  it('always makes a valid id, even with a long title', () => {
    const long = 'x'.repeat(200);
    const first = uniqueJobId(long, []);
    const second = uniqueJobId(long, [first]);
    expect(() => assertJobId(first)).not.toThrow();
    expect(() => assertJobId(second)).not.toThrow();
    expect(second).not.toBe(first);
  });
});

describe('nextSceneId', () => {
  it('fills the first free number', () => {
    expect(nextSceneId([])).toBe('s1');
    expect(nextSceneId(['s1', 's2', 's4'])).toBe('s3');
  });
});
