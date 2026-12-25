// Workspace Trust and the setup preflight, enforced once around the service (A-06, A-07, D-9).
import { describe, expect, it } from 'vitest';
import type { Logger, SetupItem, SetupReport } from '../../src/core/ports';
import { routeViewMessage, TRUST_BY_MESSAGE, type PanelActions, type RouterContext } from '../../src/ui/panelRouter';
import { BlockedError, guardService, PREFLIGHT_GATED, setupBlockedText, TRUST_GATED, type Blocked } from '../../src/ui/serviceGuard';
import { untrustedText } from '../../src/ui/trustText';
import { FakeJobService } from '../helpers/fakeJobService';
import { FakePorts } from '../helpers/fakePorts';

const log: Logger = { debug() {}, info() {}, warn() {}, error() {} };

const failing: SetupItem = {
  id: 'runtime',
  label: 'Remotion runtime',
  state: 'fail',
  required: true,
  detail: 'Not installed.',
  fixAction: 'installRuntime'
};
const notReady: SetupReport = { items: [failing], ready: false };

function setup(trusted = true, report: SetupReport = { items: [], ready: true }) {
  const fake = new FakeJobService();
  fake.addJob({ id: 'j1', status: 'storyboard_review' });
  const ports = new FakePorts();
  ports.setupReport = report;
  const blocked: Blocked[] = [];
  const state = { trusted };
  const guarded = guardService(fake, { isTrusted: () => state.trusted, setup: () => ports.setup, onBlocked: (b) => void blocked.push(b), log });
  return { fake, ports, blocked, state, guarded };
}

describe('service guard: Workspace Trust', () => {
  it('stops every model, build and sign-in call in an untrusted workspace with one message and does not reach the service', async () => {
    const { fake, blocked, guarded } = setup(false);
    const calls: Array<() => Promise<unknown>> = [
      () => guarded.createJob({ title: 't', brief: fake.jobs.get('j1')!.brief }),
      () => guarded.startUnderstanding('j1'),
      () => guarded.askAi('j1', 'x'),
      () => guarded.chatSend('j1', 'x'),
      () => guarded.confirmStoryboard('j1'),
      () => guarded.startBuilding('j1'),
      () => guarded.resume('j1'),
      () => guarded.rebuild('j1', 's1'),
      () => guarded.feedback('j1', 's1', 'x'),
      () => guarded.editNarration('j1', 's1', 'x'),
      () => guarded.reviewScene('j1', 's1'),
      () => guarded.makeFinalCut('j1'),
      () => guarded.signIn('j1')
    ];
    expect(calls).toHaveLength(Object.keys(TRUST_GATED).length);
    for (const call of calls) {
      const err = await call().then(
        () => undefined,
        (e: unknown) => e
      );
      expect(err).toBeInstanceOf(BlockedError);
      expect((err as BlockedError).reported).toBe(true);
    }
    expect(blocked).toHaveLength(calls.length);
    expect(blocked.every((b) => b.kind === 'untrusted')).toBe(true);
    expect(blocked[0]?.message).toBe(untrustedText('Asking the crew (model calls)'));
    expect(fake.calls.filter((c) => Object.keys(TRUST_GATED).includes(c.method))).toEqual([]);
  });

  it('still lets an untrusted workspace browse, edit a draft, pause and cancel', async () => {
    const { fake, guarded, blocked } = setup(false);
    expect((await guarded.listJobs()).jobs).toHaveLength(1);
    await guarded.getJobView('j1', { toWebviewUri: (p) => p });
    await guarded.saveBrief('j1', fake.jobs.get('j1')!.brief);
    await guarded.pause('j1');
    await guarded.cancel('j1');
    expect(blocked).toEqual([]);
    expect(fake.calls.map((c) => c.method)).toEqual(expect.arrayContaining(['listJobs', 'saveBrief', 'pause', 'cancel']));
  });

  it('the BlockedError is not marked reported when nobody can show it', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'j1' });
    const guarded = guardService(fake, { isTrusted: () => false, setup: () => undefined, log });
    const err = await guarded.startBuilding('j1').catch((e: unknown) => e);
    expect((err as BlockedError).reported).toBe(false);
    expect((err as BlockedError).message).toContain('not trusted');
  });
});

describe('service guard: setup preflight (R1.5)', () => {
  it('blocks a build, a resume and a rebuild while a required item fails, naming the item, and never starts the work', async () => {
    const { fake, blocked, guarded } = setup(true, notReady);
    for (const call of [() => guarded.confirmStoryboard('j1'), () => guarded.startBuilding('j1'), () => guarded.resume('j1'), () => guarded.rebuild('j1', 's1'), () => guarded.makeFinalCut('j1')]) {
      await expect(call()).rejects.toBeInstanceOf(BlockedError);
    }
    expect(blocked.every((b) => b.kind === 'setup')).toBe(true);
    expect(blocked[0]?.message).toBe(setupBlockedText(failing));
    expect(blocked[0]?.message).toContain('Remotion runtime');
    expect(blocked[0]?.message).toContain('Check Setup');
    expect(fake.calls.map((c) => c.method).filter((m) => PREFLIGHT_GATED.has(m) && m !== 'listJobs')).toEqual([]);
  });

  it('ignores optional failures and lets the call through when every required item passes', async () => {
    const optional: SetupItem = { ...failing, id: 'ffmpeg', required: false, state: 'warn' };
    const { fake, ports, blocked, guarded } = setup(true, { items: [optional], ready: true });
    await guarded.startBuilding('j1');
    expect(blocked).toEqual([]);
    expect(ports.calls.filter((c) => c.key === 'setup.check')).toHaveLength(1);
    expect(fake.calls.map((c) => c.method)).toContain('startBuilding');
  });

  it('uses the exact fix command when the item has one', () => {
    expect(setupBlockedText({ ...failing, fixAction: undefined, fixCommand: 'npm i' })).toContain('Fix: npm i');
  });

  it('does not check the runtime to resume a job that is still writing its storyboard', async () => {
    const { fake, ports, guarded } = setup(true, notReady);
    fake.addJob({ id: 'j2', status: 'understanding' });
    await guarded.resume('j2');
    expect(ports.calls.filter((c) => c.key === 'setup.check')).toHaveLength(0);
    expect(fake.calls.map((c) => c.method)).toContain('resume');
  });

  it('lets the call through (with a warning) when the check itself throws', async () => {
    const { fake, ports, guarded } = setup(true);
    ports.setup.check = () => Promise.reject(new Error('boom'));
    await guarded.startBuilding('j1');
    expect(fake.calls.map((c) => c.method)).toContain('startBuilding');
  });
});

describe('panel router: Workspace Trust (D-9)', () => {
  function routerSetup(trusted: boolean) {
    const fake = new FakeJobService();
    fake.addJob({ id: 'j1', status: 'storyboard_review' });
    const asked: string[] = [];
    const notes: string[] = [];
    const noop = () => Promise.resolve();
    const actions: PanelActions = {
      confirmThirdParty: () => Promise.resolve(false),
      offerSignedIn: () => undefined,
      finalCut: noop,
      deleteOldScenes: noop,
      compareStoryboards: noop,
      compareVersions: noop,
      openSceneFile: noop,
    openPreviewLarge: noop,
    openCriticLog: noop,
    copyCriticPrompt: noop,
    pickCriticModel: noop,
      openOutput: noop,
      revealOutput: noop,
      copyOutput: noop,
      pickModel: noop,
      openStoryboardJson: noop,
      notify: (_l, t) => void notes.push(t),
      requireTrust: (f) => {
        asked.push(f);
        return trusted;
      }
    };
    const chats: string[] = [];
    const ctx: RouterContext = {
      api: fake,
      actions,
      log,
      jobId: 'j1',
      pushState: noop,
      chat: (t) => {
        chats.push(t);
        return Promise.resolve();
      }
    };
    return { fake, asked, notes, chats, ctx };
  }

  const MESSAGES: Record<string, unknown> = {
    startUnderstanding: { t: 'startUnderstanding' },
    retry: { t: 'retry' },
    askAi: { t: 'askAi', text: 'x' },
    chatSend: { t: 'chatSend', text: 'x' },
    confirm: { t: 'confirm' },
    startBuilding: { t: 'startBuilding' },
    buildAll: { t: 'buildAll' },
    runQueue: { t: 'runQueue' },
    resume: { t: 'resume' },
    rebuild: { t: 'rebuild', sceneId: 's1' },
    feedback: { t: 'feedback', sceneId: 's1', text: 'x' },
    editNarration: { t: 'editNarration', sceneId: 's1', text: 'x' },
    reviewScene: { t: 'reviewScene', sceneId: 's1' },
    signIn: { t: 'signIn' }
  };

  it('every message that starts work is gated, and an untrusted workspace gets the one prompt and no service call', async () => {
    expect(Object.keys(MESSAGES).sort()).toEqual(Object.keys(TRUST_BY_MESSAGE).sort());
    for (const [name, raw] of Object.entries(MESSAGES)) {
      const { fake, asked, notes, chats, ctx } = routerSetup(false);
      expect(await routeViewMessage(ctx, raw), name).toBe(false);
      expect(asked, name).toEqual([TRUST_BY_MESSAGE[name]]);
      expect(notes, name).toEqual([]);
      expect(chats, name).toEqual([]);
      expect(fake.calls.filter((c) => c.method !== 'getJobView'), name).toEqual([]);
    }
  });

  it('a trusted workspace routes them as before, and browsing messages never ask for trust', async () => {
    const { fake, asked, ctx } = routerSetup(true);
    expect(await routeViewMessage(ctx, { t: 'confirm' })).toBe(true);
    expect(fake.calls.map((c) => c.method)).toContain('confirmStoryboard');
    const untrusted = routerSetup(false);
    expect(await routeViewMessage(untrusted.ctx, { t: 'refresh' })).toBe(true);
    expect(await routeViewMessage(untrusted.ctx, { t: 'setStep', step: 'storyboard' })).toBe(true);
    expect(untrusted.asked).toEqual([]);
    expect(asked).toEqual(['Building scenes and rendering']);
  });

  it('shows a guard failure once: a reported BlockedError is not notified again, any other error is', async () => {
    const reported = routerSetup(true);
    reported.fake.failNext.set('confirmStoryboard', new BlockedError('Setup is not ready.', true));
    expect(await routeViewMessage(reported.ctx, { t: 'confirm' })).toBe(false);
    expect(reported.notes).toEqual([]);
    const unreported = routerSetup(true);
    unreported.fake.failNext.set('confirmStoryboard', new BlockedError('Not trusted.', false));
    await routeViewMessage(unreported.ctx, { t: 'confirm' });
    expect(unreported.notes).toEqual(['Not trusted.']);
  });
});
