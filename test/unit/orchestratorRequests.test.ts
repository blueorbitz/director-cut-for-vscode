import { waitFor } from '../helpers/waitFor';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { Orchestrator } from '../../src/app/orchestrator';
import { autoPilot, fail } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import type { Harness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

async function builtJob(scenes = fauxScenes(3), brief?: ReturnType<typeof makeBrief>) {
  const h = makeHarness();
  const ctx = createAppContext(h.deps, h.options);
  const orch = new Orchestrator(ctx);
  autoPilot(h.client, {
    narration: (id, text) => (text.includes('The user wrote this narration') ? /"""\n([\s\S]*?)\n"""/.exec(text)?.[1] ?? 'x' : `Narration for ${id} that is long enough to be real.`),
    edit: (text, version) =>
      text.includes('shorter') ? { storyboardVersion: version, ops: [{ op: 'update', sceneId: 's2', fields: { seconds: 4 } }] } : undefined
  });
  const id = await jobBuilding(h, scenes, brief);
  orch.start(id);
  await orch.whenIdle();
  expect((await h.store.get(id)).status).toBe('scenes_review');
  return { h, ctx, orch, id };
}

async function reopen(h: Harness, orch: Orchestrator, id: string): Promise<void> {
  await h.store.transition(id, 'building', 'ui');
  orch.start(id);
  await orch.whenIdle();
}

const runsOf = async (h: Harness, id: string) =>
  ((await h.store.readLog(id, 'agent-runs.jsonl')) as Array<{ role: string; sceneId?: string }>).map((r) => `${r.role}:${r.sceneId ?? ''}`);

describe('Orchestrator: requests', () => {
  it('feedback rebuilds only that scene, reuses the voice and shows the model the old code and the feedback', async () => {
    const { h, orch, id } = await builtJob();
    const before = (await runsOf(h, id)).length;
    const voiceCalls = h.ports.count('voice.synthesize');
    await h.store.enqueue(id, { type: 'feedback', sceneId: 's2', text: 'Make the title bigger' });
    await reopen(h, orch, id);
    const state = await h.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(state.requests).toEqual([]);
    expect(state.scenes.s2).toMatchObject({ status: 'ready', version: 2 });
    expect(state.scenes.s1?.version).toBe(1);
    expect(state.scenes.s3?.version).toBe(1);
    expect((await runsOf(h, id)).slice(before)).toEqual(['scene-builder:s2']);
    expect(h.ports.count('voice.synthesize')).toBe(voiceCalls);
    const last = [...h.client.calls].reverse().find((c) => c.messages.length === 1);
    const prompt = (last?.messages[0]?.parts[0] as { text: string }).text;
    expect(prompt).toContain('Make the title bigger');
    expect(prompt).toContain('# File scenes/s2/v1/Scene.tsx');
    // the voice files were carried over
    expect(await fsp.readFile(path.join(h.store.sceneDir(id, 's2', 2), 'narration.txt'), 'utf8')).toBe(await fsp.readFile(path.join(h.store.sceneDir(id, 's2', 1), 'narration.txt'), 'utf8'));
  });

  it('feedback on a scene whose storyboard wording changed makes the voice again', async () => {
    const { h, orch, id } = await builtJob();
    const sb = await h.store.getStoryboard(id);
    const scenes = (sb?.scenes ?? []).map((s) => (s.id === 's1' ? { ...s, narration: 'A new idea for the scene.' } : s));
    await h.store.saveStoryboard(id, scenes, 'user');
    await h.store.enqueue(id, { type: 'feedback', sceneId: 's3', text: 'warmer colours' });
    const before = (await runsOf(h, id)).length;
    await reopen(h, orch, id);
    const runs = (await runsOf(h, id)).slice(before);
    // s1 changed in the storyboard so it is pending: voice and code. The request on s3 reuses its voice.
    expect(runs).toEqual(['scene-builder:s3', 'voiceover:s1', 'scene-builder:s1']);
  });

  it('a narration request uses the exact text and makes the voice again', async () => {
    const { h, orch, id } = await builtJob();
    await h.store.enqueue(id, { type: 'narration', sceneId: 's1', text: 'This is exactly what I want said.' });
    const before = (await runsOf(h, id)).length;
    await reopen(h, orch, id);
    expect((await runsOf(h, id)).slice(before)).toEqual(['voiceover:s1', 'scene-builder:s1']);
    const dir = h.store.sceneDir(id, 's1', 2);
    expect(await fsp.readFile(path.join(dir, 'narration.txt'), 'utf8')).toBe('This is exactly what I want said.');
  });

  it('a narration request keeps the user text even when the model rewrites it', async () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    const orch = new Orchestrator(ctx);
    autoPilot(h.client, { narration: () => 'Something the model made up.' });
    const id = await jobBuilding(h);
    orch.start(id);
    await orch.whenIdle();
    await h.store.enqueue(id, { type: 'narration', sceneId: 's1', text: 'Words from the user.' });
    await reopen(h, orch, id);
    expect(await fsp.readFile(path.join(h.store.sceneDir(id, 's1', 2), 'narration.txt'), 'utf8')).toBe('Words from the user.');
  });

  it('a rebuild request builds a new version of a failed scene', async () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    const orch = new Orchestrator(ctx);
    autoPilot(h.client);
    const bad = { file: 'Scene.tsx', line: 1, column: 1, message: 'bad' };
    h.ports.typecheckResults = [[bad], [bad], [bad], [bad]];
    const id = await jobBuilding(h);
    orch.start(id);
    await orch.whenIdle();
    expect((await h.store.get(id)).scenes.s1?.status).toBe('failed');
    await h.store.enqueue(id, { type: 'rebuild', sceneId: 's1', text: '' });
    await reopen(h, orch, id);
    const state = await h.store.get(id);
    expect(state.scenes.s1).toMatchObject({ status: 'ready', version: 1 });
    expect(state.requests).toEqual([]);
  });

  it('a rebuild of a record scene records again only when the clip is missing', async () => {
    const rec = { id: 'r1', title: 'Rec', kind: 'record' as const, seconds: 8, narration: 'x', url: 'http://localhost:3000/', steps: [{ action: 'goto' as const, url: 'http://localhost:3000/' }] };
    const { h, orch, id } = await builtJob([rec, ...fauxScenes(2).map((s, i) => ({ ...s, id: `f${i}` }))], makeBrief({ source: { type: 'none', value: '' }, run: { mode: 'task', task: 'dev' } }));
    expect(h.ports.count('capture.capture')).toBe(1);
    await h.store.enqueue(id, { type: 'rebuild', sceneId: 'r1', text: '' });
    await reopen(h, orch, id);
    expect(h.ports.count('capture.capture')).toBe(1);
    expect(await fsp.stat(path.join(h.store.sceneDir(id, 'r1', 2), 'clip.mp4')).then(() => true, () => false)).toBe(true);
    await fsp.rm(path.join(h.store.sceneDir(id, 'r1', 2), 'clip.mp4'));
    await h.store.enqueue(id, { type: 'rebuild', sceneId: 'r1', text: '' });
    await reopen(h, orch, id);
    expect(h.ports.count('capture.capture')).toBe(2);
  });

  it('an ai request edits the storyboard and only the changed scene is built again', async () => {
    const { h, orch, id } = await builtJob();
    await h.store.enqueue(id, { type: 'ai', text: 'make scene two shorter' });
    const before = (await runsOf(h, id)).length;
    await reopen(h, orch, id);
    const state = await h.store.get(id);
    expect(state.storyboardVersion).toBe(2);
    expect((await h.store.getStoryboard(id))?.by).toBe('crew');
    expect((await runsOf(h, id)).slice(before)).toEqual(['director:', 'voiceover:s2', 'scene-builder:s2']);
    expect(state.scenes.s2).toMatchObject({ status: 'ready', version: 2 });
    expect(state.scenes.s1?.version).toBe(1);
    expect(JSON.parse(await fsp.readFile(path.join(h.store.jobDir(id), 'ai-change.json'), 'utf8'))).toEqual({ fromVersion: 1, toVersion: 2 });
  });

  it('handles requests between scenes, before the next scene starts', async () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    const orch = new Orchestrator(ctx);
    autoPilot(h.client, { edit: (_t, v) => ({ storyboardVersion: v, ops: [{ op: 'update', sceneId: 's3', fields: { seconds: 5 } }] }) });
    const id = await jobBuilding(h);
    h.ports.hold('scene.bundleAndStill');
    orch.start(id);
    await h.ports.waitForCalls('scene.bundleAndStill', 1);
    await h.store.enqueue(id, { type: 'ai', text: 'tweak' });
    h.ports.release('scene.bundleAndStill');
    await orch.whenIdle();
    expect((await runsOf(h, id)).slice(0, 4)).toEqual(['voiceover:s1', 'scene-builder:s1', 'director:', 'voiceover:s2']);
  });

  it('keeps the request and pauses when the model fails, then completes it after resume', async () => {
    const { h, orch, id } = await builtJob();
    await h.store.enqueue(id, { type: 'ai', text: 'make scene two shorter' });
    h.client.enqueue(fail('quota', 'Limit'));
    await h.store.transition(id, 'building', 'ui');
    orch.start(id);
    await waitFor(() => orch.runView(id).paused === true, 'the paused run');
    expect(orch.runView(id).paused).toBe(true);
    expect((await h.store.get(id)).requests).toHaveLength(1);
    orch.resume(id);
    await orch.whenIdle();
    const state = await h.store.get(id);
    expect(state.requests).toEqual([]);
    expect(state.storyboardVersion).toBe(2);
  });

  it('drops a request for a scene that is no longer in the storyboard', async () => {
    const { h, orch, id } = await builtJob();
    await h.store.enqueue(id, { type: 'feedback', sceneId: 'gone', text: 'x' });
    await reopen(h, orch, id);
    expect((await h.store.get(id)).requests).toEqual([]);
    const notes = (await h.store.readLog(id, 'chat.jsonl')) as Array<{ kind: string; text?: string }>;
    expect(notes.some((n) => n.kind === 'note' && n.text?.includes('no longer in the storyboard'))).toBe(true);
  });
});
