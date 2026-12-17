// D-7: a config edit or a trust grant must not tear down a running build.
import { describe, expect, it } from 'vitest';
import { DeferredRestart, hasLiveWork } from '../../src/ui/deferredRestart';
import { FakeJobService } from '../helpers/fakeJobService';

describe('hasLiveWork', () => {
  it('is true only for a job that is understanding, building or rendering right now', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'a', status: 'storyboard_review' });
    fake.addJob({ id: 'b', status: 'paused' });
    fake.addJob({ id: 'c', status: 'building', interrupted: true });
    expect(await hasLiveWork(fake)).toBe(false);
    for (const status of ['understanding', 'building', 'rendering'] as const) {
      fake.addJob({ id: `live-${status}`, status });
      expect(await hasLiveWork(fake), status).toBe(true);
      fake.jobs.delete(`live-${status}`);
    }
  });

  it('is false when the service is not running', async () => {
    expect(await hasLiveWork({ listJobs: () => Promise.reject(new Error('unavailable')) })).toBe(false);
  });
});

describe('DeferredRestart', () => {
  function setup(busy: boolean) {
    const state = { busy, restarts: 0, deferred: 0 };
    const d = new DeferredRestart({
      isBusy: () => Promise.resolve(state.busy),
      restart: () => {
        state.restarts++;
        return Promise.resolve();
      },
      onDeferred: () => void state.deferred++
    });
    return { state, d };
  }

  it('restarts at once when nothing is running', async () => {
    const { state, d } = setup(false);
    await d.request();
    expect(state.restarts).toBe(1);
    expect(state.deferred).toBe(0);
  });

  it('does not restart while a job runs, says so once, and restarts when the job ends', async () => {
    const { state, d } = setup(true);
    await d.request();
    await d.request();
    expect(state.restarts).toBe(0);
    expect(state.deferred).toBe(1);
    expect(d.isWaiting).toBe(true);
    await d.recheck();
    expect(state.restarts).toBe(0);
    state.busy = false;
    await d.recheck();
    await d.recheck();
    expect(state.restarts).toBe(1);
    expect(d.isWaiting).toBe(false);
  });

  it('a recheck with nothing waiting does nothing', async () => {
    const { state, d } = setup(false);
    await d.recheck();
    expect(state.restarts).toBe(0);
  });

  it('a request that arrives when idle clears an older waiting one', async () => {
    const { state, d } = setup(true);
    await d.request();
    state.busy = false;
    await d.request();
    expect(state.restarts).toBe(1);
    await d.recheck();
    expect(state.restarts).toBe(1);
  });
});
