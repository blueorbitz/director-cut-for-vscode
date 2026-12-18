// Ask AI on the storyboard: the user sees that it works, what it changed, or that it changed nothing.
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import type { JobEvent } from '../../src/app/jobServiceApi';
import { autoPilot, type AutoPilotOptions } from '../helpers/fakeModel';
import { makeHarness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

const uris = { toWebviewUri: (p: string) => `w:${p}` };

async function inReview(edit?: NonNullable<AutoPilotOptions['edit']>) {
  const h = makeHarness();
  const svc = createJobService(h.deps, h.options);
  const events: JobEvent[] = [];
  svc.onDidChange((e) => events.push(e));
  autoPilot(h.client, edit ? { edit } : {});
  const id = await svc.createJob({ title: 'Demo', brief: makeBrief({ source: { type: 'none', value: '' } }) });
  await svc.whenIdle(id);
  return { h, svc, events, id };
}

describe('Ask AI results are shown', () => {
  it('a change: a notice says which version, and the view shows the new storyboard with Keep or Undo', async () => {
    const t = await inReview((_t, v) => ({ storyboardVersion: v, ops: [{ op: 'update', sceneId: 's2', fields: { title: 'Better title' } }] }));
    t.events.length = 0;
    await t.svc.askAi(t.id, 'rename scene two');
    await t.svc.whenIdle(t.id);
    expect(t.events.find((e) => e.kind === 'notice')?.message).toMatch(/changed the storyboard \(version 2\)/);
    const view = await t.svc.getJobView(t.id, uris);
    expect(view.storyboard?.scenes[1]?.title).toBe('Better title');
    expect(view.pendingAiChange?.toVersion).toBe(2);
    expect(view.aiRequestsPending).toBe(0);
  });

  it('no change: a warning says so and shows what the AI said', async () => {
    const t = await inReview();
    t.events.length = 0;
    await t.svc.askAi(t.id, 'make it nicer');
    await t.svc.whenIdle(t.id);
    const warn = t.events.find((e) => e.kind === 'warning');
    expect(warn?.message).toContain('did not change the storyboard');
    expect(warn?.message).toContain('Nothing to change.');
    expect((await t.svc.getJobView(t.id, uris)).storyboard?.version).toBe(1);
  });

  it('the view counts Ask AI requests that wait', async () => {
    const t = await inReview();
    await t.h.store.enqueue(t.id, { type: 'ai', text: 'x' });
    expect((await t.svc.getJobView(t.id, uris)).aiRequestsPending).toBe(1);
  });
});


describe('Ask AI requests never get stuck', () => {
  it('a request left in the queue with nothing running it (VS Code restarted) runs on runQueue', async () => {
    const t = await inReview((_t, v) => ({ storyboardVersion: v, ops: [{ op: 'update', sceneId: 's1', fields: { title: 'From the queue' } }] }));
    await t.h.store.enqueue(t.id, { type: 'ai', text: 'rename scene one' });
    expect((await t.svc.getJobView(t.id, uris)).aiRequestsPending).toBe(1);
    await t.svc.runQueue(t.id);
    await t.svc.whenIdle(t.id);
    const view = await t.svc.getJobView(t.id, uris);
    expect(view.aiRequestsPending).toBe(0);
    expect(view.storyboard?.scenes[0]?.title).toBe('From the queue');
  });

  it('two quick requests both run', async () => {
    let n = 0;
    const t = await inReview((_t, v) => ({ storyboardVersion: v, ops: [{ op: 'update', sceneId: 's1', fields: { title: 'Edit ' + ++n } }] }));
    await Promise.all([t.svc.askAi(t.id, 'one'), t.svc.askAi(t.id, 'two')]);
    await t.svc.whenIdle(t.id);
    await new Promise((r) => setTimeout(r, 50));
    await t.svc.whenIdle(t.id);
    const view = await t.svc.getJobView(t.id, uris);
    expect(view.aiRequestsPending).toBe(0);
    expect(view.storyboard?.version).toBe(3);
  });

  it('stopAi drops waiting requests', async () => {
    const t = await inReview();
    await t.h.store.enqueue(t.id, { type: 'ai', text: 'x' });
    await t.h.store.enqueue(t.id, { type: 'ai', text: 'y' });
    await t.svc.stopAi(t.id);
    expect((await t.svc.getJobView(t.id, uris)).aiRequestsPending).toBe(0);
  });
});
