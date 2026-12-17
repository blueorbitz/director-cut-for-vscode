import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { affectsJobList, Debounced } from '../../src/ui/refreshModel';
import { makeHarness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

describe('tree and status refresh (D-14)', () => {
  it('ignores events that cannot change a job row', () => {
    for (const k of ['progress', 'chat', 'typeIssues', 'warning'] as const) expect(affectsJobList(k)).toBe(false);
    for (const k of ['created', 'removed', 'state', 'storyboard', 'scene', 'finished', 'error'] as const) expect(affectsJobList(k)).toBe(true);
  });

  it('runs once after a burst', () => {
    const pending = new Map<number, () => void>();
    let n = 0;
    let runs = 0;
    const d = new Debounced(
      () => (runs += 1),
      150,
      { set: (cb) => (pending.set(++n, cb), n), clear: (h) => void pending.delete(h as number) }
    );
    for (let i = 0; i < 20; i++) d.call();
    expect(pending.size).toBe(1);
    [...pending.values()][0]?.();
    expect(runs).toBe(1);
    pending.clear();
    d.call();
    d.dispose();
    expect(pending.size).toBe(0);
  });

  it('lists 50 jobs in under a second (R21.2)', async () => {
    const h = makeHarness();
    for (let i = 0; i < 50; i++) await h.store.create({ title: "Job " + String(i), brief: makeBrief() });
    const svc = createJobService(h.deps, h.options);
    const t0 = Date.now();
    const { jobs } = await svc.listJobs();
    expect(jobs).toHaveLength(50);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});