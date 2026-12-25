import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { buildManifest, collect, finalCues } from '../../src/app/finalCut';
import { Orchestrator } from '../../src/app/orchestrator';
import { PortError } from '../../src/core/ports';
import { autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';

async function allAccepted(over: (c: ReturnType<typeof makeHarness>['deps']['config']) => void = () => undefined) {
  const h = makeHarness({ config: (c) => over(c) });
  const ctx = createAppContext(h.deps, h.options);
  const orch = new Orchestrator(ctx);
  autoPilot(h.client);
  const id = await jobBuilding(h, fauxScenes(3));
  orch.start(id);
  await orch.whenIdle();
  for (const s of ['s1', 's2', 's3']) await h.store.acceptScene(id, s, 'ui');
  return { h, ctx, orch, id };
}

describe('final cut', () => {
  it('refuses a job with scenes in the old video format and names every one of them (R6.4)', async () => {
    const { h, id } = await allAccepted();
    for (const s of ['s1', 's3']) {
      const dir = h.store.sceneDir(id, s, 1);
      await fsp.rm(path.join(dir, 'scene.html'));
      await fsp.writeFile(path.join(dir, 'Scene.tsx'), 'export default () => null;');
    }
    const state = await h.store.get(id);
    const sb = await h.store.getStoryboard(id);
    await expect(collect(h.store, id, state, sb!)).rejects.toThrow(/old video format and must be rebuilt first: s1 \(.*\), s3 \(.*\)\./);
  });

  it('collects accepted versions, builds the manifest and shifts cues by scene length', async () => {
    const { h, id } = await allAccepted();
    const state = await h.store.get(id);
    const sb = await h.store.getStoryboard(id);
    const scenes = await collect(h.store, id, state, sb!);
    expect(scenes.map((s) => s.scene.id)).toEqual(['s1', 's2', 's3']);
    const manifest = buildManifest(path.join(h.store.outDir(id), 'final.mp4'), scenes);
    expect(manifest).toMatchObject({ fps: 30, width: 1920, height: 1080 });
    expect(manifest.scenes[0]?.assets?.audio).toMatch(/voice\.wav$/);
    expect(manifest.scenes[0]?.dir).toBe(scenes[0]?.dir);
    expect(manifest.scenes[0]?.cache).toMatch(/render\.mp4$/);
    expect(manifest.scenes[0]?.props.cues).toEqual(scenes[0]?.cues);
    const cues = finalCues(scenes);
    const firstLen = (scenes[0]?.props.durationInFrames ?? 0) / 30;
    const second = cues.find((c) => c.start >= firstLen - 0.001);
    expect(second).toBeDefined();
    expect(cues[0]?.start).toBe(0);
  });

  it('refuses a scene that is not accepted', async () => {
    const { h, id } = await allAccepted();
    await h.store.setSceneStatus(id, 's2', 'ready', 'ui');
    const state = await h.store.get(id);
    await expect(collect(h.store, id, state, (await h.store.getStoryboard(id))!)).rejects.toThrow('Scene s2 is not accepted');
  });

  it('renders, writes subtitles, script and manifest, moves to done and copies the files', async () => {
    const { h, orch, id } = await allAccepted((c) => {
      c.config.output.copyFinalTo = 'docs/demo';
    });
    await h.store.transition(id, 'rendering', 'ui');
    orch.startFinalCut(id);
    await orch.whenIdle();
    expect((await h.store.get(id)).status).toBe('done');
    const out = h.store.outDir(id);
    for (const f of ['final.mp4', 'subtitles.srt', 'subtitles.vtt', 'script.md', 'storyboard.json', 'manifest.json']) {
      expect(await fsp.stat(path.join(out, f)).then(() => true, () => false), f).toBe(true);
    }
    expect(await fsp.readFile(path.join(out, 'subtitles.srt'), 'utf8')).toContain('-->');
    expect(await fsp.readFile(path.join(out, 'subtitles.vtt'), 'utf8')).toMatch(/^WEBVTT/);
    expect(await fsp.readFile(path.join(out, 'script.md'), 'utf8')).toContain('## 1. Scene 1');
    expect(await fsp.stat(path.join(h.workspaceRoot, 'docs', 'demo', id, 'final.mp4')).then(() => true, () => false)).toBe(true);
    expect((await h.store.get(id)).owner).toBeUndefined();
    expect(h.ports.count('render.finalCut')).toBe(1);
  });

  it('a render failure goes back to scenes_review with the error', async () => {
    const { h, orch, id } = await allAccepted();
    h.ports.failNext('render.finalCut', new PortError('RENDER_FAILED', 'ffmpeg exploded'));
    await h.store.transition(id, 'rendering', 'ui');
    orch.startFinalCut(id);
    await orch.whenIdle();
    const s = await h.store.get(id);
    expect(s.status).toBe('scenes_review');
    expect(s.error).toContain('The final cut failed');
    expect(s.error).toContain('ffmpeg exploded');
  });

  it('cancel during the render goes back to scenes_review without an error', async () => {
    const { h, orch, id } = await allAccepted();
    h.ports.hold('render.finalCut');
    await h.store.transition(id, 'rendering', 'ui');
    orch.startFinalCut(id);
    await h.ports.waitForCalls('render.finalCut', 1);
    const t0 = Date.now();
    expect(await orch.cancel(id)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(5000);
    const s = await h.store.get(id);
    expect(s.status).toBe('scenes_review');
    expect(s.error).toBeUndefined();
  });
});
