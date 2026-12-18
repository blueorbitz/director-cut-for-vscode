// When the model fails while writing the storyboard, the user can fix the brief or the model and try again.
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { DRAFT_TITLE } from '../../src/core/schemas';
import { routeViewMessage, type PanelActions, type RouterContext } from '../../src/ui/panelRouter';
import { makeHarness } from '../helpers/appHarness';
import { FakeJobService } from '../helpers/fakeJobService';
import { autoPilot, fail } from '../helpers/fakeModel';
import { makeBrief } from '../helpers/fixtures';

describe('a failed storyboard run can be tried again', () => {
  it('model error -> failed with the reason -> new brief and Try again -> storyboard', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    h.client.enqueue(fail('unknown', 'Invalid request: Tool call part must be followed by a User message'));
    const id = await svc.createDraft({ title: DRAFT_TITLE, brief: makeBrief({ text: '', source: { type: 'none', value: '' } }) });
    await svc.saveBrief(id, makeBrief({ text: 'Show the checkout', source: { type: 'none', value: '' } }));
    await svc.startUnderstanding(id);
    await svc.whenIdle(id);
    let s = await h.store.get(id);
    expect(s.status).toBe('failed');
    expect(s.error).toBeTruthy();

    // The user edits the brief and tries again.
    autoPilot(h.client);
    await svc.saveBrief(id, makeBrief({ text: 'Show the new checkout page', source: { type: 'none', value: '' } }));
    expect((await h.store.get(id)).status).toBe('failed');
    await svc.reopen(id);
    await svc.whenIdle(id);
    s = await h.store.get(id);
    expect(s.status).toBe('storyboard_review');
    expect(s.error).toBeUndefined();
    expect(s.brief.text).toBe('Show the new checkout page');
  });
});

describe('retry message', () => {
  const noop = async () => undefined;
  const actions = {
    confirmThirdParty: async () => true,
    offerSignedIn: () => undefined,
    finalCut: noop,
    compareStoryboards: noop,
    compareVersions: noop,
    openSceneFile: noop,
    openPreviewLarge: noop,
    openOutput: noop,
    revealOutput: noop,
    copyOutput: noop,
    pickModel: noop,
    openStoryboardJson: noop,
    notify: () => undefined,
    requireTrust: () => true
  } as unknown as PanelActions;

  it('saves the brief first when it comes with the message, then reopens', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'j1', status: 'failed', step: 'brief' });
    const ctx = { api: fake, actions, log: { debug() {}, info() {}, warn() {}, error() {} }, jobId: 'j1', pushState: noop, chat: noop } as unknown as RouterContext;
    const brief = makeBrief({ text: 'fixed' });
    expect(await routeViewMessage(ctx, { t: 'retry', brief })).toBe(true);
    const order = fake.calls.map((c) => c.method).filter((m) => m === 'saveBrief' || m === 'reopen');
    expect(order).toEqual(['saveBrief', 'reopen']);
    expect(await routeViewMessage(ctx, { t: 'retry' })).toBe(true);
    expect(fake.calls.map((c) => c.method).filter((m) => m === 'reopen')).toHaveLength(2);
  });
});

describe('a model is chosen in the click, not in the background', () => {
  it('askAi is not sent when no model is picked and the user does not pick one', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'j1', status: 'storyboard_review', step: 'storyboard' });
    const notes: string[] = [];
    const a = { requireTrust: () => true, ensureModel: async () => false, notify: (_l: string, t: string) => void notes.push(t) } as unknown as PanelActions;
    const ctx = { api: fake, actions: a, log: { debug() {}, info() {}, warn() {}, error() {} }, jobId: 'j1', pushState: async () => undefined, chat: async () => undefined } as unknown as RouterContext;
    expect(await routeViewMessage(ctx, { t: 'askAi', text: 'shorter' })).toBe(false);
    expect(fake.callsOf('askAi')).toHaveLength(0);
    expect(notes[0]).toContain('Pick a model first');
    const ok = { ...a, ensureModel: async () => true } as unknown as PanelActions;
    expect(await routeViewMessage({ ...ctx, actions: ok }, { t: 'askAi', text: 'shorter' })).toBe(true);
    expect(fake.callsOf('askAi')).toHaveLength(1);
    // Opening a file needs no model.
    expect(await routeViewMessage(ctx, { t: 'stopAi' })).toBe(true);
  });
});