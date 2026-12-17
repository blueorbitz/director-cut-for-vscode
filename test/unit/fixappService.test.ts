// FIXAPP area A, service level: B-1/D-2 (storyboard.json written outside the store), B-7, B-8, B-10, B-12b/c, B-13,
// B-14, B-15 and D-7 (frozen configuration of a running job).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService, describeBriefChange } from '../../src/app/jobService';
import type { JobService } from '../../src/app/jobService';
import type { JobEvent, UriMapper } from '../../src/app/jobServiceApi';
import { AI_CHANGE_FILE } from '../../src/agent/tools/storyboardTools';
import { autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import type { Harness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

const uris: UriMapper = { toWebviewUri: (p) => `webview:${p.replace(/\\/g, '/')}` };

function boot(h: Harness = makeHarness()): { h: Harness; svc: JobService; events: JobEvent[] } {
  const svc = createJobService(h.deps, h.options) as JobService;
  const events: JobEvent[] = [];
  svc.onDidChange((e) => events.push(e));
  return { h, svc, events };
}
const brief = (over = {}) => makeBrief({ source: { type: 'none', value: '' }, ...over });

async function reviewed(t: ReturnType<typeof boot>): Promise<string> {
  const id = await jobBuilding(t.h, fauxScenes(3));
  await t.svc.startBuilding(id);
  await t.svc.whenIdle(id);
  expect((await t.h.store.get(id)).status).toBe('scenes_review');
  return id;
}

const readMirror = async (t: ReturnType<typeof boot>, id: string) => JSON.parse(await fsp.readFile(t.h.store.storyboardPath(id), 'utf8')) as { version: number; scenes: Array<Record<string, unknown>> };

describe('B-1 / D-2 storyboard.json written outside the store', () => {
  it('a valid edit becomes a new version, changed scenes are pending and rebuilt, the file is rewritten from the store', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    const file = await readMirror(t, id);
    file.scenes[1] = { ...file.scenes[1], title: 'Edited in the JSON editor', narration: 'password=hunter2hunter2 in narration' };
    await fsp.writeFile(t.h.store.storyboardPath(id), JSON.stringify(file, null, 2), 'utf8');

    const res = await t.svc.syncStoryboardFile(id);
    expect(res.result).toBe('saved');
    await t.svc.whenIdle(id);

    const state = await t.h.store.get(id);
    expect(state.storyboardVersion).toBe(2);
    expect(await t.h.store.listStoryboards(id)).toHaveLength(2);
    const sb = await t.h.store.getStoryboard(id);
    expect(sb?.by).toBe('user');
    expect(sb?.scenes[1]?.title).toBe('Edited in the JSON editor');
    expect(JSON.stringify(sb)).not.toContain('hunter2hunter2'); // redacted on the way in
    expect(state.status).toBe('scenes_review'); // rebuilt s2 only, back to review
    expect(state.scenes.s2?.version).toBe(2);
    expect(state.scenes.s1?.version).toBe(1);
    expect((await readMirror(t, id)).version).toBe(2);
    expect((await t.svc.syncStoryboardFile(id)).result).toBe('unchanged');
  });

  it('a new scene in the file is built, and the final cut is not blocked by a scene without state', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    const file = await readMirror(t, id);
    file.scenes.push({ id: 's9', title: 'Added by hand', kind: 'faux', seconds: 6, narration: 'More.' });
    await fsp.writeFile(t.h.store.storyboardPath(id), JSON.stringify(file), 'utf8');
    expect((await t.svc.syncStoryboardFile(id)).result).toBe('saved');
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).scenes.s9).toMatchObject({ status: 'ready', version: 1 });
  });

  it('is refused while the final cut renders: the file is put back from the store', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    for (const s of ['s1', 's2', 's3']) await t.svc.acceptScene(id, s);
    t.h.ports.hold('render.finalCut');
    await t.svc.makeFinalCut(id);
    await t.h.ports.waitForCalls('render.finalCut', 1);
    const file = await readMirror(t, id);
    file.scenes[0] = { ...file.scenes[0], title: 'Sneaky' };
    await fsp.writeFile(t.h.store.storyboardPath(id), JSON.stringify(file), 'utf8');
    const res = await t.svc.syncStoryboardFile(id);
    expect(res.result).toBe('refused');
    expect(res.message).toContain('locked');
    expect((await readMirror(t, id)).scenes[0]?.title).toBe('Scene 1');
    expect((await t.h.store.get(id)).storyboardVersion).toBe(1);
    t.h.ports.release('render.finalCut');
    await t.svc.whenIdle(id);
  });

  it('an invalid file is reported and left alone; a stale or missing mirror is rewritten', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    await fsp.writeFile(t.h.store.storyboardPath(id), '{ "scenes": [', 'utf8');
    expect((await t.svc.syncStoryboardFile(id)).result).toBe('invalid');
    expect(await fsp.readFile(t.h.store.storyboardPath(id), 'utf8')).toBe('{ "scenes": [');
    await fsp.rm(t.h.store.storyboardPath(id));
    expect((await t.svc.syncStoryboardFile(id)).result).toBe('restored');
    expect((await readMirror(t, id)).version).toBe(1);
    // A crash left the mirror at version 1 while state.json says 2.
    const old = await fsp.readFile(t.h.store.storyboardPath(id), 'utf8');
    await t.svc.saveStoryboard(id, (await t.h.store.getStoryboard(id))!.scenes.map((s, i) => (i === 0 ? { ...s, title: 'v2' } : s)));
    await t.svc.whenIdle(id);
    await fsp.writeFile(t.h.store.storyboardPath(id), old, 'utf8');
    expect((await t.svc.syncStoryboardFile(id)).result).toBe('restored');
    expect((await readMirror(t, id)).version).toBe(2);
    expect((await t.h.store.get(id)).storyboardVersion).toBe(2);
  });

  it('an edit made while the scene is building drops that build instead of committing old content', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.h.ports.hold('scene.bundleAndStill');
    await t.svc.startBuilding(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    const file = await readMirror(t, id);
    file.scenes[0] = { ...file.scenes[0], narration: 'Changed while building' };
    await fsp.writeFile(t.h.store.storyboardPath(id), JSON.stringify(file), 'utf8');
    expect((await t.svc.syncStoryboardFile(id)).result).toBe('saved');
    t.h.ports.release('scene.bundleAndStill');
    await t.svc.whenIdle(id);
    const state = await t.h.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(state.scenes.s1).toMatchObject({ status: 'ready', version: 1 });
    expect(await fsp.readdir(t.h.store.sceneRoot(id, 's1'))).toEqual(['v1']);
    expect(t.h.logs.error).toEqual([]);
  });
});

describe('B-8 Keep/Undo marker', () => {
  it('a user save clears the marker, so Undo cannot restore over newer edits', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    await t.h.store.transition(id, 'paused', 'ui');
    const scenes = (await t.h.store.getStoryboard(id))!.scenes;
    await t.h.store.saveStoryboard(id, scenes.map((s, i) => (i === 0 ? { ...s, title: 'AI title' } : s)), 'crew');
    await fsp.writeFile(path.join(t.h.store.jobDir(id), AI_CHANGE_FILE), JSON.stringify({ fromVersion: 1, toVersion: 2 }), 'utf8');
    await t.svc.saveStoryboard(id, scenes.map((s, i) => (i === 1 ? { ...s, title: 'My title' } : s)));
    await expect(fsp.access(path.join(t.h.store.jobDir(id), AI_CHANGE_FILE))).rejects.toBeTruthy();
    await expect(t.svc.undoAiChange(id)).rejects.toThrow('no AI change');
  });

  it('Undo is refused when the storyboard moved on since the marker', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    await t.h.store.transition(id, 'paused', 'ui');
    const scenes = (await t.h.store.getStoryboard(id))!.scenes;
    await t.h.store.saveStoryboard(id, scenes, 'crew'); // v2
    await t.h.store.saveStoryboard(id, scenes.map((s, i) => (i === 0 ? { ...s, title: 'later' } : s)), 'user'); // v3
    await fsp.writeFile(path.join(t.h.store.jobDir(id), AI_CHANGE_FILE), JSON.stringify({ fromVersion: 1, toVersion: 2 }), 'utf8');
    await expect(t.svc.undoAiChange(id)).rejects.toThrow('Undo would drop your newer edits');
    expect((await t.h.store.get(id)).storyboardVersion).toBe(3);
  });
});

describe('B-7 cancel', () => {
  it('refuses to cancel a done, failed or cancelled job with a readable message', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    await t.h.store.transition(id, 'cancelled', 'ui');
    await expect(t.svc.cancel(id)).rejects.toThrow('A cancelled job cannot be cancelled');
    const id2 = await jobBuilding(t.h, fauxScenes(3));
    await t.h.store.transition(id2, 'failed', 'orchestrator', { error: 'x' });
    await expect(t.svc.cancel(id2)).rejects.toThrow(/failed job cannot be cancelled/);
  });

  it('a rendering job with no live final cut can be cancelled back to scenes_review', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    for (const s of ['s1', 's2', 's3']) await t.svc.acceptScene(id, s);
    await t.h.store.transition(id, 'rendering', 'ui'); // as left behind by a crash
    await t.svc.cancel(id);
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
  });

  it('keeps the status and says so when the run does not stop in time', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    // Orchestrator.cancel answers false when the run did not stop within CANCEL_WAIT_MS.
    (t.svc as unknown as { orch: { cancel: () => Promise<boolean> } }).orch.cancel = () => Promise.resolve(false);
    await expect(t.svc.cancel(id)).rejects.toThrow('still stopping');
    expect((await t.h.store.get(id)).status).toBe('building');
  });
});

describe('B-10 brief edits reach the crew', () => {
  it('a brief edit while scenes are in review queues an ai request that edits the storyboard and rebuilds', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    await t.svc.saveBrief(id, brief({ text: 'A different idea for the whole video' }));
    await t.svc.whenIdle(id);
    const runs = (await t.h.store.readLog(id, 'agent-runs.jsonl')) as Array<{ role: string }>;
    expect(runs.some((r) => r.role === 'director')).toBe(true);
    expect(t.h.client.calls.some((c) => JSON.stringify(c).includes('The brief changed'))).toBe(true);
    expect((await t.h.store.get(id)).requests).toEqual([]);
  });

  it('nothing is queued when no field the crew reads changed', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    const before = t.h.client.calls.length;
    await t.svc.saveBrief(id, (await t.h.store.get(id)).brief);
    await t.svc.whenIdle(id);
    expect(t.h.client.calls.length).toBe(before);
  });

  it('describeBriefChange lists only what changed', () => {
    const a = brief();
    expect(describeBriefChange(a, a)).toBeUndefined();
    const text = describeBriefChange(a, { ...a, tone: 'loud', lengthSeconds: 90 });
    expect(text).toContain('tone: loud');
    expect(text).toContain('length in seconds');
    expect(text).not.toContain('audience');
  });
});

describe('B-12 leftovers', () => {
  it('a failed re-render leaves no final.mp4 behind', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    for (const s of ['s1', 's2', 's3']) await t.svc.acceptScene(id, s);
    await t.svc.makeFinalCut(id);
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).status).toBe('done');
    expect((await t.svc.listJobs()).jobs[0]?.hasOutput).toBe(true);
    await t.svc.reopen(id);
    t.h.ports.failNext('render.finalCut', new Error('render exploded'));
    await t.svc.makeFinalCut(id);
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
    expect((await t.svc.listJobs()).jobs[0]?.hasOutput).toBe(false);
  });

  it('reopening a done job starts the work queued while it was done', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    for (const s of ['s1', 's2', 's3']) await t.svc.acceptScene(id, s);
    await t.svc.makeFinalCut(id);
    await t.svc.whenIdle(id);
    await t.h.store.enqueue(id, { type: 'rebuild', sceneId: 's1', text: '' });
    await t.svc.reopen(id);
    await t.svc.whenIdle(id);
    const state = await t.h.store.get(id);
    expect(state.requests).toEqual([]);
    expect(state.scenes.s1?.version).toBe(2);
  });
});

describe('B-13 chat with an already aborted signal', () => {
  it('runs no model turn and writes nothing; a normal turn removes its listener', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    const calls = t.h.client.calls.length;
    const ac = new AbortController();
    ac.abort();
    await t.svc.chatSend(id, 'hello?', { signal: ac.signal });
    expect(t.h.client.calls.length).toBe(calls);
    expect((await t.svc.getChat(id)).filter((e) => e.kind === 'user')).toEqual([]);

    const live = new AbortController();
    let added = 0;
    let removed = 0;
    const add = live.signal.addEventListener.bind(live.signal);
    const rem = live.signal.removeEventListener.bind(live.signal);
    live.signal.addEventListener = ((...a: Parameters<typeof add>) => {
      added++;
      return add(...a);
    }) as typeof add;
    live.signal.removeEventListener = ((...a: Parameters<typeof rem>) => {
      removed++;
      return rem(...a);
    }) as typeof rem;
    await t.svc.chatSend(id, 'status please', { signal: live.signal });
    expect(added).toBe(1);
    expect(removed).toBe(1);
  });
});

describe('B-14 sign-in handles', () => {
  it('a second sign-in cancels the first browser; a failed ready is cleaned up', async () => {
    const t = boot();
    const id = await jobBuilding(t.h, fauxScenes(3), brief({ authSite: 'http://localhost:3000/login' }));
    await t.svc.signIn(id);
    await t.svc.signIn(id);
    expect(t.h.ports.count('auth.signIn')).toBe(2);
    expect(t.h.ports.count('auth.cancel')).toBe(1);

    const failing = boot();
    const id2 = await jobBuilding(failing.h, fauxScenes(3), brief({ authSite: 'http://localhost:3000/login' }));
    const real = failing.h.ports.auth.signIn.bind(failing.h.ports.auth);
    (failing.h.ports.auth as { signIn: unknown }).signIn = (...a: Parameters<typeof real>) => ({ ...real(...a), ready: Promise.reject(new Error('no browser')) });
    await expect(failing.svc.signIn(id2)).rejects.toThrow('no browser');
    await expect(failing.svc.confirmSignedIn(id2)).rejects.toThrow('No sign-in is open');
    expect(failing.h.ports.count('auth.cancel')).toBe(1);
  });
});

describe('B-15 reopening a failed job', () => {
  it('goes to building and builds the scenes the failure left pending', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await reviewed(t);
    // A run died after s1: s2 and s3 are pending again, the job failed.
    await t.h.store.saveStoryboard(id, (await t.h.store.getStoryboard(id))!.scenes.map((s) => (s.id === 's3' ? { ...s, narration: 'new' } : s)), 'user');
    await t.h.store.transition(id, 'building', 'ui');
    await t.h.store.transition(id, 'failed', 'orchestrator', { error: 'boom' });
    await t.svc.reopen(id);
    await t.svc.whenIdle(id);
    const state = await t.h.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(state.scenes.s3).toMatchObject({ status: 'ready', version: 2 });
  });
});

describe('D-7 a running job keeps the configuration it started with', () => {
  it('applyConfig changes only what starts afterwards', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    const providers = () => t.h.ports.callsOf('voice.synthesize').map((c) => (c.args[0] as { provider: string }).provider);
    t.h.ports.hold('scene.bundleAndStill');
    await t.svc.startBuilding(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    expect(t.svc.isBusy()).toBe(true);
    const next = structuredClone(t.h.deps.config);
    next.config.voice.provider = 'none';
    t.svc.applyConfig(next);
    t.h.ports.release('scene.bundleAndStill');
    await t.svc.whenIdle(id);
    expect(t.svc.isBusy()).toBe(false);
    const first = t.h.deps.config.config.voice.provider;
    expect(providers()).toEqual([first, first, first]);
    // The next run sees the new configuration.
    await t.svc.editNarration(id, 's1', 'Fresh words for the first scene.');
    await t.svc.whenIdle(id);
    expect(providers().at(-1)).toBe('none');
  });

  it('does not abort a running build when applyConfig is called', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.h.ports.hold('scene.bundleAndStill');
    await t.svc.startBuilding(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    t.svc.applyConfig(structuredClone(t.h.deps.config));
    t.h.ports.release('scene.bundleAndStill');
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
    expect(await t.svc.getJobView(id, uris)).toMatchObject({ status: 'scenes_review' });
  });
});
