// Build all: one click builds every scene, and a model problem is retried by itself.
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { createJobService } from '../../src/app/jobService';
import { Orchestrator } from '../../src/app/orchestrator';
import { fauxScenes, jobBuilding, jobInReview, makeHarness } from '../helpers/appHarness';
import { autoPilot, fail } from '../helpers/fakeModel';

async function waitFor(fn: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out waiting for a condition');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function orch() {
  const h = makeHarness();
  const ctx = createAppContext(h.deps, h.options);
  const o = new Orchestrator(ctx);
  o.autoRetryDelaysMs = [20, 20, 20];
  return { h, o };
}

const statuses = async (h: ReturnType<typeof makeHarness>, id: string) => Object.values((await h.store.get(id)).scenes).map((s) => s.status);

describe('orchestrator keep going', () => {
  it('retries a model problem by itself and finishes every scene without Resume', async () => {
    const { h, o } = orch();
    autoPilot(h.client);
    h.client.enqueue(fail('quota', 'Rate limit'));
    h.client.enqueue(fail('quota', 'Rate limit again'));
    const id = await jobBuilding(h, fauxScenes(3));
    o.start(id);
    o.setKeepGoing(id, true);
    await o.whenIdle();
    expect(await statuses(h, id)).toEqual(['ready', 'ready', 'ready']);
    expect((await h.store.get(id)).status).toBe('scenes_review');
  });

  it('without Build all the same problem waits for the user', async () => {
    const { h, o } = orch();
    autoPilot(h.client);
    h.client.enqueue(fail('quota', 'Rate limit'));
    const id = await jobBuilding(h, fauxScenes(3));
    o.start(id);
    await waitFor(() => o.runView(id).paused);
    await new Promise((r) => setTimeout(r, 120));
    expect(o.runView(id).paused).toBe(true);
    expect((await h.store.get(id)).scenes.s1?.status).toBe('pending');
    o.resume(id);
    await o.whenIdle();
  });

  it('tells the user about the wait and stops retrying after the last attempt', async () => {
    const { h, o } = orch();
    o.autoRetryDelaysMs = [10, 10];
    autoPilot(h.client);
    for (let i = 0; i < 3; i++) h.client.enqueue(fail('quota', 'Rate limit'));
    const id = await jobBuilding(h, fauxScenes(3));
    o.start(id);
    o.setKeepGoing(id, true);
    await waitFor(() => (o.runView(id).holdMessage ?? '').includes('used up'));
    expect(o.runView(id).paused).toBe(true);
    expect(o.runView(id).keepGoing).toBe(true);
    o.resume(id);
    await o.whenIdle();
  });

  it('pause stops an automatic retry that is waiting', async () => {
    const { h, o } = orch();
    o.autoRetryDelaysMs = [60_000];
    autoPilot(h.client);
    h.client.enqueue(fail('quota', 'Rate limit'));
    const id = await jobBuilding(h, fauxScenes(3));
    o.start(id);
    o.setKeepGoing(id, true);
    await waitFor(() => (o.runView(id).holdMessage ?? '').includes('Trying again in'));
    o.pause(id);
    expect(o.runView(id).holdMessage ?? '').not.toContain('Trying again');
    await o.cancel(id);
  });
});

describe('JobService.buildAll', () => {
  it('tries failed scenes again and builds everything left in one go', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client);
    const id = await jobInReview(h, fauxScenes(3));
    await svc.confirmStoryboard(id);
    await svc.whenIdle(id);
    await h.store.setSceneStatus(id, 's2', 'pending', 'orchestrator').catch(() => undefined);
    await h.store.update(id, (s) => {
      s.scenes.s2 = { status: 'failed', version: 1, error: 'boom' };
    });
    await svc.buildAll(id);
    await svc.whenIdle(id);
    expect(await statuses(h, id)).toEqual(['ready', 'ready', 'ready']);
  });

  it('continues a paused job', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client);
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.pause(id);
    expect((await h.store.get(id)).status).toBe('paused');
    await svc.buildAll(id);
    await svc.whenIdle(id);
    expect((await h.store.get(id)).status).toBe('scenes_review');
    expect(await statuses(h, id)).toEqual(['ready', 'ready', 'ready']);
  });

  it('refuses when there is nothing to build or no confirmed storyboard', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client);
    const review = await jobInReview(h, fauxScenes(3));
    await expect(svc.buildAll(review)).rejects.toThrow('Confirm it first');
    await svc.confirmStoryboard(review);
    await svc.whenIdle(review);
    await expect(svc.buildAll(review)).rejects.toThrow('already');
  });
});
