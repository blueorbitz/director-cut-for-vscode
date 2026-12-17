import { describe, expect, it } from 'vitest';
import { parseBrief, parseJobState, parseRunSpec, parseScene, parseScenes, parseStoryboard, SchemaError } from '../../src/core/schemas';
import { makeBrief, makeScenes } from '../helpers/fixtures';

function pathOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof SchemaError) return e.path;
    throw e;
  }
  return '(no error)';
}

describe('parseBrief', () => {
  it('accepts a full brief and fills defaults', () => {
    const b = parseBrief({ text: 'x', source: { type: 'none', value: '' } });
    expect(b.look).toBe('auto');
    expect(b.lengthSeconds).toBe(60);
    expect(b.brand.color).toBe('#2563eb');
  });
  it('rejects bad length with a path', () => {
    expect(pathOf(() => parseBrief({ ...makeBrief(), lengthSeconds: 5 }))).toBe('brief.lengthSeconds');
    expect(pathOf(() => parseBrief({ ...makeBrief(), lengthSeconds: 601 }))).toBe('brief.lengthSeconds');
  });
  it('rejects a source type without a value', () => {
    expect(pathOf(() => parseBrief({ ...makeBrief(), source: { type: 'url', value: '' } }))).toBe('brief.source.value');
  });
  it('rejects unknown look', () => {
    expect(pathOf(() => parseBrief({ ...makeBrief(), look: 'neon' }))).toBe('brief.look');
  });
});

describe('parseRunSpec', () => {
  it('requires the field that matches the mode', () => {
    expect(pathOf(() => parseRunSpec({ mode: 'task' }))).toBe('run.task');
    expect(pathOf(() => parseRunSpec({ mode: 'launch' }))).toBe('run.launch');
    expect(pathOf(() => parseRunSpec({ mode: 'url' }))).toBe('run.url');
    expect(parseRunSpec({ mode: 'url', url: 'http://localhost:3000' }).url).toBe('http://localhost:3000');
  });
});

describe('parseScene and parseScenes', () => {
  it('validates steps', () => {
    const base = { id: 's1', title: 'T', kind: 'record', seconds: 5, narration: '' };
    expect(pathOf(() => parseScene({ ...base, steps: [{ action: 'click' }] }, 'scene'))).toBe('scene.steps[0].selector');
    expect(pathOf(() => parseScene({ ...base, steps: [{ action: 'goto' }] }, 'scene'))).toBe('scene.steps[0].url');
    expect(pathOf(() => parseScene({ ...base, steps: [{ action: 'type', selector: '#a' }] }, 'scene'))).toBe('scene.steps[0].text');
  });
  it('keeps the scene count between 3 and 12', () => {
    expect(pathOf(() => parseScenes(makeScenes(2)))).toBe('scenes');
    expect(pathOf(() => parseScenes(makeScenes(13)))).toBe('scenes');
    expect(parseScenes(makeScenes(12))).toHaveLength(12);
  });
  it('rejects duplicate ids', () => {
    const s = makeScenes(3);
    s[2] = { ...s[2]!, id: 's1' };
    expect(pathOf(() => parseScenes(s))).toBe('scenes[2].id');
  });
  it('rejects unsafe ids', () => {
    const s = makeScenes(3);
    s[0] = { ...s[0]!, id: '../x' };
    expect(pathOf(() => parseScenes(s))).toBe('scenes[0].id');
  });
});

describe('parseStoryboard and parseJobState', () => {
  it('round trips a storyboard', () => {
    const sb = { version: 1, scenes: makeScenes(3), by: 'crew', at: 'now', summary: 's' };
    expect(parseStoryboard(sb)).toEqual(sb);
  });
  it('reports the failing field of a job state', () => {
    const bad = {
      id: 'a',
      title: 't',
      status: 'nope',
      brief: makeBrief(),
      createdAt: 'x',
      updatedAt: 'x'
    };
    expect(pathOf(() => parseJobState(bad))).toBe('state.status');
  });
  it('accepts a minimal valid job state', () => {
    const s = parseJobState({ id: 'a', title: 't', status: 'draft', brief: makeBrief(), createdAt: 'x', updatedAt: 'x' });
    expect(s.lastStep).toBe('brief');
    expect(s.counters.request).toBe(0);
    expect(s.requests).toEqual([]);
  });
});
