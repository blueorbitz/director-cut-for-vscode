import { describe, expect, it } from 'vitest';
import {
  caretOn,
  cursorOnPath,
  hoverAmount,
  loadedState,
  pressAmount,
  staggerProgress,
  toastState,
  typedLength,
  typedText,
  typingEnd,
  type PathKey
} from '../../remotion/src/kit/live/liveLogic';

describe('typing', () => {
  it('types at 16 characters a second from the start time', () => {
    expect(typedText('billing', 0.9, 1)).toBe('');
    expect(typedText('billing', 1, 1)).toBe('');
    expect(typedText('billing', 1.2, 1)).toBe('bil');
    expect(typedText('billing', 1.5, 1)).toBe('billing');
    expect(typedText('billing', 99, 1)).toBe('billing');
    expect(typedLength(2, 1, 0, 5)).toBe(0);
  });
  it('knows when typing ends', () => {
    expect(typingEnd(1, 16, 8)).toBe(1.5);
    expect(typingEnd(1, 0, 8)).toBe(1);
  });
  it('blinks once a second and stays on while typing', () => {
    expect(caretOn(0.1)).toBe(true);
    expect(caretOn(0.6)).toBe(false);
    expect(caretOn(1.1)).toBe(true);
    expect(caretOn(0.6, 1)).toBe(true);
    expect(caretOn(1.6, 1)).toBe(false);
  });
});

describe('loading', () => {
  it('shows the skeleton until the data is there, then eases the data in over 0.5 s', () => {
    expect(loadedState(0.2, 0.6)).toEqual({ loading: true, progress: 0 });
    expect(loadedState(0.6, 0.6).loading).toBe(false);
    expect(loadedState(0.6, 0.6).progress).toBe(0);
    const mid = loadedState(0.85, 0.6).progress;
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    expect(loadedState(1.2, 0.6).progress).toBe(1);
  });
});

describe('stagger', () => {
  it('starts each item 0.06 s after the one before', () => {
    expect(staggerProgress(0, 0.99, 1)).toBe(0);
    expect(staggerProgress(0, 1.3, 1)).toBe(1);
    const a = staggerProgress(0, 1.15, 1);
    const b = staggerProgress(3, 1.15, 1);
    expect(a).toBeGreaterThan(b);
    expect(staggerProgress(7, 3, 1)).toBe(1);
  });
});

describe('press', () => {
  it('goes 0 to 1 over 6 frames and back over 6', () => {
    expect(pressAmount(10, 10)).toBe(0);
    expect(pressAmount(13, 10)).toBe(0.5);
    expect(pressAmount(16, 10)).toBe(1);
    expect(pressAmount(19, 10)).toBe(0.5);
    expect(pressAmount(22, 10)).toBe(0);
    expect(pressAmount(40, 10)).toBe(0);
  });
  it('a longer press is slower', () => {
    expect(pressAmount(16, 10, 12)).toBe(0.5);
  });
});

describe('hover', () => {
  const path: PathKey[] = [
    { t: 0, x: 100, y: 100 },
    { t: 1, x: 100, y: 100 },
    { t: 2, x: 600, y: 100 },
    { t: 3, x: 600, y: 100 },
    { t: 4, x: 100, y: 500 }
  ];
  const rect = { x: 500, y: 50, width: 200, height: 100 };

  it('the cursor follows the keys and holds outside them', () => {
    expect(cursorOnPath([], 1)).toBeNull();
    expect(cursorOnPath(path, -1)).toEqual({ x: 100, y: 100 });
    expect(cursorOnPath(path, 1.5)).toEqual({ x: 350, y: 100 });
    expect(cursorOnPath(path, 99)).toEqual({ x: 100, y: 500 });
  });

  it('is 0 before the cursor arrives, ramps to 1 inside, and ramps back to 0 after it leaves', () => {
    expect(hoverAmount(path, rect, 1)).toBe(0);
    expect(hoverAmount(path, rect, 1.7)).toBe(0); // x = 450, still outside
    const entering = hoverAmount(path, rect, 1.9); // inside from x = 500, t = 1.8
    expect(entering).toBeGreaterThan(0);
    expect(entering).toBeLessThan(1);
    expect(hoverAmount(path, rect, 2.5)).toBe(1);
    expect(hoverAmount(path, rect, 3)).toBe(1);
    const leaving = hoverAmount(path, rect, 3.15);
    expect(leaving).toBeGreaterThan(0);
    expect(leaving).toBeLessThan(1);
    expect(hoverAmount(path, rect, 3.9)).toBe(0);
  });

  it('is 0 with no path and 1 when the cursor starts inside the rect', () => {
    expect(hoverAmount([], rect, 1)).toBe(0);
    expect(hoverAmount([{ t: 0, x: 600, y: 100 }], rect, 0.5)).toBe(1);
  });
});

describe('toast', () => {
  it('is hidden outside, slides in over 0.35 s and leaves over 0.3 s', () => {
    expect(toastState(0.9, 1, 3).opacity).toBe(0);
    expect(toastState(3.1, 1, 3).opacity).toBe(0);
    expect(toastState(1, 1, 3).opacity).toBe(0);
    expect(toastState(1, 1, 3).shift).toBe(40);
    expect(toastState(1.35, 1, 3)).toEqual({ opacity: 1, shift: 0 });
    expect(toastState(2, 1, 3)).toEqual({ opacity: 1, shift: 0 });
    const leaving = toastState(2.85, 1, 3);
    expect(leaving.opacity).toBeCloseTo(0.5, 5);
    expect(leaving.shift).toBeCloseTo(5, 5);
  });
});
