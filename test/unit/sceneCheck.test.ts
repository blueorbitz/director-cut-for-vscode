import { describe, expect, it } from 'vitest';
import { l1, type FrameFacts, type L1Input } from '../../src/app/sceneCheck/l1';
import { l2, MAP_MAX_CHARS } from '../../src/app/sceneCheck/l2';
import { formatReport } from '../../src/app/sceneCheck/report';
import type { FrameProbe } from '../../src/core/ports';
import { decodePng, emptyShare, meanDiff } from '../../src/core/pngStats';
import { encodePng } from '../helpers/pngEncode';

const text = (t: string, over: Partial<FrameProbe['texts'][number]> = {}) => ({ t, x: 300, y: 300, w: 400, h: 34, fs: 24, color: 'rgb(0,0,0)', ...over });
const probe = (over: Partial<FrameProbe> = {}): FrameProbe => ({
  size: { w: 1920, h: 1080 },
  texts: [text('checkout-web is healthy')],
  marks: { caret: 0, skeleton: 0, toast: 0, stagger: 0 },
  window: { x: 134, y: 76, w: 1651, h: 929 },
  cursor: { x: 500, y: 400, click: false },
  ids: [],
  ...over
});
const frames = (probes: FrameProbe[], empty = 0.1): FrameFacts[] => probes.map((p, i) => ({ frame: i * 30, emptyShare: empty, probe: p }));
const input = (over: Partial<L1Input> = {}): L1Input => ({ kind: 'faux', frames: [], diffs: [], width: 1920, height: 1080, ...over });
const rules = (i: L1Input): string[] => l1(i).map((f) => f.rule);

/** Six frames that differ from each other: another text and another live detail each time. */
const lively = (): FrameFacts[] =>
  frames(
    [0, 1, 2, 3, 4, 5].map((n) =>
      probe({ texts: [text(`row ${n} of the table`)], marks: { caret: n % 2, skeleton: n === 0 ? 1 : 0, toast: n === 5 ? 1 : 0, stagger: n === 2 ? 1 : 0 } })
    )
  );

describe('pngStats', () => {
  const solid = (w: number, h: number, c: [number, number, number]) => decodePng(encodePng(w, h, () => c))!;

  it('decodes what the test encoder writes', () => {
    const p = decodePng(encodePng(4, 3, (x, y) => [x * 10, y * 20, 7]))!;
    expect(p).toMatchObject({ width: 4, height: 3, channels: 3 });
    expect([...p.data.slice(0, 3)]).toEqual([0, 0, 7]);
    expect([...p.data.slice(3 * (1 * 4 + 2), 3 * (1 * 4 + 2) + 3)]).toEqual([20, 20, 7]);
  });

  it('refuses what is not a PNG', () => {
    expect(decodePng(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(decodePng(Buffer.from('not a png at all, just text that is long enough to try'))).toBeUndefined();
  });

  it('emptyShare: a plain frame is all empty, a frame with a drawn block is not', () => {
    expect(emptyShare(solid(160, 90, [255, 255, 255]))).toBe(1);
    const drawn = decodePng(encodePng(160, 90, (x, y) => (x > 20 && x < 140 && y > 10 && y < 80 ? [(x * 7) % 255, (y * 11) % 255, 90] : [255, 255, 255])))!;
    expect(emptyShare(drawn)).toBeLessThan(0.5);
  });

  it('meanDiff: 0 for the same frame, large for opposite frames, 1 for another size', () => {
    const a = solid(64, 36, [0, 0, 0]);
    const b = solid(64, 36, [255, 255, 255]);
    expect(meanDiff(a, a)).toBe(0);
    expect(meanDiff(a, b)).toBeCloseTo(1, 5);
    expect(meanDiff(a, solid(32, 18, [0, 0, 0]))).toBe(1);
  });
});

describe('l1 (R6.2)', () => {
  it('finds nothing wrong in a lively, well laid out scene', () => {
    expect(l1(input({ frames: lively(), diffs: [0.1, 0.1, 0.1, 0.1, 0.1] }))).toEqual([]);
  });

  it('blank-stage: more than 55% empty on the middle frame', () => {
    const f = lively();
    for (const x of f) x.emptyShare = 0.7;
    const hit = l1(input({ frames: f, diffs: [0.1, 0.1, 0.1, 0.1, 0.1] })).find((x) => x.rule === 'blank-stage');
    expect(hit?.problem).toContain('70%');
    for (const x of f) x.emptyShare = 0.5;
    expect(rules(input({ frames: f, diffs: [0.1, 0.1, 0.1, 0.1, 0.1] }))).not.toContain('blank-stage');
  });

  it('text-small: body text under 22 px, but not a short label of the kit', () => {
    const f = frames([probe({ texts: [text('A long line of body text', { fs: 16.8 })] }), ...lively().map((x) => x.probe!)]);
    const hit = l1(input({ frames: f, diffs: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1] })).find((x) => x.rule === 'text-small');
    expect(hit?.problem).toBe('Body text is 16.8px.');
    const label = frames([probe({ texts: [text('Save', { fs: 16 })] })]);
    expect(rules(input({ kind: 'record', frames: label, diffs: [] }))).not.toContain('text-small');
  });

  it('text-small uses 28 px for a card', () => {
    const f = frames([probe({ texts: [text('Build faster with us', { fs: 26 })] })]);
    expect(rules(input({ kind: 'card', frames: f }))).toContain('text-small');
    expect(rules(input({ kind: 'card', frames: frames([probe({ texts: [text('Build faster with us', { fs: 30 })] })]) }))).not.toContain('text-small');
  });

  it('text-clipped and text-outside-margin', () => {
    const clipped = frames([probe({ texts: [text('Cut off at the edge', { x: 1800, w: 300 })] })]);
    expect(rules(input({ kind: 'card', frames: clipped }))).toContain('text-clipped');
    const near = frames([probe({ texts: [text('Close to the edge', { x: 40 })] })]);
    const r = rules(input({ kind: 'card', frames: near }));
    expect(r).toContain('text-outside-margin');
    expect(r).not.toContain('text-clipped');
    const titleBar = frames([probe({ texts: [text('Acme Console', { x: 439, y: 88 })] })]);
    expect(rules(input({ kind: 'record', frames: titleBar }))).toEqual([]);
  });

  it('no-motion: every frame the same fails for faux and record, not for a card', () => {
    const f = lively();
    expect(rules(input({ frames: f, diffs: [0, 0.001, 0, 0, 0] }))).toContain('no-motion');
    expect(rules(input({ kind: 'record', frames: f.slice(0, 3), diffs: [0, 0] }))).toContain('no-motion');
    expect(rules(input({ kind: 'card', frames: f.slice(0, 3), diffs: [0, 0] }))).not.toContain('no-motion');
    expect(rules(input({ frames: f, diffs: [0, 0.02, 0, 0, 0] }))).not.toContain('no-motion');
  });

  it('few-changes: names the live details that were never seen', () => {
    const same = frames(Array.from({ length: 6 }, () => probe()));
    const hit = l1(input({ frames: same, diffs: [0.1, 0.1, 0.1, 0.1, 0.1] })).find((x) => x.rule === 'few-changes');
    expect(hit?.problem).toContain('Only 0 changes between 6 sampled frames');
    for (const name of ['typing (useTyped and TextCaret)', 'a loading phase', 'rows entering (Stagger)', 'a toast (ToastIn)']) expect(hit?.fix).toContain(name);
    const two = [probe(), probe({ texts: [text('different')] }), probe({ texts: [text('different')] }), probe({ texts: [text('different')] }), probe({ texts: [text('different again')] }), probe({ texts: [text('different again')] })];
    expect(l1(input({ frames: frames(two), diffs: [0.1, 0.1, 0.1, 0.1, 0.1] })).find((x) => x.rule === 'few-changes')?.problem).toContain('Only 2 changes');
    expect(rules(input({ frames: lively(), diffs: [0.1, 0.1, 0.1, 0.1, 0.1] }))).not.toContain('few-changes');
  });

  it('few-changes falls back to pixel differences when there is no probe, and is skipped with fewer than 4 frames', () => {
    const bare = Array.from({ length: 6 }, (_, i): FrameFacts => ({ frame: i * 30, emptyShare: 0.1 }));
    expect(rules(input({ frames: bare, diffs: [0.1, 0, 0, 0, 0.1] }))).toContain('few-changes');
    expect(rules(input({ frames: bare, diffs: [0.1, 0.1, 0.1, 0, 0.1] }))).not.toContain('few-changes');
    expect(rules(input({ frames: bare.slice(0, 3), diffs: [0.1, 0] }))).not.toContain('few-changes');
  });

  it('no-cursor and window-size apply to faux scenes only', () => {
    const noCursor = lively().map((f) => ({ ...f, probe: { ...f.probe!, cursor: undefined } }));
    expect(rules(input({ frames: noCursor, diffs: [0.1, 0.1, 0.1, 0.1, 0.1] }))).toContain('no-cursor');
    expect(rules(input({ kind: 'card', frames: noCursor }))).not.toContain('no-cursor');
    const small = lively().map((f) => ({ ...f, probe: { ...f.probe!, window: { x: 500, y: 300, w: 900, h: 500 } } }));
    const hit = l1(input({ frames: small, diffs: [0.1, 0.1, 0.1, 0.1, 0.1] })).find((x) => x.rule === 'window-size');
    expect(hit?.problem).toContain('47% of the frame');
    expect(rules(input({ kind: 'card', frames: small }))).not.toContain('window-size');
  });

  it('gives each rule once and at most 8 findings', () => {
    const f = frames(Array.from({ length: 6 }, () => probe({ texts: [text('A long line of body text', { fs: 10, x: 5 })], cursor: undefined, window: { x: 0, y: 0, w: 400, h: 300 } })), 0.9);
    const found = l1(input({ frames: f, diffs: [0, 0, 0, 0, 0] }));
    expect(found.length).toBeLessThanOrEqual(8);
    expect(new Set(found.map((x) => x.rule)).size).toBe(found.length);
  });
});

describe('l2 (R6.3)', () => {
  it('is empty without a probe', () => {
    expect(l2([{ frame: 0 }])).toBe('');
  });

  it('writes the window, the text sizes, the live details and where the cursor ends', () => {
    const p = probe({ texts: [text('Search projects', { fs: 24.5 }), text('Acme Console', { fs: 16.8 })], marks: { caret: 1, skeleton: 0, toast: 1, stagger: 0 }, cursor: { x: 520, y: 310, click: true }, ids: [{ id: 'tbl', x: 300, y: 280, w: 800, h: 400 }] });
    const map = l2([{ frame: 15, probe: p }, { frame: 100 }]);
    expect(map).toContain('Layout map (frame 1920 by 1080):');
    expect(map).toContain('Window: x 134, y 76, 1651 by 929, 86% of the width.');
    expect(map).toContain('smallest 16.8px ("Acme Console")');
    expect(map).toContain('Live details seen: caret, toast.');
    expect(map).toContain('Elements: tbl (x 300, y 280, 800 by 400).');
    expect(map).toContain('Frame 15: cursor at (520px, 310px), clicking, over element tbl.');
  });

  it('is cut to 1.5 KB', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `element-with-a-long-name-${i}`, x: i, y: i, w: 100, h: 100 }));
    const map = l2(Array.from({ length: 6 }, (_, i) => ({ frame: i, probe: probe({ ids: many }) })));
    expect(map.length).toBeLessThanOrEqual(MAP_MAX_CHARS);
  });
});

describe('formatReport', () => {
  const findings = [{ rule: 'text-small', where: '"Long line"', problem: 'Body text is 17px.', fix: 'Make it 22px.' }];
  it('asks for a fix while rounds are left, and says notes only after', () => {
    const a = formatReport({ round: 1, roundMax: 2, findings, map: 'MAP' });
    expect(a).toContain('(round 1 of 2)');
    expect(a).toContain('- [text-small] "Long line": Body text is 17px. Make it 22px.');
    expect(a).toContain('call write_scene again');
    expect(a.endsWith('MAP')).toBe(true);
    expect(formatReport({ round: 2, roundMax: 2, findings })).toContain('notes only');
  });
});
