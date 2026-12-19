import { describe, expect, it } from 'vitest';
import {
  BADGE_MIN_SECONDS,
  RAMP_SECONDS,
  SCALE_DEFAULT,
  SCALE_MAX,
  SCALE_MIN,
  badgePlacement,
  cameraState,
  clampScale,
  cursorAt,
  planMoves,
  envelope,
  resolveTarget,
  ripple,
  trailPoints,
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

describe('cursorAt', () => {
  it('waits on an element, then glides to the next one in the 0.5 to 0.9 s before its event', () => {
    expect(cursorAt(0, events)).toEqual([500, 350]);
    expect(cursorAt(2.5, events)).toEqual([500, 350]);
    // the gap 2 to 4 s is 2 s: the glide takes 0.9 s at most, so it starts at 3.1 s
    expect(cursorAt(3.05, events)).toEqual([500, 350]);
    const mid = cursorAt(3.55, events) as [number, number];
    expect(mid[0]).toBeGreaterThan(500);
    expect(mid[0]).toBeLessThan(1000);
    expect(cursorAt(4, events)).toEqual([1000, 530]);
    expect(cursorAt(99, events)).toEqual([1550, 825]);
  });
  it('is undefined without a click or type event', () => {
    expect(cursorAt(1, [{ t: 0, action: 'goto' }])).toBeUndefined();
  });
});

describe('trailPoints', () => {
  it('is empty while the cursor rests and fills while it glides', () => {
    expect(trailPoints(2.5, events)).toEqual([]);
    const gliding = trailPoints(3.6, events);
    expect(gliding.length).toBeGreaterThan(5);
    const xs = gliding.map((p) => p[0]);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });
  it('is empty without events', () => {
    expect(trailPoints(3, [])).toEqual([]);
  });
});

describe('ripple', () => {
  it('grows and fades over half a second at a click', () => {
    expect(ripple(1.9, 2)).toBeNull();
    expect(ripple(2.6, 2)).toBeNull();
    const start = ripple(2, 2);
    expect(start?.opacity).toBe(1);
    const mid = ripple(2.25, 2);
    expect(mid?.opacity).toBeCloseTo(0.5, 5);
    expect(mid?.radius).toBeGreaterThan(start?.radius ?? 0);
    expect(ripple(2.5, 2)?.opacity).toBe(0);
  });
});

describe('badgePlacement', () => {
  it('sits on the corner of the event box and shows at least 1.5 s after the event', () => {
    const p = badgePlacement('click:1', events, FRAME);
    expect(p).toEqual({ x: 372, y: 272, from: 1.8, to: 2 + BADGE_MIN_SECONDS });
    expect(badgePlacement('click:1', events, FRAME, 0.2)?.to).toBe(2 + BADGE_MIN_SECONDS);
    expect(badgePlacement('click:1', events, FRAME, 3)?.to).toBe(5);
  });
  it('stays inside the frame', () => {
    const edge: EventLike[] = [{ t: 1, action: 'click', box: [0, 0, 50, 50], center: [25, 25] }, { t: 2, action: 'click', box: [1900, 1070, 20, 10], center: [1910, 1075] }];
    expect(badgePlacement('click:1', edge, FRAME)).toMatchObject({ x: 8, y: 8 });
    const far = badgePlacement('click:2', edge, FRAME);
    expect(far?.x).toBeLessThanOrEqual(1920 - 56 - 8);
    expect(far?.y).toBeLessThanOrEqual(1080 - 56 - 8);
  });
  it('is null for an event the clip does not have', () => {
    expect(badgePlacement('click:9', events, FRAME)).toBeNull();
  });
});

describe('planMoves', () => {
  const ev = (t: number, x: number, action = 'click'): EventLike => ({ t, action, box: [x, 300, 100, 50], center: [x + 50, 325] });
  const pushes = (m: Move[]) => m.filter((x) => x.kind === 'pushIn');
  const overlaps = (m: Move[]) => {
    const p = m.filter((x) => x.kind !== 'spotlight').sort((a, b) => a.from - b.from);
    return p.some((x, i) => i > 0 && x.from < (p[i - 1] as Move).to - 1e-9);
  };

  it('pushes in on a click from 0.4 s before to 1.4 s after, calm scale 1.2', () => {
    const m = planMoves([ev(5, 400)], 'calm', 12);
    expect(m).toEqual([{ kind: 'pushIn', at: [400, 300, 100, 50], from: 4.6, to: 6.4, scale: 1.2 }]);
  });

  it('dynamic is 1.35 and adds a spotlight for a click, not for typing', () => {
    const click = planMoves([ev(5, 400)], 'dynamic', 12);
    expect(pushes(click)[0]?.scale).toBe(1.35);
    expect(click.filter((x) => x.kind === 'spotlight')).toHaveLength(1);
    const typing = planMoves([ev(5, 400, 'type')], 'dynamic', 12);
    expect(typing.filter((x) => x.kind === 'spotlight')).toHaveLength(0);
  });

  it('merges events closer than 1.8 s into one focus over the union box', () => {
    const m = planMoves([ev(3, 400), ev(3.9, 700)], 'calm', 12);
    expect(pushes(m)).toHaveLength(1);
    expect(pushes(m)[0]).toMatchObject({ at: [400, 300, 400, 50], from: 2.6, to: 5.3 });
  });

  it('two events in one focus still give at least two moves', () => {
    const m = planMoves([ev(3, 400), ev(3.9, 700)], 'calm', 12);
    expect(m.length).toBeGreaterThanOrEqual(2);
  });

  it('pans over a gap of more than 3 s between foci', () => {
    const m = planMoves([ev(2, 100), ev(9, 1500)], 'calm', 14);
    const pan = m.find((x) => x.kind === 'pan');
    expect(pan).toMatchObject({ at: [100, 300, 100, 50], panTo: [1500, 300, 100, 50], from: 3.4, to: 8.6, scale: 1.15 });
    expect(pushes(m)).toHaveLength(2);
  });

  it('does not pan when the gap is short', () => {
    expect(planMoves([ev(2, 100), ev(4.5, 900)], 'calm', 10).some((x) => x.kind === 'pan')).toBe(false);
  });

  it('never overlaps push ins and keeps a hold of at least 0.6 s in each', () => {
    const many = [1, 2.5, 4, 5.5, 7, 8.5].map((t, i) => ev(t, 100 + i * 200));
    for (const style of ['calm', 'dynamic'] as const) {
      const m = planMoves(many, style, 12);
      expect(overlaps(m)).toBe(false);
      for (const p of m.filter((x) => x.kind === 'pushIn')) {
        const ramp = Math.min(0.6, (p.to - p.from) / 3);
        expect(p.to - p.from - 2 * ramp).toBeGreaterThanOrEqual(0.6 - 1e-9);
        expect(p.to - p.from).toBeGreaterThanOrEqual(1.8 - 1e-9);
      }
    }
  });

  it('keeps every move inside the scene', () => {
    const m = planMoves([ev(0.1, 100), ev(11.8, 900)], 'dynamic', 12);
    for (const x of m) {
      expect(x.from).toBeGreaterThanOrEqual(0);
      expect(x.to).toBeLessThanOrEqual(12);
    }
  });

  it('with no usable events: one slow push in on the frame center', () => {
    expect(planMoves([], 'calm', 8)).toEqual([{ kind: 'pushIn', at: [960, 540], from: 0.3, to: 7.7, scale: 1.1 }]);
    expect(planMoves([{ t: 0, action: 'goto' }, { t: 1, action: 'click' }], 'dynamic', 8)).toHaveLength(1);
    expect(planMoves([], 'calm', 1)).toEqual([]);
  });

  it('every plan is a valid camera: moves resolve and stay within the scale limits', () => {
    const many = [1, 4, 9].map((t, i) => ev(t, 200 + i * 500));
    const moves = planMoves(many, 'dynamic', 12);
    for (let t = 0; t < 12; t += 0.1) {
      const st = cameraState(moves, t, many, FRAME);
      expect(st.bad).toEqual([]);
      expect(st.scale).toBeGreaterThanOrEqual(1);
      expect(st.scale).toBeLessThanOrEqual(SCALE_MAX + 1e-9);
    }
  });
});
