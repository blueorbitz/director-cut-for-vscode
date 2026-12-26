// Jobs made before the HyperFrames move: their Remotion scenes are found, shown, and deleted on request (R6).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { makeBrief } from '../helpers/fixtures';
import { autoPilot } from '../helpers/fakeModel';
import { makeHarness } from '../helpers/appHarness';

async function built() {
  const h = makeHarness();
  const svc = createJobService(h.deps, h.options);
  autoPilot(h.client);
  const id = await svc.createJob({ title: 'Demo', brief: makeBrief({ source: { type: 'none', value: '' } }) });
  await svc.whenIdle(id);
  await svc.confirmStoryboard(id);
  await svc.whenIdle(id);
  return { h, svc, id };
}

async function jobWithOldScenes() {
  const { h, svc, id } = await built();
  const sb = await h.store.getStoryboard(id);
  for (const s of sb?.scenes ?? []) await h.store.acceptScene(id, s.id, 'ui');
  // s1 and s3 look like scenes of the Remotion version: a Scene.tsx, no scene.html.
  for (const s of ['s1', 's3']) {
    const dir = h.store.sceneDir(id, s, 1);
    await fsp.rm(path.join(dir, 'scene.html'));
    await fsp.writeFile(path.join(dir, 'Scene.tsx'), 'export default () => null;');
    await fsp.writeFile(path.join(dir, 'scene.bundle.mjs'), '//');
    await fsp.writeFile(path.join(dir, 'narration.txt'), 'kept narration');
  }
  return { h, svc, id };
}

const view = (svc: ReturnType<typeof createJobService>, id: string) => svc.getJobView(id, { toWebviewUri: (p) => p });

describe('old scenes (R6)', () => {
  it('names them in the job view and locks the final cut', async () => {
    const { svc, id } = await jobWithOldScenes();
    const v = await view(svc, id);
    expect(v.oldScenes?.map((s) => s.split(' ')[0])).toEqual(['s1', 's3']);
    expect(v.canMakeFinalCut).toBe(false);
  });

  it('deletes only the build files, keeps the narration, voice and storyboard, and marks the scenes for a rebuild', async () => {
    const { h, svc, id } = await jobWithOldScenes();
    const dir = h.store.sceneDir(id, 's1', 1);
    const voiceBefore = await fsp.readdir(dir);
    expect(await svc.deleteOldScenes(id)).toEqual(['s1', 's3']);
    const after = await fsp.readdir(dir);
    for (const gone of ['Scene.tsx', 'props.json', 'scene.bundle.mjs', 'still.png', 'preview.mp4']) expect(after).not.toContain(gone);
    expect(await fsp.readFile(path.join(dir, 'narration.txt'), 'utf8')).toBe('kept narration');
    for (const kept of ['cues.json', 'meta.json', 'voice.wav'].filter((f) => voiceBefore.includes(f))) expect(after).toContain(kept);
    const state = await h.store.get(id);
    expect(state.scenes.s1).toMatchObject({ status: 'failed' });
    expect(state.scenes.s1?.acceptedVersion).toBeUndefined();
    expect(state.scenes.s1?.error).toContain('old video format');
    expect(state.scenes.s2?.status).toBe('accepted');
    expect(await h.store.getStoryboard(id)).toBeTruthy();
    // The banner is gone, and a second press finds nothing.
    expect((await view(svc, id)).oldScenes).toBeUndefined();
    expect(await svc.deleteOldScenes(id)).toEqual([]);
  });

  it('a job with no old scenes has no banner and nothing to delete', async () => {
    const { svc, id } = await built();
    expect((await view(svc, id)).oldScenes).toBeUndefined();
    expect(await svc.deleteOldScenes(id)).toEqual([]);
  });
});
