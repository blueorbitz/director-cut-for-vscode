import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { DEFAULT_SCENE_SETTINGS } from '../../src/app/jobServiceApi';
import { Orchestrator } from '../../src/app/orchestrator';
import { PortError, type CheckedFrame, type FrameProbe } from '../../src/core/ports';
import { GOOD_SCENE, autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { encodePng } from '../helpers/pngEncode';

function make() {
  const h = makeHarness();
  const ctx = createAppContext(h.deps, h.options);
  return { h, orch: new Orchestrator(ctx) };
}

const probe = (fs: number, over: Partial<FrameProbe> = {}): FrameProbe => ({
  size: { w: 1920, h: 1080 },
  texts: [{ t: 'checkout-web is healthy today', x: 300, y: 300, w: 500, h: 30, fs, color: 'rgb(0,0,0)' }],
  marks: { caret: 1, skeleton: 1, toast: 1, stagger: 1 },
  window: { x: 134, y: 76, w: 1651, h: 929 },
  cursor: { x: 500, y: 400, click: false },
  ids: [],
  ...over
});

/** Writes real PNG files for the frames, one picture per frame, and a JPEG where asked. */
function renderer(fs: number, over: Partial<FrameProbe> = {}) {
  return async (sceneDir: string, frames: Array<{ frame: number; jpeg?: boolean }>): Promise<CheckedFrame[]> => {
    const dir = path.join(sceneDir, 'check');
    await fsp.mkdir(dir, { recursive: true });
    const out: CheckedFrame[] = [];
    for (const [i, f] of frames.entries()) {
      const png = path.join(dir, `f${f.frame}.png`);
      await fsp.writeFile(png, encodePng(64, 36, (x, y) => [(x * 9 + i * 40) % 255, (y * 13) % 255, (i * 50) % 255]));
      const item: CheckedFrame = { frame: f.frame, png, probe: probe(fs, { marks: { caret: i % 2, skeleton: i === 0 ? 1 : 0, toast: i === 5 ? 1 : 0, stagger: i === 2 ? 1 : 0 }, texts: [{ t: `row ${i} of the table today`, x: 300, y: 300, w: 500, h: 30, fs, color: 'rgb(0,0,0)' }], ...over }) };
      if (f.jpeg) {
        item.jpg = path.join(dir, `f${f.frame}.jpg`);
        await fsp.writeFile(item.jpg, 'fake-jpeg');
      }
      out.push(item);
    }
    return out;
  };
}

const toolResults = (h: ReturnType<typeof make>['h']): string =>
  h.client.calls.flatMap((c) => c.messages.flatMap((m) => m.parts.map((p) => (p.type === 'toolResult' ? p.text : '')))).join('\n');

describe('layout checks after write_scene (scene-polish R6)', () => {
  it('sends what is wrong with the frames, with the text map, and keeps the scene', async () => {
    const t = make();
    t.h.ports.onCheckFrames = renderer(16.8);
    autoPilot(t.h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('ready');
    const texts = toolResults(t.h);
    expect(texts).toMatch(/ok: Scene\.tsx passes the type check, but it breaks \d+ (style rules and layout checks|layout checks?) \(round 1 of 2\)/);
    expect(texts).toContain('[text-small] "row 0 of the table today": Body text is 16.8px.');
    expect(texts).toContain('Layout map (frame 1920 by 1080):');
    // six frames for a faux scene, jpegs for three of them
    const call = t.h.ports.calls.find((c) => c.key === 'scene.checkFrames');
    const asked = call?.args[1] as Array<{ frame: number; jpeg?: boolean }>;
    expect(asked).toHaveLength(6);
    expect(asked.filter((f) => f.jpeg)).toHaveLength(3);
    // the numbers are measured from the scene length: ten percent of the first frame onwards
    expect(asked[0]!.frame).toBeLessThan(asked[5]!.frame);
  });

  it('writes checks-1.txt in the version, removes the PNGs and keeps the JPEGs', async () => {
    const t = make();
    t.h.ports.onCheckFrames = renderer(16.8);
    autoPilot(t.h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const dir = t.h.store.sceneDir(id, 's1', 1);
    const checks = await fsp.readFile(path.join(dir, 'checks-1.txt'), 'utf8');
    expect(checks).toContain('[text-small]');
    expect(checks).toContain('Layout map');
    const files = await fsp.readdir(path.join(dir, 'check'));
    expect(files.filter((f) => f.endsWith('.png'))).toEqual([]);
    expect(files.filter((f) => f.endsWith('.jpg'))).toHaveLength(3);
  });

  it('a scene with nothing wrong gets no layout text', async () => {
    const t = make();
    t.h.ports.onCheckFrames = renderer(30);
    autoPilot(t.h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    expect(toolResults(t.h)).not.toContain('[text-small]');
    expect(toolResults(t.h)).not.toContain('Layout map');
  });

  it('a failed render adds a note and does not fail the scene (R6.7)', async () => {
    const t = make();
    t.h.ports.onCheckFrames = () => {
      throw new PortError('CHECK_FRAMES_FAILED', 'browser crashed');
    };
    autoPilot(t.h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.scenes.s1?.status).toBe('ready');
    expect(toolResults(t.h)).toContain('Layout checks did not run: browser crashed');
  });

  it('is off when the setting layoutChecks is false: the renderer is never called', async () => {
    const h = makeHarness();
    const ctx = createAppContext({ ...h.deps, settings: () => ({ ...DEFAULT_SCENE_SETTINGS, layoutChecks: false }) }, h.options);
    const orch = new Orchestrator(ctx);
    h.ports.onCheckFrames = renderer(16.8);
    autoPilot(h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(h, fauxScenes(3));
    orch.start(id);
    await orch.whenIdle();
    expect(h.ports.count('scene.checkFrames')).toBe(0);
  });

  it('cards are rendered at three frames, all with a JPEG', async () => {
    const t = make();
    t.h.ports.onCheckFrames = renderer(30);
    autoPilot(t.h.client, { sceneTsx: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3).map((s) => ({ ...s, kind: 'card' as const })));
    t.orch.start(id);
    await t.orch.whenIdle();
    const call = t.h.ports.calls.find((c) => c.key === 'scene.checkFrames');
    const asked = call?.args[1] as Array<{ frame: number; jpeg?: boolean }>;
    expect(asked).toHaveLength(3);
    expect(asked.every((f) => f.jpeg)).toBe(true);
  });
});
