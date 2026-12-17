import { describe, expect, it } from 'vitest';
import { addScene, describeDiff, diffScenes, estimate, moveScene, removeScene, sceneHash, summarize, updateScene, validateScenes } from '../../src/core/storyboardOps';
import { makeScenes } from '../helpers/fixtures';

describe('validateScenes', () => {
  it('accepts a good list', () => {
    expect(validateScenes(makeScenes(3))).toEqual([]);
  });
  it('lists every problem with a path', () => {
    const scenes: unknown[] = [...makeScenes(3)];
    scenes[1] = { id: 's2', title: '', kind: 'weird', seconds: 0 };
    const issues = validateScenes(scenes);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0]?.path).toMatch(/^scenes\[1\]/);
  });
  it('flags count and duplicates and total length', () => {
    expect(validateScenes(makeScenes(2)).map((i) => i.path)).toContain('scenes');
    const dup = makeScenes(3);
    dup[2] = { ...dup[2]!, id: 's1' };
    expect(validateScenes(dup).map((i) => i.path)).toContain('scenes[2].id');
    const long = makeScenes(3).map((s) => ({ ...s, seconds: 300 }));
    expect(validateScenes(long).some((i) => /total length/.test(i.message))).toBe(true);
  });
});

describe('summarize and estimate', () => {
  it('counts kinds and seconds', () => {
    const s = summarize(makeScenes(3));
    expect(s.count).toBe(3);
    expect(s.totalSeconds).toBe(30);
    expect(s.byKind).toEqual({ faux: 1, record: 1, card: 1 });
  });
  it('estimates calls and recordings', () => {
    // 3 scenes, one 'record': runs = 1 + 3*2 + 1 = 8; at most 8 + 3*3 = 17 runs of 25 steps.
    expect(estimate(makeScenes(3))).toEqual({ modelCalls: 16, maxModelCalls: 425, recordings: 1, voiceClips: 3 });
  });
});

describe('edits', () => {
  it('updates without mutating', () => {
    const before = makeScenes(3);
    const after = updateScene(before, 's2', { title: 'New' });
    expect(after[1]?.title).toBe('New');
    expect(before[1]?.title).toBe('Scene 2');
    expect(() => updateScene(before, 'zz', {})).toThrow();
  });
  it('adds with a fresh id at an index and enforces the cap', () => {
    const out = addScene(makeScenes(3), { title: 'X' }, 1);
    expect(out.map((s) => s.id)).toEqual(['s1', 's4', 's2', 's3']);
    expect(() => addScene(makeScenes(12))).toThrow(/at most 12/);
  });
  it('removes but keeps the minimum', () => {
    expect(removeScene(makeScenes(4), 's2').map((s) => s.id)).toEqual(['s1', 's3', 's4']);
    expect(() => removeScene(makeScenes(3), 's2')).toThrow(/at least 3/);
  });
  it('moves', () => {
    expect(moveScene(makeScenes(4), 's4', 0).map((s) => s.id)).toEqual(['s4', 's1', 's2', 's3']);
    expect(moveScene(makeScenes(4), 's1', 99).map((s) => s.id)).toEqual(['s2', 's3', 's4', 's1']);
  });
});

describe('diffScenes', () => {
  it('detects added, removed, changed, unchanged', () => {
    const before = makeScenes(4);
    const after = [
      before[0]!,
      { ...before[1]!, narration: 'different' },
      before[3]!,
      { id: 's9', title: 'New', kind: 'faux' as const, seconds: 5, narration: '' }
    ];
    const d = diffScenes(before, after);
    expect(d.added).toEqual(['s9']);
    expect(d.removed).toEqual(['s3']);
    expect(d.changed).toEqual(['s2']);
    expect(d.unchanged).toEqual(['s1', 's4']);
    expect(describeDiff(d)).toContain('added s9');
  });
  it('treats a pure reorder as unchanged content', () => {
    const before = makeScenes(3);
    const d = diffScenes(before, [before[2]!, before[0]!, before[1]!]);
    expect(d.changed).toEqual([]);
    expect(d.reordered).toBe(true);
    expect(describeDiff(diffScenes(before, before))).toBe('no change');
  });
  it('hash ignores id but not content', () => {
    const [a] = makeScenes(1);
    expect(sceneHash(a!)).toBe(sceneHash({ ...a!, id: 'other' }));
    expect(sceneHash(a!)).not.toBe(sceneHash({ ...a!, seconds: 11 }));
  });
});
