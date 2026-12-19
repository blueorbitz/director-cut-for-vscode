import { describe, expect, it } from 'vitest';
import { composeDraft, isMeasurable, partition, type Fix } from '../../src/core/criticFix';

const fix = (over: Partial<Fix> = {}): Fix => ({ where: 'Page title (h1)', problem: 'too small to read', now: '18px', target: '40px bold', how: 'set fontSize on the header Text', ...over });

describe('isMeasurable (R5.4)', () => {
  it.each([
    ['a size', fix()],
    ['a hex color', fix({ where: 'Primary button', target: '#2563eb' })],
    ['a position name', fix({ where: 'Toast', target: 'bottom right' })],
    ['a percentage', fix({ where: 'Window', target: '86% of the frame' })],
    ['a quoted label', fix({ where: 'Save button', target: 'the label "Create customer"' })],
    ['a scale', fix({ where: 'Camera zoom', target: '1.3' })],
    ['a row count', fix({ where: 'tbl', target: '6 rows, row height 64px' })]
  ])('accepts %s', (_name, f) => {
    expect(isMeasurable(f)).toBe(true);
  });

  it.each([
    ['a vague word alone', fix({ target: 'bigger' })],
    ['modern', fix({ target: 'a more modern look' })],
    ['no target value', fix({ target: 'make it nicer and cleaner' })],
    ['a generic place', fix({ where: 'layout', target: '40px' })],
    ['an empty place', fix({ where: '  ', target: '40px' })],
    ['everything', fix({ where: 'Everything', target: '#000000' })],
    ['an empty target', fix({ target: '' })],
    ['one digit and no unit', fix({ target: 'about 3' })]
  ])('rejects %s', (_name, f) => {
    expect(isMeasurable(f)).toBe(false);
  });

  it('is not fooled by vague words next to a number', () => {
    expect(isMeasurable(fix({ target: 'bigger, 40px' }))).toBe(true);
  });
});

describe('partition', () => {
  const good = (n: number): Fix => fix({ where: `el${n}`, target: `${40 + n}px` });
  const bad = (n: number): Fix => fix({ where: `bad${n}`, target: 'nicer' });

  it('drops vague fixes from the box when three or more are measurable, and keeps them in all', () => {
    const p = partition([bad(1), good(1), good(2), bad(2), good(3)]);
    expect(p.draft.map((f) => f.where)).toEqual(['el1', 'el2', 'el3']);
    expect(p.all.map((f) => f.where)).toEqual(['el1', 'el2', 'el3', 'bad1', 'bad2']);
    expect(p.all.filter((f) => f.vague).map((f) => f.where)).toEqual(['bad1', 'bad2']);
    expect(p.dropped).toBe(2);
  });

  it('keeps vague fixes after the measurable ones when fewer than three are measurable', () => {
    const p = partition([bad(1), good(1), good(2), bad(2)]);
    expect(p.draft.map((f) => f.where)).toEqual(['el1', 'el2', 'bad1', 'bad2']);
    expect(p.dropped).toBe(0);
    expect(partition([bad(1)]).draft).toHaveLength(1);
    expect(partition([])).toEqual({ all: [], draft: [], dropped: 0 });
  });

  it('exactly three is enough to drop, two is not', () => {
    expect(partition([good(1), good(2), good(3), bad(1)]).dropped).toBe(1);
    expect(partition([good(1), good(2), bad(1)]).dropped).toBe(0);
  });

  it('puts at most six in the box and does not change the input', () => {
    const many = Array.from({ length: 9 }, (_, i) => good(i));
    const input = [...many];
    expect(partition(many).draft).toHaveLength(6);
    expect(many).toEqual(input);
    expect(many[0]?.vague).toBeUndefined();
  });
});

describe('composeDraft (R3.1)', () => {
  it('writes where, problem, change and how on one line', () => {
    expect(composeDraft([fix()])).toBe('- Page title (h1): too small to read. Change 18px to 40px bold. (set fontSize on the header Text)');
  });

  it('says Set when there is no current value, and leaves out an empty how', () => {
    expect(composeDraft([fix({ now: undefined, how: '' })])).toBe('- Page title (h1): too small to read. Set 40px bold.');
    expect(composeDraft([fix({ now: '   ', how: undefined })])).toBe('- Page title (h1): too small to read. Set 40px bold.');
  });

  it('does not double a full stop and keeps each fix on one line', () => {
    const text = composeDraft([fix({ where: 'Toast.', problem: 'covers the table.\nIt hides row 3.', now: '120px.', target: 'bottom 96px.' })]);
    expect(text).toBe('- Toast: covers the table. It hides row 3. Change 120px to bottom 96px. (set fontSize on the header Text)');
    expect(text.split('\n')).toHaveLength(1);
  });

  it('writes at most six lines, in order', () => {
    const lines = composeDraft(Array.from({ length: 8 }, (_, i) => fix({ where: `el${i}` }))).split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toContain('el0');
    expect(lines[5]).toContain('el5');
    expect(composeDraft([])).toBe('');
  });
});
