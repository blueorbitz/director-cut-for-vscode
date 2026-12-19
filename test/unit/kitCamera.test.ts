import { describe, expect, it } from 'vitest';
import {
  RAMP_SECONDS,
  SCALE_DEFAULT,
  SCALE_MAX,
  SCALE_MIN,
  cameraState,
  clampScale,
  envelope,
  resolveTarget,
  type EventLike,
  type Move
} from '../../remotion/src/kit/camera/cameraLogic';

const FRAME = { width: 1920, height: 1080 };
const events: EventLike[] = [
  { t: 0.1, action: 'goto' },
  { t: 2, action: 'click', box: [400, 300, 200, 100], center: [500, 350] },
  { t: 4, action: 'type', box: [800, 500, 400, 60], center: [1000, 530] },
  { t: 6, action: 'click', box: [1500, 800, 100, 50], center: [1550, 825] }
];

describe('clampScale', () => {
  it('keeps the scale between 1.1 and 1.4 and defaults to 1.25', () => {
    expect(clampScale(undefined)).toBe(SCALE_DEFAULT);
    expect(clampScale(0.5)).toBe(SCALE_MIN);
    expect(clampScale(3)).toBe(SCALE_MAX);
    expect(clampScale(1.3)).toBe(1.3);
    expect(clampScale(Number.NaN)).toBe(SCALE_DEFAULT);
  });
});

describe('envelope', () => {
  it('is 0 outside, eases in and out over 0.6 s and holds 0.6 s on a 1.8 s move', () => {
    expect(envelope(0.9, 1, 2.8)).toBe(0);
    expect(envelope(1, 1, 2.8)).toBe(0);
    expect(envelope(2.8, 1, 2.8)).toBe(0);
    const up = envelope(1 + RAMP_SECONDS / 2, 1, 2.8);
    expect(up).toBeGreaterThan(0);
    expect(up).toBeLessThan(1);
    // the hold: 1 + 0.6 to 2.8 - 0.6, which is 0.6 s
    expect(envelope(1.61, 1, 2.8)).toBe(1);
    expect(envelope(2.19, 1, 2.8)).toBe(1);
    expect(envelope(2.5, 1, 2.8)).toBeLessThan(1);
  });
  it('is monotonic on the way in', () => {
    let last = 0;
    for (let t = 1.01; t < 1.6; t += 0.02) {
      const v = envelope(t, 1, 3);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });
});

describe('resolveTarget', () => {
  it('finds the nth click, the first type and the last event', () => {
    expect(resolveTarget('click:1', events, FRAME)).toMatchObject({ point: [500, 350], ok: true });
    expect(resolveTarget('click:2', events, FRAME).point).toEqual([1550, 825]);
    expect(resolveTarget('type:1', events, FRAME).box).toEqual([800, 500, 400, 60]);
    expect(resolveTarget('last', events, FRAME).point).toEqual([1550, 825]);
  });
  it('takes a point or a box as it is', () => {
    expect(resolveTarget([100, 200], events, FRAME)).toEqual({ point: [100, 200], ok: true });
    expect(resolveTarget([100, 200, 50, 40], events, FRAME).point).toEqual([125, 220]);
  });
  it('falls back to the frame center and says so when nothing matches', () => {
    expect(resolveTarget('click:9', events, FRAME)).toEqual({ point: [960, 540], ok: false });
    expect(resolveTarget('scroll:1', events, FRAME).ok).toBe(false);
    expect(resolveTarget('last', [], FRAME).ok).toBe(false);
  });
});

describe('cameraState', () => {
  const push: Move = { kind: 'pushIn', at: 'click:1', from: 1, to: 3.5, scale: 1.3 };

  it('is still before and after a move', () => {
    expect(cameraState([push], 0.5, events, FRAME).scale).toBe(1);
    expect(cameraState([push], 3.5, events, FRAME).scale).toBe(1);
    expect(cameraState([], 2, events, FRAME)).toEqual({ scale: 1, origin: [960, 540], bad: [] });
  });

  it('never leaves 1 to 1.4, and holds the clamped scale about the event', () => {
    for (const scale of [0.2, 1.3, 9]) {
      for (let t = 0; t < 5; t += 0.05) {
        const s = cameraState([{ ...push, scale }], t, events, FRAME).scale;
        expect(s).toBeGreaterThanOrEqual(1);
        expect(s).toBeLessThanOrEqual(SCALE_MAX + 1e-9);
      }
    }
    const hold = cameraState([push], 2.2, events, FRAME);
    expect(hold.scale).toBeCloseTo(1.3, 9);
    expect(hold.origin).toEqual([500, 350]);
    expect(cameraState([{ ...push, scale: 9 }], 2.2, events, FRAME).scale).toBeCloseTo(SCALE_MAX, 9);
  });

  it('pan moves the origin from one target to the other at a steady scale', () => {
    const pan: Move = { kind: 'pan', at: 'click:1', panTo: 'click:2', from: 1, to: 7, scale: 1.2 };
    expect(cameraState([pan], 1.01, events, FRAME).origin[0]).toBeCloseTo(500, 0);
    expect(cameraState([pan], 4, events, FRAME).origin).toEqual([1025, 587.5]);
    expect(cameraState([pan], 6.99, events, FRAME).origin[0]).toBeCloseTo(1550, 0);
    expect(cameraState([pan], 4, events, FRAME).scale).toBeCloseTo(1.2, 9);
  });

  it('follow trails the cursor path by a short lag', () => {
    const follow: Move = { kind: 'follow', at: 'click:1', from: 1, to: 7, scale: 1.2 };
    const early = cameraState([follow], 2.1, events, FRAME).origin;
    expect(early[0]).toBeGreaterThanOrEqual(500);
    expect(early[0]).toBeLessThan(560);
    const late = cameraState([follow], 6.5, events, FRAME).origin;
    expect(late[0]).toBeGreaterThan(1000);
  });

  it('spotlight dims around a padded box and does not scale', () => {
    const sp: Move = { kind: 'spotlight', at: 'click:1', from: 1, to: 4 };
    const mid = cameraState([sp], 2.5, events, FRAME);
    expect(mid.scale).toBe(1);
    expect(mid.spotlight?.box).toEqual([384, 284, 232, 132]);
    expect(mid.spotlight?.amount).toBe(1);
    expect(cameraState([sp], 1.05, events, FRAME).spotlight?.amount).toBeLessThan(0.5);
    expect(cameraState([sp], 5, events, FRAME).spotlight).toBeUndefined();
  });

  it('reports an event ref that matched nothing', () => {
    const st = cameraState([{ kind: 'pushIn', at: 'click:9', from: 1, to: 3 }], 2, events, FRAME);
    expect(st.bad).toEqual(['click:9']);
    expect(st.origin).toEqual([960, 540]);
  });

  it('a later move takes over from an earlier one', () => {
    const a: Move = { kind: 'pushIn', at: 'click:1', from: 0, to: 4 };
    const b: Move = { kind: 'pushIn', at: 'click:2', from: 2, to: 6 };
    expect(cameraState([b, a], 3, events, FRAME).origin).toEqual([1550, 825]);
  });
});
