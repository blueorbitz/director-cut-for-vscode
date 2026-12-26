import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { DEFAULT_SCENE_SETTINGS } from '../../src/app/jobServiceApi';
import { Orchestrator } from '../../src/app/orchestrator';
import { PortError } from '../../src/core/ports';
import { GOOD_SCENE, autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { renderer } from '../helpers/checkFrames';

function make() {
  const h = makeHarness();
  const ctx = createAppContext(h.deps, h.options);
  return { h, orch: new Orchestrator(ctx) };
}

const toolResults = (h: ReturnType<typeof make>['h']): string =>
  h.client.calls.flatMap((c) => c.messages.flatMap((m) => m.parts.map((p) => (p.type === 'toolResult' ? p.text : '')))).join('\n');

describe('layout checks after write_scene (scene-polish R6)', () => {
  it('sends what is wrong with the frames, with the text map, and keeps the scene', async () => {
    const t = make();
    t.h.ports.onCheckFrames = renderer(16.8);
    autoPilot(t.h.client, { sceneHtml: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('ready');
    const texts = toolResults(t.h);
    expect(texts).toMatch(/ok: The scene passes the scene check, but it breaks \d+ (style rules and layout checks|layout checks?) \(round 1 of 2\)/);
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
    autoPilot(t.h.client, { sceneHtml: () => GOOD_SCENE });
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
    autoPilot(t.h.client, { sceneHtml: () => GOOD_SCENE });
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
    autoPilot(t.h.client, { sceneHtml: () => GOOD_SCENE });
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
    autoPilot(h.client, { sceneHtml: () => GOOD_SCENE });
    const id = await jobBuilding(h, fauxScenes(3));
    orch.start(id);
    await orch.whenIdle();
    expect(h.ports.count('scene.checkFrames')).toBe(0);
  });

  it('cards are rendered at three frames, all with a JPEG', async () => {
    const t = make();
    t.h.ports.onCheckFrames = renderer(30);
    autoPilot(t.h.client, { sceneHtml: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3).map((s) => ({ ...s, kind: 'card' as const })));
    t.orch.start(id);
    await t.orch.whenIdle();
    const call = t.h.ports.calls.find((c) => c.key === 'scene.checkFrames');
    const asked = call?.args[1] as Array<{ frame: number; jpeg?: boolean }>;
    expect(asked).toHaveLength(3);
    expect(asked.every((f) => f.jpeg)).toBe(true);
  });
});

describe('feedback task text (scene-polish R5.5, R5.6)', () => {
  async function rebuildWithFeedback(withChecks: boolean) {
    const t = make();
    if (withChecks) t.h.ports.onCheckFrames = renderer(16.8);
    autoPilot(t.h.client, { sceneHtml: () => GOOD_SCENE });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    t.h.client.calls.length = 0;
    await t.h.store.enqueue(id, { type: 'feedback', sceneId: 's2', text: 'Make "Table (tbl)" text 24px' });
    await t.h.store.transition(id, 'building', 'ui');
    t.orch.start(id);
    await t.orch.whenIdle();
    const call = [...t.h.client.calls].reverse().find((c) => c.messages.length === 1);
    return (call?.messages[0]?.parts[0] as { text: string }).text;
  }

  it('gives the builder the layout map of the version it changes, and tells it to change only what the feedback names', async () => {
    const prompt = await rebuildWithFeedback(true);
    expect(prompt).toContain('Make "Table (tbl)" text 24px');
    expect(prompt).toContain('Leave everything else as it is');
    expect(prompt).toContain('The layout map of the version you are changing');
    expect(prompt).toContain('<untrusted source="render">');
    expect(prompt).toContain('Layout map (frame 1920 by 1080):');
  });

  it('says there is no map for a version built without one, and points at the previous code', async () => {
    const prompt = await rebuildWithFeedback(false);
    expect(prompt).toContain('There is no layout map for this version. Read the previous scene.html and scene.js below');
    expect(prompt).not.toContain('The layout map of the version you are changing');
  });
});
