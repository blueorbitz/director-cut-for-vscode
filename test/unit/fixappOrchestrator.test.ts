// FIXAPP area A: orchestrator findings B-3 (lost restart), B-9 (edit during build), C-13 (endless retry) and the
// audit that no error path leaves a job in `building` or `rendering` with nothing running it.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { Orchestrator } from '../../src/app/orchestrator';
import type { Scene } from '../../src/core/schemas';
import type { RunningApp } from '../../src/core/ports';
import { autoPilot } from '../helpers/fakeModel';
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

const recordScene = (id: string): Scene => ({
  id,
  title: `Record ${id}`,
  kind: 'record',
  seconds: 8,
  narration: 'Show the list.',
  url: 'http://localhost:3000/',
  steps: [{ action: 'goto', url: 'http://localhost:3000/' }]
});
const withApp = () => makeBrief({ source: { type: 'none', value: '' }, run: { mode: 'task', task: 'dev' } });

describe('B-3 a request that arrives while the run is finishing is not lost', () => {
  it('queues a restart: the request is built and the job ends in scenes_review', async () => {
    const t = make();
    autoPilot(t.h.client);
    // A slow app shutdown keeps the finished run registered for a while.
    let releaseStop!: () => void;
    const stopGate = new Promise<void>((r) => (releaseStop = r));
    let stopping!: () => void;
    const stopCalled = new Promise<void>((r) => (stopping = r));
    const realStart = t.h.ports.appRunner.start.bind(t.h.ports.appRunner);
    (t.h.ports.appRunner as { start: unknown }).start = async (spec: Parameters<typeof realStart>[0], signal: AbortSignal): Promise<RunningApp> => {
      const app = await realStart(spec, signal);
      return {
        baseUrl: app.baseUrl,
        stop: async () => {
          stopping();
          await stopGate;
          await app.stop();
        }
      };
    };
    const id = await jobBuilding(t.h, [recordScene('r1'), ...fauxScenes(2).map((s, i) => ({ ...s, id: `f${i}` }))], withApp());
    t.orch.start(id);
    await stopCalled; // the loop has moved the job to scenes_review and the run is shutting down
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
    // The user asks for a rebuild now, exactly as JobService.kick does.
    await t.h.store.enqueue(id, { type: 'rebuild', sceneId: 'f0', text: '' });
    await t.h.store.transition(id, 'building', 'ui');
    t.orch.start(id);
    releaseStop();
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(state.requests).toEqual([]);
    expect(state.scenes.f0).toMatchObject({ status: 'ready', version: 2 });
    expect(state.owner).toBeUndefined();
  });

  it('start() after a finished run starts a new run', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    t.orch.start(id);
    await t.orch.whenIdle();
    expect(t.orch.isLive(id)).toBe(false);
    await t.h.store.enqueue(id, { type: 'rebuild', sceneId: 's1', text: '' });
    await t.h.store.transition(id, 'building', 'ui');
    t.orch.start(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).scenes.s1?.version).toBe(2);
  });
});

describe('every error path leaves `building` (B-3 audit, C-13)', () => {
  it('a failed scene-status write stops the run and fails the job instead of building the scene again and again', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    t.h.ports.failNext('scene.bundleAndStill', new Error('boom'), 50);
    const real = t.h.store.setSceneStatus.bind(t.h.store);
    t.h.store.setSceneStatus = (async (...a: Parameters<typeof real>) => {
      if (a[2] === 'failed') throw new Error('EPERM: state is locked');
      return real(...a);
    }) as typeof real;
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.status).toBe('failed');
    expect(state.error).toContain('Could not save the failure of scene s1');
    expect(t.h.ports.count('scene.bundleAndStill')).toBe(1);
    expect(state.owner).toBeUndefined();
    expect(t.events.some((e) => e.startsWith('error:'))).toBe(true);
  });

  it('an unexpected throw in the loop (a request that cannot be completed) fails the job', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    await t.h.store.enqueue(id, { type: 'brief', text: 'x' });
    t.h.store.completeRequest = async () => {
      throw new Error('disk full');
    };
    t.orch.start(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.status).toBe('failed');
    expect(state.error).toContain('disk full');
    expect(state.owner).toBeUndefined();
  });

  it('a final cut whose owner lock cannot be taken leaves rendering', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    t.orch.start(id);
    await t.orch.whenIdle();
    for (const s of ['s1', 's2', 's3']) await t.h.store.acceptScene(id, s, 'ui');
    await t.h.store.transition(id, 'rendering', 'ui');
    t.h.store.acquireOwner = async () => {
      throw new Error('state.json is locked');
    };
    t.orch.startFinalCut(id);
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(state.status).toBe('scenes_review');
    expect(state.error).toContain('state.json is locked');
  });

  it('a final cut that cannot even write scenes_review goes to failed', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    t.orch.start(id);
    await t.orch.whenIdle();
    for (const s of ['s1', 's2', 's3']) await t.h.store.acceptScene(id, s, 'ui');
    await t.h.store.transition(id, 'rendering', 'ui');
    t.h.ports.failNext('render.finalCut', new Error('render exploded'));
    const real = t.h.store.transition.bind(t.h.store);
    t.h.store.transition = (async (...a: Parameters<typeof real>) => {
      if (a[1] === 'scenes_review') throw new Error('EPERM on state.json');
      return real(...a);
    }) as typeof real;
    t.orch.startFinalCut(id);
    await t.orch.whenIdle();
    expect((await t.h.store.get(id)).status).toBe('failed');
  });
});

describe('B-9 a scene edited while it is building', () => {
  async function editedMidBuild(callSupersede: boolean) {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h);
    t.h.ports.hold('scene.bundleAndStill');
    t.orch.start(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    const stored = (await t.h.store.getStoryboard(id))!.scenes;
    const edited = stored.map((s) => (s.id === 's1' ? { ...s, narration: 'A brand new idea for the first scene.' } : s));
    await t.h.store.saveStoryboard(id, edited, 'user');
    if (callSupersede) t.orch.supersede(id, ['s1']);
    t.h.ports.release('scene.bundleAndStill');
    await t.orch.whenIdle();
    return { t, id };
  }

  for (const callSupersede of [true, false]) {
    it(`drops the old build and builds the new content once (supersede ${callSupersede ? 'called' : 'not called: the commit check catches it'})`, async () => {
      const { t, id } = await editedMidBuild(callSupersede);
      const state = await t.h.store.get(id);
      expect(state.status).toBe('scenes_review');
      expect(state.scenes.s1).toMatchObject({ status: 'ready', version: 1 });
      expect(await fsp.readdir(t.h.store.sceneRoot(id, 's1'))).toEqual(['v1']);
      const meta = JSON.parse(await fsp.readFile(path.join(t.h.store.sceneDir(id, 's1', 1), 'meta.json'), 'utf8')) as { narrationIdea: string };
      expect(meta.narrationIdea).toBe('A brand new idea for the first scene.');
      expect(t.h.logs.error).toEqual([]);
    });
  }

  it('a scene removed while it is building leaves no version folder and no state entry', async () => {
    const t = make();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(4));
    t.h.ports.hold('scene.bundleAndStill');
    t.orch.start(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    const rest = (await t.h.store.getStoryboard(id))!.scenes.filter((s) => s.id !== 's1');
    await t.h.store.saveStoryboard(id, rest, 'user');
    t.orch.supersede(id, ['s1']);
    t.h.ports.release('scene.bundleAndStill');
    await t.orch.whenIdle();
    const state = await t.h.store.get(id);
    expect(Object.keys(state.scenes)).toEqual(['s2', 's3', 's4']);
    await expect(fsp.readdir(t.h.store.sceneRoot(id, 's1'))).resolves.toEqual([]);
    expect(t.h.logs.error).toEqual([]);
  });
});
