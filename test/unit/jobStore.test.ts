import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { JobStore, OwnerBusyError } from '../../src/core/jobStore';
import { SchemaError } from '../../src/core/schemas';
import { GateError, TransitionError } from '../../src/core/statusMachine';
import { makeFakeClock } from '../helpers/fakeClock';
import { makeBrief, makeScenes } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

function newStore(opts: Partial<ConstructorParameters<typeof JobStore>[0]> = {}) {
  const dataRoot = path.join(makeTempDir(), '.director-cut');
  const clock = makeFakeClock();
  const store = new JobStore({ dataRoot, clock, sessionId: 'A', pidAlive: () => true, ...opts });
  return { store, clock, dataRoot };
}

async function jobInReview(store: JobStore) {
  const job = await store.create({ title: 'Demo', brief: makeBrief() });
  await store.transition(job.id, 'understanding', 'orchestrator');
  await store.saveStoryboard(job.id, makeScenes(3), 'crew');
  await store.transition(job.id, 'storyboard_review', 'agent');
  return job.id;
}

describe('create, get, list', () => {
  it('creates a draft job with the Kiro Crew folder layout', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'My Demo', brief: makeBrief() });
    expect(job.id).toBe('my-demo');
    expect(job.status).toBe('draft');
    expect((await store.get(job.id)).title).toBe('My Demo');
    await fsp.access(path.join(store.jobDir(job.id), 'state.json'));
  });

  it('makes ids unique and lists newest first', async () => {
    const { store, clock } = newStore();
    const a = await store.create({ title: 'Same', brief: makeBrief() });
    clock.advance(1000);
    const b = await store.create({ title: 'Same', brief: makeBrief() });
    expect([a.id, b.id]).toEqual(['same', 'same-2']);
    const { jobs } = await store.list();
    expect(jobs.map((j) => j.id)).toEqual(['same-2', 'same']);
  });

  it('reports unreadable jobs instead of crashing', async () => {
    const { store } = newStore();
    const ok = await store.create({ title: 'Good', brief: makeBrief() });
    await fsp.mkdir(store.jobDir('broken'), { recursive: true });
    await fsp.writeFile(path.join(store.jobDir('broken'), 'state.json'), '{nope');
    const { jobs, invalid } = await store.list();
    expect(jobs.map((j) => j.id)).toEqual([ok.id]);
    expect(invalid[0]?.id).toBe('broken');
    expect(invalid[0]?.error).toMatch(/invalid JSON/);
  });

  it('removes a job folder', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'Gone', brief: makeBrief() });
    await store.remove(job.id);
    expect(await store.exists(job.id)).toBe(false);
  });
});

describe('transitions and gates', () => {
  it('refuses the agent for confirm and allows the user', async () => {
    const { store } = newStore();
    const id = await jobInReview(store);
    await expect(store.transition(id, 'building', 'agent')).rejects.toBeInstanceOf(TransitionError);
    await expect(store.transition(id, 'building', 'orchestrator')).rejects.toBeInstanceOf(TransitionError);
    const s = await store.transition(id, 'building', 'ui');
    expect(s.status).toBe('building');
    expect(s.confirmedAt).toBeDefined();
    expect(s.lastStep).toBe('scenes');
  });

  it('leaves the file unchanged when a transition is refused', async () => {
    const { store } = newStore();
    const id = await jobInReview(store);
    const before = await fsp.readFile(store.statePath(id), 'utf8');
    await expect(store.transition(id, 'done', 'ui')).rejects.toThrow();
    expect(await fsp.readFile(store.statePath(id), 'utf8')).toBe(before);
  });

  it('only the user can allow a third-party URL', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'T', brief: makeBrief() });
    await expect(store.allowThirdParty(job.id, 'https://example.com/x', 'agent')).rejects.toBeInstanceOf(GateError);
    await store.allowThirdParty(job.id, 'https://Example.com/x', 'ui');
    expect(await store.isThirdPartyAllowed(job.id, 'https://example.com/other')).toBe(true);
    expect(await store.isThirdPartyAllowed(job.id, 'https://evil.com')).toBe(false);
  });
});

describe('concurrency', () => {
  it('serializes parallel updates without losing any', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'C', brief: makeBrief() });
    await Promise.all(Array.from({ length: 25 }, (_, i) => store.enqueue(job.id, { type: 'ai', text: `req ${i}` })));
    const s = await store.get(job.id);
    expect(s.requests).toHaveLength(25);
    expect(new Set(s.requests.map((r) => r.id)).size).toBe(25);
    expect(s.counters.request).toBe(25);
  });
});

describe('storyboard versions', () => {
  it('numbers versions, keeps history and mirrors the newest in storyboard.json', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'S', brief: makeBrief() });
    const r1 = await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    expect(r1.storyboard.version).toBe(1);
    expect(r1.storyboard.summary).toMatch(/first storyboard/);
    const edited = makeScenes(3).map((s, i) => (i === 1 ? { ...s, narration: 'changed' } : s));
    const r2 = await store.saveStoryboard(job.id, edited, 'user');
    expect(r2.storyboard.version).toBe(2);
    expect(r2.diff.changed).toEqual(['s2']);
    expect((await store.getStoryboard(job.id))?.version).toBe(2);
    expect((await store.getStoryboard(job.id, 1))?.scenes[1]?.narration).toBe('Narration for scene 2.');
    const metas = await store.listStoryboards(job.id);
    expect(metas.map((m) => [m.version, m.by])).toEqual([
      [1, 'crew'],
      [2, 'user']
    ]);
    expect(metas[1]?.summary).toBe('changed s2');
  });

  it('only resets changed and new scenes to pending', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'R', brief: makeBrief() });
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    await store.update(job.id, (s) => {
      for (const sc of Object.values(s.scenes)) {
        sc.status = 'ready';
        sc.version = 1;
      }
    });
    const next = makeScenes(3).map((s, i) => (i === 0 ? { ...s, seconds: 20 } : s));
    const { state } = await store.saveStoryboard(job.id, next, 'user');
    expect(state.scenes.s1).toEqual({ status: 'pending', version: 1 });
    expect(state.scenes.s2?.status).toBe('ready');
    expect(state.scenes.s3?.status).toBe('ready');
  });

  it('rejects an invalid storyboard without writing anything', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'I', brief: makeBrief() });
    await expect(store.saveStoryboard(job.id, makeScenes(2), 'user')).rejects.toBeInstanceOf(SchemaError);
    expect(await store.getStoryboard(job.id)).toBeUndefined();
    expect((await store.get(job.id)).storyboardVersion).toBe(0);
  });

  it('restore creates a new version with the old content', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'V', brief: makeBrief() });
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    await store.saveStoryboard(job.id, makeScenes(4), 'user');
    const r = await store.restoreStoryboard(job.id, 1, 'user');
    expect(r.storyboard.version).toBe(3);
    expect(r.storyboard.scenes).toHaveLength(3);
    expect(r.storyboard.summary).toBe('restored version 1');
    await expect(store.restoreStoryboard(job.id, 99, 'user')).rejects.toThrow(/does not exist/);
  });
});

describe('scene versions and status', () => {
  async function jobWithScenes() {
    const ctx = newStore();
    const job = await ctx.store.create({ title: 'Sc', brief: makeBrief() });
    await ctx.store.saveStoryboard(job.id, makeScenes(3), 'crew');
    return { ...ctx, id: job.id };
  }

  it('builds in a temp folder and commits as the next version', async () => {
    const { store, id } = await jobWithScenes();
    const b1 = await store.beginSceneBuild(id, 's1');
    expect(b1.version).toBe(1);
    await fsp.writeFile(path.join(b1.tmpDir, 'scene.html'), 'v1');
    expect(await store.commitSceneBuild(id, 's1')).toBe(1);
    const b2 = await store.beginSceneBuild(id, 's1');
    expect(b2.version).toBe(2);
    await fsp.writeFile(path.join(b2.tmpDir, 'scene.html'), 'v2');
    expect(await store.commitSceneBuild(id, 's1')).toBe(2);
    expect(await fsp.readFile(path.join(store.sceneDir(id, 's1', 1), 'scene.html'), 'utf8')).toBe('v1');
    expect((await store.get(id)).scenes.s1?.version).toBe(2);
  });

  it('an interrupted build leaves the last good version intact', async () => {
    const { store, id } = await jobWithScenes();
    const b1 = await store.beginSceneBuild(id, 's1');
    await fsp.writeFile(path.join(b1.tmpDir, 'scene.html'), 'good');
    await store.commitSceneBuild(id, 's1');
    const b2 = await store.beginSceneBuild(id, 's1');
    await fsp.writeFile(path.join(b2.tmpDir, 'scene.html'), 'half writt');
    // crash here: no commit. A new build starts clean.
    const b3 = await store.beginSceneBuild(id, 's1');
    expect(b3.version).toBe(2);
    expect(await fsp.readdir(b3.tmpDir)).toEqual([]);
    expect(await fsp.readFile(path.join(store.sceneDir(id, 's1', 1), 'scene.html'), 'utf8')).toBe('good');
    await store.discardSceneBuild(id, 's1');
    await expect(store.commitSceneBuild(id, 's1')).rejects.toThrow(/No build in progress/);
  });

  it('only the user accepts, and it pins the version', async () => {
    const { store, id } = await jobWithScenes();
    await store.setSceneStatus(id, 's1', 'building', 'orchestrator');
    await store.setSceneStatus(id, 's1', 'ready', 'orchestrator');
    await expect(store.acceptScene(id, 's1', 'agent')).rejects.toBeInstanceOf(GateError);
    await expect(store.acceptScene(id, 's1', 'orchestrator')).rejects.toBeInstanceOf(GateError);
    await store.update(id, (s) => {
      s.scenes.s1!.version = 3;
    });
    const s = await store.acceptScene(id, 's1', 'ui');
    expect(s.scenes.s1).toEqual({ status: 'accepted', version: 3, acceptedVersion: 3 });
    const back = await store.setSceneStatus(id, 's1', 'pending', 'orchestrator');
    expect(back.scenes.s1?.acceptedVersion).toBeUndefined();
  });

  it('stores a failure message and clears it later', async () => {
    const { store, id } = await jobWithScenes();
    await store.setSceneStatus(id, 's2', 'building', 'orchestrator');
    const failed = await store.setSceneStatus(id, 's2', 'failed', 'orchestrator', { error: 'type error' });
    expect(failed.scenes.s2?.error).toBe('type error');
    const retry = await store.setSceneStatus(id, 's2', 'pending', 'ui');
    expect(retry.scenes.s2?.error).toBeUndefined();
  });

  it('rejects unknown scenes and impossible moves', async () => {
    const { store, id } = await jobWithScenes();
    await expect(store.setSceneStatus(id, 'zz', 'building', 'orchestrator')).rejects.toThrow(/not in job/);
    await expect(store.setSceneStatus(id, 's1', 'ready', 'orchestrator')).rejects.toThrow(/cannot go/);
  });
});

describe('request queue', () => {
  it('keeps order and survives a reload', async () => {
    const { store, dataRoot } = newStore();
    const job = await store.create({ title: 'Q', brief: makeBrief() });
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    const a = await store.enqueue(job.id, { type: 'feedback', text: 'slower', sceneId: 's2' });
    const b = await store.enqueue(job.id, { type: 'ai', text: 'shorter' });
    expect([a.id, b.id]).toEqual(['r1', 'r2']);
    expect(a.storyboardVersion).toBe(1);

    const reloaded = new JobStore({ dataRoot, sessionId: 'B' });
    expect((await reloaded.peekRequest(job.id))?.id).toBe('r1');
    await reloaded.completeRequest(job.id, 'r1');
    expect((await reloaded.peekRequest(job.id))?.id).toBe('r2');
    await reloaded.completeRequest(job.id, 'r2');
    expect(await reloaded.peekRequest(job.id)).toBeUndefined();
  });

  it('rejects an unsafe scene id', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'Q2', brief: makeBrief() });
    await expect(store.enqueue(job.id, { type: 'rebuild', text: '', sceneId: '../x' })).rejects.toThrow();
  });
});

describe('owner lock and interruption', () => {
  it('detects a stale owner and a live owner in another window', async () => {
    const alive = new Set<number>([111]);
    const { store, dataRoot } = newStore({ pidAlive: (p) => alive.has(p) });
    const job = await store.create({ title: 'O', brief: makeBrief() });
    await store.update(job.id, (s) => {
      s.status = 'building';
      s.owner = { pid: 999, sessionId: 'dead-window', at: 'x' };
    });
    let state = await store.get(job.id);
    expect(store.ownerStatus(state)).toBe('stale');
    expect(store.isInterrupted(state)).toBe(true);

    await store.acquireOwner(job.id);
    state = await store.get(job.id);
    expect(store.ownerStatus(state)).toBe('self');
    expect(store.isInterrupted(state)).toBe(false);

    await store.update(job.id, (s) => {
      s.owner = { pid: 111, sessionId: 'other-window', at: 'x' };
    });
    expect(store.ownerStatus(await store.get(job.id))).toBe('live');
    await expect(store.acquireOwner(job.id)).rejects.toBeInstanceOf(OwnerBusyError);

    const other = new JobStore({ dataRoot, sessionId: 'other-window', pidAlive: (p) => alive.has(p) });
    await other.update(job.id, (s) => {
      s.owner = { pid: 111, sessionId: 'other-window', at: 'x' };
    });
    await other.releaseOwner(job.id);
    expect((await other.get(job.id)).owner).toBeUndefined();
  });

  it('a building job with no owner counts as interrupted; a paused one does not', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'P', brief: makeBrief() });
    await store.update(job.id, (s) => {
      s.status = 'building';
    });
    expect(store.isInterrupted(await store.get(job.id))).toBe(true);
    await store.update(job.id, (s) => {
      s.status = 'paused';
    });
    expect(store.isInterrupted(await store.get(job.id))).toBe(false);
  });
});

describe('logs and events', () => {
  it('appends and reads chat and run logs', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'L', brief: makeBrief() });
    await store.appendLog(job.id, 'chat.jsonl', { kind: 'user', text: 'hi' });
    await store.appendLog(job.id, 'chat.jsonl', { kind: 'assistant', text: 'hello' });
    expect(await store.readLog(job.id, 'chat.jsonl')).toHaveLength(2);
    expect(await store.readLog(job.id, 'agent-runs.jsonl')).toEqual([]);
  });

  it('emits events and survives a throwing listener', async () => {
    const { store } = newStore();
    const seen: string[] = [];
    const off = store.onDidChange((e) => {
      seen.push(`${e.kind}:${e.jobId}`);
      throw new Error('listener bug');
    });
    const job = await store.create({ title: 'E', brief: makeBrief() });
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    off();
    await store.enqueue(job.id, { type: 'ai', text: 'x' });
    expect(seen).toEqual(['created:e', 'storyboard:e']);
  });
});
