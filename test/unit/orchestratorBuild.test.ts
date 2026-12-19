import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { Orchestrator } from '../../src/app/orchestrator';
import { findClip } from '../../src/app/finalCut';
import { PortError } from '../../src/core/ports';
import type { Scene } from '../../src/core/schemas';
import { JobStore } from '../../src/core/jobStore';
import { GOOD_SCENE, autoPilot, fail, hang } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import type { Harness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

function make(h: Harness = makeHarness()) {
  const ctx = createAppContext(h.deps, h.options);
  const orch = new Orchestrator(ctx);
  const events: string[] = [];
  ctx.bus.on((e) => events.push(`${e.kind}${e.message ? `:${e.message}` : ''}`));
  return { h, ctx, orch, events };
}

async function exists(p: string): Promise<boolean> {
  return fsp.stat(p).then(() => true, () => false);
}

async function statuses(h: Harness, id: string): Promise<string[]> {
  const s = await h.store.get(id);
  return Object.values(s.scenes).map((x) => x.status);
}

async function waitFor(fn: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for a condition');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const recordScene = (id: string, url = 'http://localhost:3000/'): Scene => ({
  id,
  title: `Record ${id}`,
  kind: 'record',
  seconds: 8,
  narration: 'Show the list.',
  url,
  steps: [{ action: 'goto', url }, { action: 'click', selector: '#go' }]
});

const withApp = () => makeBrief({ source: { type: 'none', value: '' }, run: { mode: 'task', task: 'dev' } });
const fillers = (n: number): Scene[] => fauxScenes(n).map((s, i) => ({ ...s, id: `f${i}` }));

describe('Orchestrator: building scenes', () => {
  it('builds every pending scene in order and moves the job to scenes_review', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(Object.values(state.scenes).map((s) => [s.status, s.version])).toEqual([['ready', 1], ['ready', 1], ['ready', 1]]);
    expect(state.owner).toBeUndefined();
    const v1 = t.h.store.sceneDir(id, 's1', 1);
    for (const f of ['Scene.tsx', 'props.json', 'narration.txt', 'voice.wav', 'cues.json', 'meta.json', 'scene.bundle.mjs', 'still.png', 'preview.mp4']) {
      expect(await exists(path.join(v1, f)), f).toBe(true);
    }
    expect(await exists(path.join(t.h.store.sceneRoot(id, 's1'), '.building'))).toBe(false);
    const keys = t.h.ports.calls.map((c) => c.key).filter((k) => k !== 'auth.exists' && k !== 'scene.checkFrames');
    expect(keys.slice(0, 4)).toEqual(['voice.synthesize', 'scene.typecheck', 'scene.bundleAndStill', 'scene.renderPreview']);
    expect(t.h.client.violations).toEqual([]);
    const props = JSON.parse(await fsp.readFile(path.join(v1, 'props.json'), 'utf8'));
    expect(props).toMatchObject({ id: 's1', fps: 30, width: 1920, height: 1080, audio: 'voice.wav', padding: 0.6 });
    expect(props.durationInFrames).toBe(Math.ceil((props.audioSeconds + 0.6) * 30));
    expect(props.cues.length).toBeGreaterThan(0);
    const runs = (await t.h.store.readLog(id, 'agent-runs.jsonl')) as Array<{ role: string; sceneId?: string }>;
    expect(runs.map((r) => `${r.role}:${r.sceneId}`)).toEqual(['voiceover:s1', 'scene-builder:s1', 'voiceover:s2', 'scene-builder:s2', 'voiceover:s3', 'scene-builder:s3']);
  });

  it('is idempotent: a second start while running does nothing', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    t.orch.start(id);
    t.orch.start(id);
    await t.orch.whenIdle();
    expect(t.h.ports.count('voice.synthesize')).toBe(3);
  });

  it('records a record scene first, starts the app once and stops it, and skips the preview render', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, [recordScene('r1'), recordScene('r2'), ...fillers(1)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
    expect(t.h.ports.appStarts).toBe(1);
    expect(t.h.ports.appStops).toBe(1);
    expect(t.h.ports.count('capture.capture')).toBe(2);
    expect(t.h.ports.count('scene.renderPreview')).toBe(1);
    const v1 = t.h.store.sceneDir(id, 'r1', 1);
    expect(await exists(path.join(v1, 'clip.mp4'))).toBe(true);
    const props = JSON.parse(await fsp.readFile(path.join(v1, 'props.json'), 'utf8'));
    expect(props.clip).toBe('clip.mp4');
    const runs = (await t.h.store.readLog(id, 'agent-runs.jsonl')) as Array<{ role: string }>;
    expect(runs.slice(0, 3).map((r) => r.role)).toEqual(['capture', 'voiceover', 'scene-builder']);
  });

  it('takes the clip.webm the real capture script writes: props, panel preview and the final cut use it', async () => {
    const t = make();
    t.h.ports.clipName = 'clip.webm';
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.scenes.r1).toMatchObject({ status: 'ready', version: 1 });
    const v1 = t.h.store.sceneDir(id, 'r1', 1);
    expect(await exists(path.join(v1, 'clip.webm'))).toBe(true);
    const props = JSON.parse(await fsp.readFile(path.join(v1, 'props.json'), 'utf8'));
    expect(props.clip).toBe('clip.webm');
    expect(await findClip(v1)).toBe(path.join(v1, 'clip.webm'));
  });

  it('resolves relative scene URLs against the running app and fails a scene with no app URL', async () => {
    const t = make();
    autoPilot(t.h.client);
    const sc = { ...recordScene('r1', '/home'), steps: [{ action: 'goto' as const, url: '/home' }] };
    const id = await jobBuilding(t.h, [sc, ...fillers(2)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    const req = t.h.ports.callsOf('capture.capture')[0]?.args[0] as { url: string; steps: Array<{ url?: string }> };
    expect(req.url).toBe('http://localhost:3000/home');
    expect(req.steps[0]?.url).toBe('http://localhost:3000/home');

    const t2 = make();
    autoPilot(t2.h.client);
    const id2 = await jobBuilding(t2.h, [recordScene('r1', '/home'), ...fillers(2)]);
    t2.orch.start(id2);
    await t2.orch.whenIdle();
    const s = (await t2.h.store.get(id2)).scenes.r1;
    expect(s?.status).toBe('failed');
    expect(s?.error).toContain('no app URL is known');
  });

  it('feeds type errors back to the model and finishes after fixes', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.typecheckResults = [[{ file: 'Scene.tsx', line: 3, column: 5, message: 'Type error one' }], [{ file: 'Scene.tsx', line: 4, column: 1, message: 'Type error two' }], []];
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.scenes.s1?.status).toBe('ready');
    expect(t.h.ports.count('scene.typecheck')).toBe(3 + 2);
    const idx = t.h.client.calls.map((_, i) => i).filter((i) => t.h.client.firstPrompt(i).startsWith('ROLE: scene-builder\n'));
    const second = t.h.client.calls[idx[1] ?? 0]?.messages.at(-1)?.parts.map((p) => (p.type === 'toolResult' ? p.text : '')).join('');
    expect(second).toContain('Scene.tsx:3:5 Type error one');
    expect(second).toContain('fixesLeft 3');
    expect(t.h.client.violations).toEqual([]);
  });

  it('fails the scene after three failed fixes and goes on with the next scene', async () => {
    const t = make();
    autoPilot(t.h.client);
    const bad = { file: 'Scene.tsx', line: 1, column: 1, message: 'Always wrong' };
    t.h.ports.typecheckResults = [[bad], [bad], [bad], [bad]];
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.scenes.s1?.status).toBe('failed');
    expect(state.scenes.s1?.error).toContain('after 3 fixes');
    expect(state.scenes.s2?.status).toBe('ready');
    expect(state.scenes.s3?.status).toBe('ready');
    expect(state.status).toBe('scenes_review');
    expect(await exists(path.join(t.h.store.sceneRoot(id, 's1'), '.building'))).toBe(false);
    expect(state.scenes.s1?.version).toBe(0);
  });

  it('fails a scene whose code holds a secret or calls the network, without a type check', async () => {
    const t = make();
    const tsx = (id: string): string =>
      id === 's1' ? `${GOOD_SCENE}\nconst apiKey = "abc` + `def123456789";\n` : id === 's2' ? `${GOOD_SCENE}\nfetch("https://x.example/y");\n` : GOOD_SCENE;
    autoPilot(t.h.client, { sceneTsx: (id) => tsx(id) });
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.scenes.s1?.status).toBe('failed');
    expect(state.scenes.s1?.error).toContain('look like they hold a secret');
    expect(state.scenes.s1?.error).not.toContain('def123456789');
    expect(state.scenes.s2?.status).toBe('failed');
    expect(state.scenes.s2?.error).toContain('fetch(');
    expect(state.scenes.s3?.status).toBe('ready');
    expect(t.h.ports.count('scene.typecheck')).toBe(1);
  });

  it('records the capture failure on the scene with a hint to switch to Staged', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.failNext('capture.capture', new PortError('STEP_FAILED', 'selector #go not found'));
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    const s = (await t.h.store.get(id)).scenes.r1;
    expect(s?.status).toBe('failed');
    expect(s?.error).toContain('STEP_FAILED');
    expect(s?.error).toContain('switch this scene to Staged');
  });

  it('fails the scene when the app does not become ready', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.failNext('appRunner.start', new PortError('NOT_READY', 'timed out after 60 s'));
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.orch.whenIdle();
    const s = (await t.h.store.get(id)).scenes.r1;
    expect(s?.status).toBe('failed');
    expect(s?.error).toContain('The app did not become ready');
    expect(s?.error).toContain('Switch this scene to Staged');
  });

  it('falls back to captions only when the voice fails, and says so', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.failNext('voice.synthesize', new PortError('NO_PIPER', 'piper is not installed'));
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const props = JSON.parse(await fsp.readFile(path.join(t.h.store.sceneDir(id, 's1', 1), 'props.json'), 'utf8'));
    expect(props.audio).toBe('');
    expect(props.audioSeconds).toBe(0);
    expect(props.cues.length).toBeGreaterThan(0);
    expect(t.h.logs.warn.join('\n')).toContain('captions only');
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('ready');
  });
});

describe('Orchestrator: holds, pause and cancel', () => {
  it('pauses on a login page, emits needSignIn, and carries on after resume', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.failNext('capture.capture', new PortError('LOGIN_REQUIRED', 'login page'));
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.h.ports.waitForCalls('capture.capture', 1);
    await waitFor(() => t.orch.runView(id).needsSignIn === true);
    expect(t.orch.runView(id)).toMatchObject({ live: true, paused: true, needsSignIn: true });
    expect(t.events.some((e) => e.startsWith('needSignIn'))).toBe(true);
    expect((await t.h.store.get(id)).scenes.r1?.status).toBe('pending');
    expect((await t.h.store.get(id)).status).toBe('building');
    t.orch.resume(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(state.scenes.r1?.status).toBe('ready');
    expect(t.h.ports.count('capture.capture')).toBe(2);
  });

  it('pauses on a model error at the scene boundary and retries the scene after resume', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.client.enqueue(fail('quota', 'Rate limit'));
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await waitFor(() => t.orch.runView(id).paused);
    expect(t.orch.runView(id).holdMessage).toContain('quota');
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('pending');
    expect(t.events.some((e) => e.startsWith('error:') && e.includes('quota'))).toBe(true);
    t.orch.resume(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
    expect(await statuses(t.h, id)).toEqual(['ready', 'ready', 'ready']);
  });

  it('asks for a third-party URL before recording and records after the user allowed it', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, [recordScene('r1', 'https://example.com/app'), ...fillers(2)], withApp());
    t.orch.start(id);
    await waitFor(() => t.orch.runView(id).needsUrlConfirm !== undefined);
    expect(t.orch.runView(id).needsUrlConfirm).toBe('https://example.com/app');
    expect(t.h.ports.count('capture.capture')).toBe(0);
    await t.h.store.allowThirdParty(id, 'https://example.com/app', 'ui');
    t.orch.resume(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).scenes.r1?.status).toBe('ready');
    expect(t.h.ports.count('capture.capture')).toBe(1);
  });

  it('pause takes effect after the current scene and resume continues', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.hold('scene.bundleAndStill');
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    await t.h.store.transition(id, 'paused', 'ui');
    t.orch.pause(id);
    t.h.ports.release('scene.bundleAndStill');
    await waitFor(async () => (await t.h.store.get(id)).scenes.s1?.status === 'ready');
    await new Promise((r) => setTimeout(r, 40));
    expect(await statuses(t.h, id)).toEqual(['ready', 'pending', 'pending']);
    expect((await t.h.store.get(id)).status).toBe('paused');
    expect(t.orch.runView(id).paused).toBe(true);
    await t.h.store.transition(id, 'building', 'ui');
    t.orch.resume(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
    expect(await statuses(t.h, id)).toEqual(['ready', 'ready', 'ready']);
  });

  it('cancel stops the model, the render and the app within 5 seconds and leaves the scene pending', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.hold('scene.bundleAndStill');
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    const t0 = Date.now();
    expect(await t.orch.cancel(id)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(5000);
    await t.orch.whenIdle();
    expect(t.orch.isLive(id)).toBe(false);
    expect(t.h.ports.appStops).toBe(1);
    expect((await t.h.store.get(id)).scenes.r1?.status).toBe('pending');
    expect((await t.h.store.get(id)).owner).toBeUndefined();
    expect(await exists(path.join(t.h.store.sceneRoot(id, 'r1'), '.building'))).toBe(false);
    expect(t.h.ports.active.get('scene.bundleAndStill')).toBe(0);
  });

  it('cancel aborts a model request that never answers', async () => {
    const t = make();
    t.h.client.enqueue(hang());
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await waitFor(() => t.h.client.calls.length === 1);
    const t0 = Date.now();
    expect(await t.orch.cancel(id)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('pending');
  });

  it('cancel while held ends the run', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.client.enqueue(fail('policy', 'No'));
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.orch.start(id);
    await waitFor(() => t.orch.runView(id).paused);
    expect(await t.orch.cancel(id)).toBe(true);
    expect(t.orch.isLive(id)).toBe(false);
  });

  it('resumes after a crash from the first unfinished scene, with a new store instance', async () => {
    const h = makeHarness();
    const id = await jobBuilding(h, fauxScenes(4));
    const { tmpDir } = await h.store.beginSceneBuild(id, 's1');
    await fsp.writeFile(path.join(tmpDir, 'Scene.tsx'), 'old');
    await h.store.setSceneStatus(id, 's1', 'building', 'orchestrator');
    await h.store.commitSceneBuild(id, 's1');
    await h.store.setSceneStatus(id, 's1', 'ready', 'orchestrator');
    await h.store.setSceneStatus(id, 's2', 'building', 'orchestrator');
    const junk = await h.store.beginSceneBuild(id, 's2');
    await fsp.writeFile(path.join(junk.tmpDir, 'half.txt'), 'x');
    await h.store.update(id, (s) => {
      s.owner = { pid: 99999999, sessionId: 'dead-session', at: '2026-01-01T00:00:00.000Z' };
    });
    const store2 = new JobStore({ dataRoot: h.store.dataRoot, sessionId: 'new-session', pidAlive: () => false });
    expect(store2.isInterrupted(await store2.get(id))).toBe(true);
    const h2 = makeHarness({ workspaceRoot: h.workspaceRoot, storeOptions: { sessionId: 'new-session', pidAlive: () => false } });
    const ctx2 = createAppContext(h2.deps, h2.options);
    const orch2 = new Orchestrator(ctx2);
    autoPilot(h2.client);
    orch2.start(id);
    await orch2.whenIdle();
    const state = await h2.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(state.scenes.s1).toMatchObject({ status: 'ready', version: 1 });
    expect(state.scenes.s2).toMatchObject({ status: 'ready', version: 1 });
    const ids = ((await h2.store.readLog(id, 'agent-runs.jsonl')) as Array<{ sceneId: string }>).map((r) => r.sceneId).filter((x, i, a) => a.indexOf(x) === i);
    expect(ids).toEqual(['s2', 's3', 's4']);
    expect(await exists(path.join(h2.store.sceneDir(id, 's2', 1), 'half.txt'))).toBe(false);
  });

  it('refuses to run while another live session owns the job', async () => {
    const h = makeHarness();
    const id = await jobBuilding(h, fauxScenes(3));
    await h.store.update(id, (s) => {
      s.owner = { pid: process.pid, sessionId: 'someone-else', at: new Date().toISOString() };
    });
    const t = make(h);
    autoPilot(h.client);
    t.orch.start(id);
    await t.orch.whenIdle();
    expect(t.events.some((e) => e.startsWith('error:') && e.includes('another VS Code window'))).toBe(true);
    expect(h.client.calls).toHaveLength(0);
  });
});

describe('Orchestrator: one render and one recording at a time', () => {
  it('serialises renders and recordings across two jobs', async () => {
    const t = make();
    autoPilot(t.h.client);
    t.h.ports.hold('scene.bundleAndStill');
    t.h.ports.hold('capture.capture');
    const a = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    const b = await jobBuilding(t.h, [recordScene('r1'), ...fillers(2)], withApp());
    t.orch.start(a);
    t.orch.start(b);
    await t.h.ports.waitForCalls('capture.capture', 1);
    await new Promise((r) => setTimeout(r, 60));
    expect(t.h.ports.count('capture.capture')).toBe(1);
    t.h.ports.release('capture.capture');
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    await new Promise((r) => setTimeout(r, 60));
    expect(t.h.ports.count('scene.bundleAndStill')).toBe(1);
    t.h.ports.release('scene.bundleAndStill');
    await t.orch.whenIdle();
    expect(t.h.ports.maxActive.get('capture.capture')).toBe(1);
    expect(t.h.ports.maxActive.get('scene.bundleAndStill')).toBe(1);
    expect((await t.h.store.get(a)).status).toBe('scenes_review');
    expect((await t.h.store.get(b)).status).toBe('scenes_review');
  });
});
