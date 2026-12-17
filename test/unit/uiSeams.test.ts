// Seams between the UI and the service found during integration: each block is one fix. Pure modules only.
import { describe, expect, it } from 'vitest';
import { TypeIssueTracker } from '../../src/ui/diagnosticsModel';

describe('scene type diagnostics tracker (R11.5)', () => {
  const a = '/jobs/j1/scenes/s1/.building/Scene.tsx';
  const b = '/jobs/j1/scenes/s1/failed/Scene.tsx';

  it('converts 1-based tsc positions to 0-based spans grouped by file', () => {
    const t = new TypeIssueTracker();
    const ch = t.update('j1', 's1', [
      { file: a, line: 3, column: 5, message: 'one' },
      { file: a, line: 1, column: 1, message: 'two' }
    ]);
    expect(ch.clear).toEqual([]);
    expect(ch.set.get(a)?.map((s) => [s.startLine, s.startColumn, s.endColumn, s.message])).toEqual([
      [2, 4, 5, 'one'],
      [0, 0, 1, 'two']
    ]);
  });

  it('moves issues to the new file and clears the old one, then clears all when the check is clean', () => {
    const t = new TypeIssueTracker();
    t.update('j1', 's1', [{ file: a, line: 1, column: 1, message: 'x' }]);
    const moved = t.update('j1', 's1', [{ file: b, line: 1, column: 1, message: 'x' }]);
    expect([...moved.set.keys()]).toEqual([b]);
    expect(moved.clear).toEqual([a]);
    const clean = t.update('j1', 's1', []);
    expect(clean.set.size).toBe(0);
    expect(clean.clear).toEqual([b]);
  });

  it('keeps other scenes and clears a removed job', () => {
    const t = new TypeIssueTracker();
    t.update('j1', 's1', [{ file: a, line: 1, column: 1, message: 'x' }]);
    t.update('j2', 's1', [{ file: '/jobs/j2/x.tsx', line: 1, column: 1, message: 'y' }]);
    expect(t.removeJob('j1').clear).toEqual([a]);
    expect(t.update('j2', 's1', []).clear).toEqual(['/jobs/j2/x.tsx']);
  });
});
