import { describe, expect, it } from 'vitest';
import { stopAfter, stopBefore } from '../../src/app/autoLoop';
import { createJobService } from '../../src/app/jobService';
import { DEFAULT_SCENE_SETTINGS, type SceneSettings, type UriMapper } from '../../src/app/jobServiceApi';
import { parseRequest } from '../../src/core/schemas';
import { autoPilot, makeModel, say, type SendCall } from '../helpers/fakeModel';
import { makeHarness } from '../helpers/appHarness';
import { renderer } from '../helpers/checkFrames';
import { makeBrief } from '../helpers/fixtures';

const uris: UriMapper = { toWebviewUri: (p) => p };
const builder = makeModel({ id: 'builder', vendor: 'fake', name: 'Builder' });
const sees = makeModel({ id: 'eyes', vendor: 'fake', name: 'Eyes', imageInput: true });
const fixes = [{ where: 'Title (h1)', problem: 'small', now: '18px', target: '40px bold' }];

describe('stop rules (scene-polish R2, scene-quality R8.6)', () => {
  const st = (o: Partial<{ calls: number; rounds: number; loopStopped: boolean }> = {}) => ({
    calls: o.calls ?? 0,
    scenes: { s1: { rounds: o.rounds ?? 0, lastScore: null } },
    ...(o.loopStopped ? { loopStopped: true } : {})
  });
  it('before a round: Stop, the job limit and two rounds per scene', () => {
    expect(stopBefore(st(), 's1', 6)).toBeUndefined();
    expect(stopBefore(st({ loopStopped: true }), 's1', 6)).toBe('user');
    expect(stopBefore(st({ calls: 6 }), 's1', 6)).toBe('jobLimit');
    expect(stopBefore(st({ rounds: 2 }), 's1', 6)).toBe('sceneLimit');
    expect(stopBefore(st({ rounds: 1 }), 's1', 6)).toBeUndefined();
    expect(stopBefore(st(), 's9', 6)).toBeUndefined();
  });
  it('after a round: score 8 or more, no gain, nothing to change', () => {
    expect(stopAfter(6, null, 2)).toBeUndefined();
    expect(stopAfter(8, null, 2)).toBe('score');
    expect(stopAfter(5, 5, 2)).toBe('noGain');
    expect(stopAfter(4, 6, 2)).toBe('noGain');
    expect(stopAfter(7, 5, 2)).toBeUndefined();
    expect(stopAfter(6, null, 0)).toBe('noFixes');
    // text-only mode has no score, so only the counts stop it
    expect(stopAfter(null, 5, 2)).toBeUndefined();
  });
});

describe('feedback request fields (R2.4)', () => {
  it('parse with and without source and criticLog, and keep them', () => {
    const plain = parseRequest({ id: 'r1', type: 'feedback', text: 'x', storyboardVersion: 1, at: 'now', sceneId: 's1' });
    expect(plain.source).toBeUndefined();
    expect(plain.criticLog).toBeUndefined();
    const critic = parseRequest({ id: 'r2', type: 'feedback', text: 'x', storyboardVersion: 1, at: 'now', sceneId: 's1', source: 'critic', criticLog: 3 });
    expect(critic).toMatchObject({ source: 'critic', criticLog: 3 });
    expect(parseRequest(JSON.parse(JSON.stringify(critic)))).toEqual(critic);
    expect(parseRequest({ id: 'r3', type: 'feedback', text: 'x', at: 'now', source: 'someone' }).source).toBeUndefined();
  });
});

async function run(settings: Partial<SceneSettings['critic']>, scores: number[]) {
  const h = makeHarness({ models: [builder, sees] });
  h.ports.onCheckFrames = renderer(30);
  h.storage.data.set('directorsCut.model.current', { id: 'builder', vendor: 'fake' });
  const critic = { ...DEFAULT_SCENE_SETTINGS.critic, ...settings };
  const svc = createJobService({ ...h.deps, settings: () => ({ ...DEFAULT_SCENE_SETTINGS, critic }), roleOverrides: () => ({ critic: { id: 'eyes', vendor: 'fake' } }) }, h.options);
  const left = [...scores];
  // The critic answers from the list; the builder runs on autoPilot.
  const isCritic = (c: SendCall) => c.model.id === 'eyes';
  autoPilot(h.client);
  const pilot = h.client.fallback;
  h.client.fallback = {
    kind: 'fn',
    fn: (c) => (isCritic(c) ? say(JSON.stringify({ score: left.shift() ?? 9, summary: 's', fixes })) : pilot.kind === 'fn' ? pilot.fn(c) : pilot)
  };
  const id = await svc.createJob({ title: 'Demo', brief: makeBrief({ source: { type: 'none', value: '' } }) });
  await svc.whenIdle(id);
  await svc.confirmStoryboard(id);
  await svc.whenIdle(id);
  const criticCalls = h.client.calls.filter(isCritic).length;
  return { h, svc, id, criticCalls };
}

describe('the automatic loop (R2)', () => {
  it('is off by default: no critic call at all', async () => {
    const t = await run({}, []);
    expect(t.criticCalls).toBe(0);
  });

  it('on: reviews each scene, queues the critic feedback, rebuilds, and stops at score 8', async () => {
    const t = await run({ autoLoop: true }, [5, 9, 5, 9, 5, 9]);
    const job = await t.h.store.get(t.id);
    // 3 scenes, each: review (5) -> feedback -> rebuild -> review (9) -> stop
    expect(t.criticCalls).toBe(6);
    expect(job.scenes.s1?.version).toBe(2);
    expect(job.requests).toEqual([]);
    const view = await t.svc.getJobView(t.id, uris);
    expect(view.critic?.scenes?.s1).toEqual({ rounds: 2, maxRounds: 2, stop: 'the score reached 8' });
    expect(view.critic?.calls).toBe(6);
  });

  it('stops at two rounds per scene even when the score keeps going up', async () => {
    const t = await run({ autoLoop: true }, [3, 5, 7, 3, 5, 7, 3, 5, 7]);
    expect(t.criticCalls).toBe(6);
    expect((await t.svc.getJobView(t.id, uris)).critic?.scenes?.s1?.stop).toBe('this scene had 2 review rounds');
  });

  it('stops when the score does not improve', async () => {
    const t = await run({ autoLoop: true }, [6, 6, 6, 6, 6, 6]);
    expect((await t.svc.getJobView(t.id, uris)).critic?.scenes?.s1?.stop).toBe('the score did not improve');
  });

  it('stops at the job limit', async () => {
    const t = await run({ autoLoop: true, maxCallsPerJob: 2 }, [5, 6, 5, 6, 5, 6]);
    expect(t.criticCalls).toBe(2);
    expect((await t.svc.getJobView(t.id, uris)).critic?.scenes?.s2?.stop).toBe('the job limit of reviews was reached');
  });

  it('the critic feedback is queued with its source, and Stop ends the loop for the job', async () => {
    const t = await run({ autoLoop: true }, [9, 9, 9]);
    await t.svc.stopCriticLoop(t.id);
    const view = await t.svc.getJobView(t.id, uris);
    expect(view.critic?.loopStopped).toBe(true);
    await t.h.store.enqueue(t.id, { type: 'feedback', sceneId: 's1', text: 'x', source: 'critic', criticLog: 1 });
    expect((await t.h.store.get(t.id)).requests[0]).toMatchObject({ source: 'critic', criticLog: 1 });
    expect((await t.svc.getJobView(t.id, uris)).storyboard?.scenes.find((s) => s.id === 's1')?.queuedByCritic).toBe(true);
  });
});
