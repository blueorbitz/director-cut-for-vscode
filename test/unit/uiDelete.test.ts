import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import type { JobEvent } from '../../src/app/jobServiceApi';
import { makeHarness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

describe('deleting jobs (D-15)', () => {
  it('deletes a job whose state.json cannot be read, and reports removal', async () => {
    const h = makeHarness();
    const job = await h.store.create({ title: 'Broken', brief: makeBrief() });
    await fsp.writeFile(path.join(h.store.jobDir(job.id), 'state.json'), '{ not json', 'utf8');
    const svc = createJobService(h.deps, h.options);
    const events: JobEvent[] = [];
    svc.onDidChange((e) => events.push(e));
    expect((await svc.listJobs()).invalid.map((i) => i.id)).toEqual([job.id]);
    const trashed: string[] = [];
    await svc.deleteJob(job.id, { trash: async (dir) => void trashed.push(dir) });
    expect(trashed).toEqual([h.store.jobDir(job.id)]);
    expect(events.some((e) => e.kind === 'removed' && e.jobId === job.id)).toBe(true);
  });

  it('still refuses an id that has no folder', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    await expect(svc.deleteJob('nope-1234', { trash: async () => undefined })).rejects.toThrow();
  });
});