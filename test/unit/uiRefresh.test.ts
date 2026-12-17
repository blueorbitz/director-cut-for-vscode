import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { affectsJobList, Debounced, hasLiveJob, jobFolderGone } from '../../src/ui/refreshModel';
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

describe('panel survives a failed state read (D-16)', () => {
  it('closes only when the job folder is gone', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dc-gone-'));
    expect(jobFolderGone({ jobDir: () => dir }, 'j')).toBe(false);
    expect(jobFolderGone({ jobDir: () => path.join(dir, 'missing') }, 'j')).toBe(true);
    expect(jobFolderGone({ jobDir: () => { throw new Error('still starting'); } }, 'j')).toBe(true);
  });
});

describe('restart waits for running jobs (D-7)', () => {
  it('sees a job with a working run, not an interrupted or paused one', () => {
    expect(hasLiveJob([{ status: 'building', interrupted: false }])).toBe(true);
    expect(hasLiveJob([{ status: 'rendering', interrupted: false }])).toBe(true);
    expect(hasLiveJob([{ status: 'building', interrupted: true }])).toBe(false);
    expect(hasLiveJob([{ status: 'paused', interrupted: false }, { status: 'done', interrupted: false }])).toBe(false);
  });
});
