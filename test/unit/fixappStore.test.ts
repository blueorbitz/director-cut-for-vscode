// Store-level fixes of the FIXAPP area A review findings (B-2, B-9, B-11, B-12a, B-16, B-17, C-6, C-10, C-11).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BuildSupersededError, JobStore, OWNER_STALE_MS, OwnerBusyError, StoryboardConflictError } from '../../src/core/jobStore';
import { makeFakeClock } from '../helpers/fakeClock';
import { makeBrief, makeScenes } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

function newStore(opts: Partial<ConstructorParameters<typeof JobStore>[0]> = {}) {
  const dataRoot = path.join(makeTempDir(), '.director-cut');
  const clock = makeFakeClock();
  const store = new JobStore({ dataRoot, clock, sessionId: 'A', pidAlive: () => true, ...opts });
  return { store, clock, dataRoot };
}

describe('B-2 concurrent create', () => {
  it('gives two parallel creates with the same title different ids and keeps both jobs', async () => {
    const { store } = newStore();
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => store.create({ title: 'Demo', brief: makeBrief() })));
    const ids = [a?.id, b?.id, c?.id].sort();
    expect(new Set(ids).size).toBe(3);
    const { jobs, invalid } = await store.list();
    expect(jobs.map((j) => j.id).sort()).toEqual(ids);
    expect(invalid).toEqual([]);
  });

  it('refuses an explicit id that exists', async () => {
    const { store } = newStore();
    await store.create({ title: 'x', brief: makeBrief(), id: 'fixed' });
    await expect(store.create({ title: 'y', brief: makeBrief(), id: 'fixed' })).rejects.toThrow(/already exists/);
  });
});

describe('B-12a removed jobs stay removed', () => {
  it('a late appendLog does not bring the folder back', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'Demo', brief: makeBrief() });
    await store.remove(job.id);
    await store.appendLog(job.id, 'agent-runs.jsonl', { late: true });
    await expect(fsp.access(store.jobDir(job.id))).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await store.list()).invalid).toEqual([]);
  });
});

describe('C-11 / B-16b crash between the storyboard writes', () => {
  it('reads the version state.json names even when the storyboard.json mirror is behind', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'Demo', brief: makeBrief() });
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    const stale = await fsp.readFile(store.storyboardPath(job.id), 'utf8');
    const scenes2 = makeScenes(3).map((s, i) => (i === 0 ? { ...s, title: 'Changed' } : s));
    await store.saveStoryboard(job.id, scenes2, 'user');
    // Crash after state.json, before the mirror: put the old mirror back.
    await fsp.writeFile(store.storyboardPath(job.id), stale, 'utf8');
    const sb = await store.getStoryboard(job.id);
    expect(sb?.version).toBe(2);
    expect(sb?.scenes[0]?.title).toBe('Changed');
  });

  it('never shows a storyboard ahead of state.json (version file written, state not)', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'Demo', brief: makeBrief() });
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    const orphan = { version: 2, scenes: makeScenes(4), by: 'user', at: 'x', summary: 'orphan' };
    await fsp.writeFile(path.join(store.versionsDir(job.id), '2.json'), JSON.stringify(orphan), 'utf8');
    await fsp.writeFile(store.storyboardPath(job.id), JSON.stringify(orphan), 'utf8');
    expect((await store.getStoryboard(job.id))?.version).toBe(1);
    // The next save simply takes version 2 again.
    const saved = await store.saveStoryboard(job.id, makeScenes(3), 'user');
    expect(saved.storyboard.version).toBe(2);
    expect((await store.getStoryboard(job.id))?.scenes).toHaveLength(3);
  });
});

describe('B-17 expectedVersion', () => {
  it('fails a save made on an older version and keeps the newer one', async () => {
    const { store } = newStore();
    const job = await store.create({ title: 'Demo', brief: makeBrief() });
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    const user = makeScenes(3).map((s, i) => (i === 1 ? { ...s, title: 'User edit' } : s));
    await store.saveStoryboard(job.id, user, 'user');
    await expect(store.saveStoryboard(job.id, makeScenes(3), 'crew', undefined, { expectedVersion: 1 })).rejects.toBeInstanceOf(StoryboardConflictError);
    expect((await store.getStoryboard(job.id))?.scenes[1]?.title).toBe('User edit');
    await expect(store.saveStoryboard(job.id, makeScenes(3), 'crew', undefined, { expectedVersion: 2 })).resolves.toBeTruthy();
  });
});

describe('B-9 / B-11 scene commit', () => {
  async function building() {
    const t = newStore();
    const job = await t.store.create({ title: 'Demo', brief: makeBrief() });
    await t.store.saveStoryboard(job.id, makeScenes(3), 'crew');
    await t.store.setSceneStatus(job.id, 's1', 'building', 'orchestrator');
    const { tmpDir } = await t.store.beginSceneBuild(job.id, 's1');
    await fsp.writeFile(path.join(tmpDir, 'scene.html'), 'x', 'utf8');
    return { ...t, id: job.id, tmpDir };
  }

  it('drops the build when the scene was edited while building', async () => {
    const t = await building();
    const edited = makeScenes(3).map((s) => (s.id === 's1' ? { ...s, narration: 'new words' } : s));
    await t.store.saveStoryboard(t.id, edited, 'user');
    await expect(t.store.commitSceneBuild(t.id, 's1', { requireStatus: 'building' })).rejects.toBeInstanceOf(BuildSupersededError);
    expect(await fsp.readdir(t.store.sceneRoot(t.id, 's1'))).toEqual([]);
    const s = await t.store.get(t.id);
    expect(s.scenes.s1).toMatchObject({ status: 'pending', version: 0 });
  });

  it('drops the build when the scene was removed and creates no version folder', async () => {
    const t = await building();
    const without = makeScenes(4).filter((s) => s.id !== 's1');
    await t.store.saveStoryboard(t.id, without, 'user');
    await expect(t.store.commitSceneBuild(t.id, 's1', { requireStatus: 'building' })).rejects.toBeInstanceOf(BuildSupersededError);
    expect(await fsp.readdir(t.store.sceneRoot(t.id, 's1'))).toEqual([]);
  });

  it('still commits when the scene is building', async () => {
    const t = await building();
    expect(await t.store.commitSceneBuild(t.id, 's1', { requireStatus: 'building' })).toBe(1);
    expect((await t.store.get(t.id)).scenes.s1?.version).toBe(1);
  });
});

describe('C-10 / B-16a owner heartbeat', () => {
  it('a new session in the same process is busy while the owner beats, stale when it stopped', async () => {
    const t = newStore();
    const job = await t.store.create({ title: 'Demo', brief: makeBrief() });
    await t.store.acquireOwner(job.id);
    const b = new JobStore({ dataRoot: t.dataRoot, clock: t.clock, sessionId: 'B', pidAlive: () => true });
    await expect(b.acquireOwner(job.id)).rejects.toBeInstanceOf(OwnerBusyError);
    t.clock.advance(OWNER_STALE_MS - 1000);
    await t.store.touchOwner(job.id);
    t.clock.advance(OWNER_STALE_MS - 1000);
    await expect(b.acquireOwner(job.id)).rejects.toBeInstanceOf(OwnerBusyError);
    t.clock.advance(OWNER_STALE_MS + 1000);
    expect(b.ownerStatus(await b.get(job.id))).toBe('stale');
    const state = await b.acquireOwner(job.id);
    expect(state.owner?.sessionId).toBe('B');
  });

  it('touchOwner leaves another session\'s owner record alone', async () => {
    const t = newStore();
    const job = await t.store.create({ title: 'Demo', brief: makeBrief() });
    const b = new JobStore({ dataRoot: t.dataRoot, clock: t.clock, sessionId: 'B', pidAlive: () => true });
    await b.acquireOwner(job.id);
    t.clock.advance(5000);
    await t.store.touchOwner(job.id);
    expect((await t.store.get(job.id)).owner?.at).toBe('2026-01-01T00:00:00.000Z');
  });
});
