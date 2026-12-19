import { describe, expect, it } from 'vitest';
import { describeEvents, eventList, MAX_CLIP_EVENTS, normalizeEvents } from '../../src/core/clipEvents';

const FRAME = { width: 1920, height: 1080 };
const file = (events: unknown[], viewport = { width: 1920, height: 1080 }) => ({ version: 1, viewport, events });
const click = (t: number, x: number, y: number, w = 100, h = 40, selector = '#go') => ({ t, action: 'click', selector, bbox: { x, y, width: w, height: h } });

describe('normalizeEvents', () => {
  it('keeps pixels as they are when the viewport is the frame', () => {
    const [e] = normalizeEvents(file([click(3.04, 400, 200, 120, 50)]), FRAME);
    expect(e).toMatchObject({ t: 3.04, action: 'click', box: [400, 200, 120, 50], center: [460, 225], selector: '#go' });
  });

  it('scales a 16:9 viewport up to the frame', () => {
    const [e] = normalizeEvents(file([click(1, 320, 180, 64, 36)], { width: 640, height: 360 }), FRAME);
    expect(e?.box).toEqual([960, 540, 192, 108]);
    expect(e?.center).toEqual([1056, 594]);
  });

  it('scales a 4:3 viewport to fit and centers it (contain)', () => {
    // 1440x1080 fits the height: scale 1, 240 px of bar on each side.
    const [e] = normalizeEvents(file([click(1, 0, 0, 100, 100)], { width: 1440, height: 1080 }), FRAME);
    expect(e?.box).toEqual([240, 0, 100, 100]);
    // 800x600 fits the height too: scale 1.8, 1440 wide, 240 px on each side.
    const [f] = normalizeEvents(file([click(1, 100, 100, 100, 100)], { width: 800, height: 600 }), FRAME);
    expect(f?.box).toEqual([420, 180, 180, 180]);
  });

  it('reads the bare array form and assumes the frame as viewport', () => {
    const list = [click(2, 10, 20, 30, 40)];
    expect(normalizeEvents(list, FRAME)[0]?.box).toEqual([10, 20, 30, 40]);
    expect(eventList(list)).toHaveLength(1);
    expect(eventList({ events: list })).toHaveLength(1);
    expect(eventList('nope')).toEqual([]);
  });

  it('drops secret fields (refused), waits, the end and events with no box, but keeps goto', () => {
    const out = normalizeEvents(
      file([
        { t: 0.1, action: 'goto', url: 'http://x' },
        { t: 1, action: 'refused', selector: '#pw', bbox: { x: 1, y: 1, width: 50, height: 20 }, reason: 'secret field' },
        { t: 1.2, action: 'wait', selector: '#a' },
        { t: 1.5, action: 'click', selector: '#nobox' },
        { t: 2, action: 'scroll', rest: { y: 100 } },
        { t: 2.5, action: 'end' },
        click(3, 5, 5)
      ]),
      FRAME
    );
    expect(out.map((e) => e.action)).toEqual(['goto', 'click']);
    expect(out[0]?.box).toBeUndefined();
  });

  it('drops bad numbers and boxes without area', () => {
    const out = normalizeEvents(
      file([{ t: 'x', action: 'click', bbox: { x: 1, y: 1, width: 5, height: 5 } }, { t: 1, action: 'click', bbox: { x: 1, y: 1, width: 0, height: 5 } }, { t: -1, action: 'click', bbox: { x: 1, y: 1, width: 5, height: 5 } }, null, 7]),
      FRAME
    );
    expect(out).toEqual([]);
    expect(normalizeEvents(null, FRAME)).toEqual([]);
    expect(normalizeEvents(file([click(1, 1, 1)], { width: 0, height: 0 }), FRAME)).toEqual([]);
  });

  it('merges the same action on the same element within 0.25 s', () => {
    const out = normalizeEvents(
      file([
        { t: 2, action: 'type', selector: '#name', chars: 3, bbox: { x: 100, y: 100, width: 200, height: 30 } },
        { t: 2.2, action: 'type', selector: '#name', chars: 4, bbox: { x: 100, y: 100, width: 220, height: 30 } },
        { t: 2.4, action: 'type', selector: '#name', chars: 2, bbox: { x: 100, y: 100, width: 200, height: 30 } },
        { t: 3, action: 'type', selector: '#name', chars: 1, bbox: { x: 100, y: 100, width: 200, height: 30 } }
      ]),
      FRAME
    );
    // 2, 2.2 and 2.4 chain (each within 0.25 s of the one before); 3 is a new event
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ t: 2, chars: 9, box: [100, 100, 220, 30] });
    expect(out[1]?.t).toBe(3);
  });

  it('does not merge different selectors or actions', () => {
    const out = normalizeEvents(file([click(1, 0, 0, 10, 10, '#a'), click(1.1, 50, 0, 10, 10, '#b'), { t: 1.15, action: 'type', selector: '#b', bbox: { x: 50, y: 0, width: 10, height: 10 } }]), FRAME);
    expect(out).toHaveLength(3);
  });

  it('sorts by time and keeps at most 30, first and last included', () => {
    const many = Array.from({ length: 80 }, (_, i) => click(80 - i, i, i, 10, 10, `#b${i}`));
    const out = normalizeEvents(file(many), FRAME);
    expect(out).toHaveLength(MAX_CLIP_EVENTS);
    expect(out[0]?.t).toBe(1);
    expect(out.at(-1)?.t).toBe(80);
    expect(out.map((e) => e.t)).toEqual([...out.map((e) => e.t)].sort((a, b) => a - b));
  });
});

describe('describeEvents', () => {
  it('writes one line per event and redacts the selector', () => {
    const lines = describeEvents(
      normalizeEvents(file([{ t: 0.1, action: 'goto' }, click(3.2, 400, 200, 120, 50, '#save'), { t: 5, action: 'type', selector: 'input[name=sk-secret]', chars: 6, bbox: { x: 1, y: 2, width: 3, height: 4 } }]), FRAME),
      (s) => s.replace(/sk-\w+/, '[redacted]')
    );
    expect(lines[0]).toBe('0.1s goto');
    expect(lines[1]).toBe('3.2s click [400,200,120,50] "#save"');
    expect(lines[2]).toBe('5.0s type [1,2,3,4] "input[name=[redacted]]" (6 chars)');
  });
});
