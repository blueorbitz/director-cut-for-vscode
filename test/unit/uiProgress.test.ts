import { describe, expect, it } from 'vitest';
import { outputOpenMode, ProgressIncrements } from '../../src/ui/progressModel';

describe('final-cut progress increments (B-4)', () => {
  it('turns absolute percents into increments that add up to the last percent', () => {
    const p = new ProgressIncrements();
    const got = [10, 10, 35, 30, 100].map((x) => p.next(x));
    expect(got).toEqual([10, undefined, 25, undefined, 65]);
  });

  it('ignores events without a figure and clamps out-of-range values', () => {
    const p = new ProgressIncrements();
    expect(p.next(undefined)).toBeUndefined();
    expect(p.next(Number.NaN)).toBeUndefined();
    expect(p.next(-5)).toBeUndefined();
    expect(p.next(250)).toBe(100);
    expect(p.next(100)).toBeUndefined();
  });
});

describe('output files (D-18)', () => {
  it('opens only known kinds', () => {
    expect(outputOpenMode('final.mp4')).toBe('external');
    expect(outputOpenMode('final.SRT')).toBe('editor');
    expect(outputOpenMode('final.vtt')).toBe('editor');
    expect(outputOpenMode('run.exe')).toBe('none');
    expect(outputOpenMode('noext')).toBe('none');
  });
});
