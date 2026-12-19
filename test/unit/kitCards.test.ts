import { describe, expect, it } from 'vitest';
import {
  CARD_LIMITS,
  CARD_TYPE,
  MIN_BODY_PX,
  cardMotion,
  clipText,
  initials,
  percentOf,
  rowEnter,
  sparkline
} from '../../remotion/src/kit/cards/cardLogic';

describe('cardMotion', () => {
  const fps = 30;
  const total = 120;
  it('starts hidden and shifted up', () => {
    const m = cardMotion(0, fps, total);
    expect(m.opacity).toBe(0);
    expect(m.shift).toBe(-24);
  });
  it('is fully shown during the hold', () => {
    const m = cardMotion(60, fps, total);
    expect(m.opacity).toBe(1);
    expect(m.shift).toBe(0);
  });
  it('fades and drops in the last 0.4 s', () => {
    const start = total - fps * 0.4;
    expect(cardMotion(start, fps, total).opacity).toBe(1);
    const mid = cardMotion(start + 6, fps, total);
    expect(mid.opacity).toBeCloseTo(0.5, 5);
    expect(mid.shift).toBeCloseTo(6, 5);
    const end = cardMotion(total, fps, total);
    expect(end.opacity).toBe(0);
    expect(end.shift).toBe(12);
  });
  it('enters over 0.5 s', () => {
    expect(cardMotion(15, fps, total).opacity).toBe(1);
    const half = cardMotion(7, fps, total).opacity;
    expect(half).toBeGreaterThan(0.5);
    expect(half).toBeLessThan(1);
  });
});

describe('rowEnter', () => {
  it('starts rows one after another', () => {
    const fps = 30;
    expect(rowEnter(0, 0, fps)).toBe(0);
    expect(rowEnter(0, 30, fps)).toBe(1);
    expect(rowEnter(3, 30, fps)).toBeLessThan(rowEnter(0, 30, fps));
    expect(rowEnter(3, 90, fps)).toBe(1);
  });
});

describe('clipText', () => {
  it('keeps a string that fits', () => {
    expect(clipText('  hello ', 10)).toBe('hello');
    expect(clipText('1234567890', 10)).toBe('1234567890');
  });
  it('cuts with an ellipsis within the limit', () => {
    const out = clipText('a long sentence here', 10);
    expect(out.length).toBeLessThanOrEqual(10);
    expect(out.endsWith('\u2026')).toBe(true);
  });
});

describe('percentOf and helpers', () => {
  it('reads percents only', () => {
    expect(percentOf('87%')).toBeCloseTo(0.87);
    expect(percentOf(' 100 % ')).toBe(1);
    expect(percentOf('250%')).toBe(1);
    expect(percentOf('1,284')).toBeNull();
    expect(percentOf('87')).toBeNull();
  });
  it('sparkline is stable and rising overall', () => {
    const a = sparkline(8);
    expect(a).toEqual(sparkline(8));
    expect(a.length).toBe(8);
    expect(a[7]!).toBeGreaterThan(a[0]!);
    for (const v of a) expect(v >= 0 && v <= 1).toBe(true);
  });
  it('initials takes two letters', () => {
    expect(initials('Ada Example')).toBe('AE');
    expect(initials('  cher ')).toBe('C');
    expect(initials('')).toBe('?');
  });
});

describe('card type rules (R8.5)', () => {
  it('every body size is at least 28 px', () => {
    for (const v of Object.values(CARD_TYPE)) expect(v).toBeGreaterThanOrEqual(MIN_BODY_PX);
  });
  it('limits fit the safe margin', () => {
    expect(CARD_LIMITS.title).toBe(60);
    expect(CARD_LIMITS.subtitle).toBe(90);
  });
});
