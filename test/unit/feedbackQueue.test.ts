// Feedback sent while scenes build is queued, shown as queued, and runs after the current scene.
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import type { JobEvent } from '../../src/app/jobServiceApi';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { autoPilot } from '../helpers/fakeModel';

const uris = { toWebviewUri: (p: string) => `w:${p}` };

describe('feedback queue', () => {
  it('a paused build shows the feedback as queued and runs it on Resume', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    const events: JobEvent[] = [];
    svc.onDidChange((e) => events.push(e));
    autoPilot(h.client);
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.startBuilding(id);
    await svc.whenIdle(id);
    // Scenes are built. Put the job back to building and pause it, so nothing runs the queue yet.
    await h.store.transition(id, 'building', 'ui');
    await svc.pause(id);
    await svc.feedback(id, 's2', 'slower please');
    const view = await svc.getJobView(id, uris);
    expect(view.storyboard?.scenes.find((s) => s.id === 's2')?.queued).toBe('feedback');
    const note = events.find((e) => e.kind === 'queued');
    expect(note?.message).toMatch(/Feedback for .* is queued/);
    expect(note?.message).toContain('press Resume');
    await svc.resume(id);
    await svc.whenIdle(id);
    const after = await svc.getJobView(id, uris);
    const s2 = after.storyboard?.scenes.find((s) => s.id === 's2');
    expect(s2?.queued).toBeUndefined();
    expect(s2?.version).toBe(2);
  });

  it('feedback on a finished build starts it at once and says so', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    const events: JobEvent[] = [];
    svc.onDidChange((e) => events.push(e));
    autoPilot(h.client);
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.startBuilding(id);
    await svc.whenIdle(id);
    await svc.feedback(id, 's3', 'brighter');
    expect(events.some((e) => e.kind === 'queued')).toBe(true);
    await svc.whenIdle(id);
    const s3 = (await svc.getJobView(id, uris)).storyboard?.scenes.find((s) => s.id === 's3');
    expect(s3?.version).toBe(2);
    expect(s3?.queued).toBeUndefined();
  });
});
