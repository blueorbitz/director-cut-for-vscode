// Fixes from 2026-12-18 night: Piper checksum, rebuild while the storyboard is open, why a scene builder stopped.
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { PIPER_BINARIES, PIPER_VOICES } from '../../src/infra/piperAssets';
import { autoPilot, say } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';

describe('Piper downloads', () => {
  it('every pinned checksum is a full SHA-256', () => {
    const assets = [...Object.values(PIPER_BINARIES), ...Object.values(PIPER_VOICES).flatMap((v) => (v ? [v.model, v.config] : []))];
    expect(assets.length).toBeGreaterThan(4);
    for (const a of assets) expect(a?.sha256, a?.file).toMatch(/^[0-9a-f]{64}$/);
  });
  it('the voice config hash is the verified one', () => {
    expect(PIPER_VOICES['en_US-lessac-medium']?.config.sha256).toBe('efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0');
  });
});

async function builtThenReopened() {
  const h = makeHarness();
  const svc = createJobService(h.deps, h.options);
  autoPilot(h.client);
  const id = await jobBuilding(h, fauxScenes(3));
  await svc.startBuilding(id);
  await svc.whenIdle(id);
  // The user opens the storyboard again after the build.
  await h.store.transition(id, 'storyboard_review', 'ui');
  return { h, svc, id };
}

describe('rebuild while the storyboard is open for review', () => {
  it('confirms and builds the scene instead of dropping the request', async () => {
    const { h, svc, id } = await builtThenReopened();
    await svc.rebuild(id, 's2');
    await svc.whenIdle(id);
    const s = await h.store.get(id);
    expect(s.requests).toEqual([]);
    expect(s.scenes.s2?.version).toBe(2);
    expect(s.status).toBe('scenes_review');
  });

  it('refuses while an AI change waits for Keep or Undo', async () => {
    const { h, svc, id } = await builtThenReopened();
    const { promises: fsp } = await import('node:fs');
    const path = await import('node:path');
    const { AI_CHANGE_FILE } = await import('../../src/agent/tools/storyboardTools');
    await fsp.writeFile(path.join(h.store.jobDir(id), AI_CHANGE_FILE), JSON.stringify({ fromVersion: 1, toVersion: 1, summary: 'x', requestId: 'r0' }));
    await expect(svc.rebuild(id, 's2')).rejects.toThrow('Keep or Undo');
    expect((await h.store.get(id)).requests).toEqual([]);
  });

  it('a scene request in the queue survives an Ask AI drain in review', async () => {
    const { h, svc, id } = await builtThenReopened();
    await h.store.enqueue(id, { type: 'rebuild', text: '', sceneId: 's1' });
    await svc.askAi(id, 'shorter titles');
    await svc.whenIdle(id);
    expect((await h.store.get(id)).requests.map((r) => r.type)).toEqual(['rebuild']);
  });
});

describe('a scene builder that stops without writing', () => {
  it('says what the model last said', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client, {
      override: (role) => (role === 'scene-builder' ? say('I think the layout needs more research first.') : undefined)
    });
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.startBuilding(id);
    await svc.whenIdle(id);
    const err = (await h.store.get(id)).scenes.s1?.error ?? '';
    expect(err).toContain('stopped without writing the scene');
    expect(err).toContain('I think the layout needs more research first.');
  });
});
