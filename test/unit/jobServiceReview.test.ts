import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import type { JobEvent, SceneSettings, UriMapper } from '../../src/app/jobServiceApi';
import { DEFAULT_SCENE_SETTINGS } from '../../src/app/jobServiceApi';
import { criticPickKey } from '../../src/app/sceneReview';
import { GOOD_SCENE, autoPilot, hang, makeModel, say } from '../helpers/fakeModel';
import { makeHarness } from '../helpers/appHarness';
import { renderer } from '../helpers/checkFrames';
import { makeBrief } from '../helpers/fixtures';

const uris: UriMapper = { toWebviewUri: (p) => `webview:${p.replace(/\\/g, '/')}` };
const builder = makeModel({ id: 'builder', vendor: 'fake', name: 'Builder' });
const sees = makeModel({ id: 'eyes', vendor: 'fake', name: 'Eyes', imageInput: true });
const GOOD = { score: 6, summary: 'Close.', fixes: [{ where: 'Title (h1)', problem: 'small', now: '18px', target: '40px bold', how: 'fontSize' }] };

async function boot(settings: Partial<SceneSettings> = {}) {
  const h = makeHarness({ models: [builder, sees] });
  h.ports.onCheckFrames = renderer(30);
  h.storage.data.set('directorsCut.model.current', { id: 'builder', vendor: 'fake' });
  const svc = createJobService(
    { ...h.deps, settings: () => ({ ...DEFAULT_SCENE_SETTINGS, ...settings }), roleOverrides: () => ({ critic: { id: 'eyes', vendor: 'fake' } }) },
    h.options
  );
  const events: JobEvent[] = [];
  svc.onDidChange((e) => events.push(e));
  autoPilot(h.client, { sceneHtml: () => GOOD_SCENE });
  const id = await svc.createJob({ title: 'Demo', brief: makeBrief({ source: { type: 'none', value: '' } }) });
  await svc.whenIdle(id);
  await svc.confirmStoryboard(id);
  await svc.whenIdle(id);
  h.client.calls.length = 0;
  return { h, svc, id, events };
}

/** The view once the model list has loaded in the background (the first view only says it is loading). */
async function loadedView(t: Awaited<ReturnType<typeof boot>>) {
  const first = await t.svc.getJobView(t.id, uris);
  if (!first.critic?.modelsLoading) return first;
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 5));
    const v = await t.svc.getJobView(t.id, uris);
    if (!v.critic?.modelsLoading) return v;
  }
  throw new Error('the model list never loaded');
}

const sceneView = async (t: Awaited<ReturnType<typeof boot>>) => (await t.svc.getJobView(t.id, uris)).storyboard!.scenes.find((s) => s.id === 's1')!;

describe('JobService: Review with AI (scene-polish R1)', () => {
  it('returns at once, shows running, then the draft; nothing is queued for the builder', async () => {
    const t = await boot();
    t.h.client.enqueue(say(JSON.stringify(GOOD)));
    await t.svc.reviewScene(t.id, 's1');
    expect((await sceneView(t)).review).toBeTruthy();
    await t.svc.whenReviewDone(t.id, 's1');
    const v = await sceneView(t);
    expect(v.review).toMatchObject({ state: 'ready', n: 1, score: 6, summary: 'Close.', mode: 'vision' });
    expect(v.review?.draft).toBe('- Title (h1): small. Change 18px to 40px bold. (fontSize)');
    expect(v.criticLogs).toEqual([1]);
    expect((await t.h.store.get(t.id)).requests).toEqual([]);
    expect(t.events.filter((e) => e.kind === 'review' && e.sceneId === 's1').length).toBeGreaterThanOrEqual(2);
  });

  it('the job view says who builds, who reviews and how many reviews are used', async () => {
    const t = await boot({ critic: { enabled: true, autoLoop: false, maxCallsPerJob: 4 } });
    const loading = await t.svc.getJobView(t.id, uris);
    expect(loading.critic?.modelsLoading).toBe(true);
    let view = await loadedView(t);
    expect(view.critic).toEqual({
      enabled: true,
      autoLoop: false,
      calls: 0,
      maxCalls: 4,
      builder: { name: 'Builder', vision: 'unknown' },
      critic: { name: 'Eyes', vision: 'vision', source: 'settings' }
    });
    t.h.client.enqueue(say(JSON.stringify(GOOD)));
    await t.svc.reviewScene(t.id, 's1');
    await t.svc.whenReviewDone(t.id, 's1');
    view = await t.svc.getJobView(t.id, uris);
    expect(view.critic?.calls).toBe(1);
  });

  it('the critic picked for the job shows as the job pick, and can be cleared', async () => {
    const t = await boot();
    await t.svc.setCriticModel(t.id, { id: 'builder', vendor: 'fake' });
    expect(t.h.storage.data.get(criticPickKey(t.id))).toEqual({ id: 'builder', vendor: 'fake' });
    expect((await loadedView(t)).critic?.critic).toMatchObject({ name: 'Builder', source: 'job' });
    await t.svc.setCriticModel(t.id, undefined);
    expect((await loadedView(t)).critic?.critic).toMatchObject({ name: 'Eyes', source: 'settings' });
  });

  it('a failed review shows one line and keeps the box alone; applying a draft forgets it', async () => {
    const t = await boot();
    t.h.client.enqueue(say('no json here'));
    await t.svc.reviewScene(t.id, 's1');
    await t.svc.whenReviewDone(t.id, 's1');
    expect((await sceneView(t)).review).toMatchObject({ state: 'failed', error: expect.stringContaining('did not answer with JSON') });
    t.h.client.enqueue(say(JSON.stringify(GOOD)));
    await t.svc.reviewScene(t.id, 's1');
    await t.svc.whenReviewDone(t.id, 's1');
    const ready = (await sceneView(t)).review;
    expect(ready?.state).toBe('ready');
    await t.svc.reviewApplied(t.id, 's1', 99); // another review's number: not this one
    expect((await sceneView(t)).review?.state).toBe('ready');
    await t.svc.reviewApplied(t.id, 's1', ready!.n!);
    expect((await sceneView(t)).review).toBeUndefined();
  });

  it('Stop ends a running review: the view forgets it and no draft appears', async () => {
    const t = await boot();
    t.h.client.enqueue(hang());
    await t.svc.reviewScene(t.id, 's1');
    for (let i = 0; i < 200 && t.h.client.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect((await sceneView(t)).review?.state).toBe('running');
    await t.svc.cancelReview(t.id, 's1');
    await t.svc.whenReviewDone(t.id, 's1');
    expect((await sceneView(t)).review).toBeUndefined();
  });

  it('a second press while it runs does nothing', async () => {
    const t = await boot();
    t.h.client.enqueue(hang());
    await t.svc.reviewScene(t.id, 's1');
    await t.svc.reviewScene(t.id, 's1');
    for (let i = 0; i < 100 && t.h.client.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    await t.svc.cancelReview(t.id, 's1');
    await t.svc.whenReviewDone(t.id, 's1');
    expect(t.h.client.calls).toHaveLength(1);
  });

  it('criticLog gives the file and the prompt the critic was given', async () => {
    const t = await boot();
    t.h.client.enqueue(say(JSON.stringify(GOOD)));
    await t.svc.reviewScene(t.id, 's1');
    await t.svc.whenReviewDone(t.id, 's1');
    const log = await t.svc.criticLog(t.id, 's1', 1);
    expect(path.basename(log.file)).toBe('critic-1.json');
    expect(log.prompt).toContain('ROLE: critic');
    expect(await fsp.stat(log.file).then(() => true)).toBe(true);
    await expect(t.svc.criticLog(t.id, 's1', 7)).rejects.toThrow(/does not exist/);
  });

  it('a job that does not exist is an error, not a silent no-op', async () => {
    const t = await boot();
    await expect(t.svc.reviewScene('nope', 's1')).rejects.toThrow();
  });
});
