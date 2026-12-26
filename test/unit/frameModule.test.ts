import { describe, expect, it } from 'vitest';
import { interpolate, random } from '../../runtime/src/frame/math';

describe('interpolate', () => {
  it('maps linearly and extends by default', () => {
    expect(interpolate(5, [0, 10], [0, 100])).toBe(50);
    expect(interpolate(20, [0, 10], [0, 100])).toBe(200);
    expect(interpolate(-5, [0, 10], [0, 100])).toBe(-50);
  });
  it('clamps on either side', () => {
    const o = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
    expect(interpolate(-5, [0, 10], [0, 100], o)).toBe(0);
    expect(interpolate(20, [0, 10], [0, 100], o)).toBe(100);
  });
  it('returns the input for identity', () => {
    expect(interpolate(20, [0, 10], [0, 100], { extrapolateRight: 'identity' })).toBe(20);
  });
  it('works across several pieces, as the Zoom kit uses it', () => {
    const run = (t: number) => interpolate(t, [1, 1.5, 3.5, 4], [1, 1.4, 1.4, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    expect(run(0)).toBe(1);
    expect(run(1.25)).toBeCloseTo(1.2);
    expect(run(2)).toBe(1.4);
    expect(run(3.75)).toBeCloseTo(1.2);
    expect(run(9)).toBe(1);
  });
  it('applies the easing to the piece position', () => {
    expect(interpolate(5, [0, 10], [0, 100], { easing: (t: number) => t * t })).toBe(25);
  });
  it('rejects bad ranges', () => {
    expect(() => interpolate(1, [0, 1], [0])).toThrow();
    expect(() => interpolate(1, [0], [0])).toThrow();
    expect(() => interpolate(1, [1, 1], [0, 1])).toThrow();
  });
});

describe('random', () => {
  it('is the same for the same seed and inside [0, 1)', () => {
    expect(random('a')).toBe(random('a'));
    expect(random('a')).not.toBe(random('b'));
    for (let i = 0; i < 50; i++) {
      const v = random(i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
