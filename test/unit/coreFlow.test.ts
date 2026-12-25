import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { JobStore } from '../../src/core/jobStore';
import { buildCues, toSrt } from '../../src/core/subtitles';
import { makeBrief, makeScenes } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

describe('core flow: brief to final cut, with reloads', () => {
  it('walks the whole status path and keeps the Kiro Crew folder layout', async () => {
    const dataRoot = path.join(makeTempDir(), '.director-cut');
    const store = new JobStore({ dataRoot, sessionId: 'A', pidAlive: () => true });

    const job = await store.create({ title: 'Checkout flow', brief: makeBrief() });
    await store.transition(job.id, 'understanding', 'ui');
    await store.acquireOwner(job.id);
    await store.saveStoryboard(job.id, makeScenes(3), 'crew');
    await store.transition(job.id, 'storyboard_review', 'agent');
    await store.transition(job.id, 'building', 'ui');

    for (const sc of ['s1', 's2', 's3']) {
      await store.setSceneStatus(job.id, sc, 'building', 'orchestrator');
      const b = await store.beginSceneBuild(job.id, sc);
      await fsp.writeFile(path.join(b.tmpDir, 'scene.html'), `// ${sc}`);
      await store.commitSceneBuild(job.id, sc);
      await store.setSceneStatus(job.id, sc, 'ready', 'orchestrator');
    }
    await store.transition(job.id, 'scenes_review', 'orchestrator');

    // reload from disk in a "new window"
    const reloaded = new JobStore({ dataRoot, sessionId: 'B', pidAlive: () => true });
    for (const sc of ['s1', 's2', 's3']) await reloaded.acceptScene(job.id, sc, 'ui');
    await reloaded.transition(job.id, 'rendering', 'ui');
    await reloaded.transition(job.id, 'done', 'orchestrator');

    const final = await reloaded.get(job.id);
    expect(final.status).toBe('done');
    expect(final.lastStep).toBe('final');
    expect(Object.values(final.scenes).every((s) => s.status === 'accepted' && s.acceptedVersion === 1)).toBe(true);

    const names = (await fsp.readdir(store.jobDir(job.id))).sort();
    expect(names).toEqual(['scenes', 'state.json', 'storyboard.json', 'storyboard.versions']);
    expect((await fsp.readdir(path.join(store.jobDir(job.id), 'scenes', 's1'))).sort()).toEqual(['v1']);

    const sb = await reloaded.getStoryboard(job.id);
    const srt = toSrt(buildCues((sb?.scenes ?? []).map((s) => ({ id: s.id, narration: s.narration, seconds: s.seconds }))));
    expect(srt.startsWith('1\n00:00:00,000 --> 00:00:10,000\nNarration for scene 1.')).toBe(true);
  });
});
