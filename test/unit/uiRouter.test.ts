import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../src/core/ports';
import { routeViewMessage, type PanelActions, type RouterContext } from '../../src/ui/panelRouter';
import { FakeJobService } from '../helpers/fakeJobService';

function makeActions(over: Partial<PanelActions> = {}): PanelActions & { log: string[] } {
  const log: string[] = [];
  const rec = (n: string) => (...a: unknown[]) => {
    log.push(`${n}:${a.join(',')}`);
    return Promise.resolve();
  };
  return {
    log,
    confirmThirdParty: (j, u) => {
      log.push(`confirmThirdParty:${j},${u}`);
      return Promise.resolve(true);
    },
    offerSignedIn: (j) => void log.push(`offerSignedIn:${j}`),
    finalCut: rec('finalCut'),
    deleteOldScenes: rec('deleteOldScenes'),
    compareStoryboards: rec('compareStoryboards'),
    compareVersions: rec('compareVersions'),
    openSceneFile: rec('openSceneFile'),
  openPreviewLarge: rec('openPreviewLarge'),
    openCriticLog: rec('openCriticLog'),
    copyCriticPrompt: rec('copyCriticPrompt'),
    pickCriticModel: rec('pickCriticModel'),
    openOutput: rec('openOutput'),
    revealOutput: rec('revealOutput'),
    copyOutput: rec('copyOutput'),
    pickModel: rec('pickModel'),
    openStoryboardJson: rec('openStoryboardJson'),
    notify: (l, t) => void log.push(`notify:${l}:${t}`),
    requireTrust: () => true,
    ...over
  };
}

describe('panel message routing', () => {
  let fake: FakeJobService;
  let actions: ReturnType<typeof makeActions>;
  let logs: string[];
  let pushes: number;
  let chats: string[];
  let ctx: RouterContext;

  beforeEach(() => {
    fake = new FakeJobService();
    fake.addJob({ id: 'j1' });
    actions = makeActions();
    logs = [];
    pushes = 0;
    chats = [];
    const log: Logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: (m) => void logs.push(`warn:${m}`),
      error: (m) => void logs.push(`error:${m}`)
    };
    ctx = {
      api: fake,
      actions,
      log,
      jobId: 'j1',
      pushState: () => {
        pushes++;
        return Promise.resolve();
      },
      chat: (t) => {
        chats.push(t);
        return Promise.resolve();
      }
    };
  });

  const only = (method: string) => fake.calls.filter((c) => c.method === method);

  it('routes plain edits to the matching service methods', async () => {
    const brief = fake.jobs.get('j1')!.brief;
    expect(await routeViewMessage(ctx, { t: 'setStep', step: 'scenes' })).toBe(true);
    await routeViewMessage(ctx, { t: 'saveBrief', brief });
    await routeViewMessage(ctx, { t: 'saveStoryboard', scenes: fake.jobs.get('j1')!.scenes });
    await routeViewMessage(ctx, { t: 'askAi', text: 'shorter', sceneId: 's1' });
    await routeViewMessage(ctx, { t: 'keepAiChange' });
    await routeViewMessage(ctx, { t: 'undoAiChange' });
    await routeViewMessage(ctx, { t: 'restoreStoryboard', version: 2 });
    await routeViewMessage(ctx, { t: 'feedback', sceneId: 's1', text: 'bigger' });
    await routeViewMessage(ctx, { t: 'rebuild', sceneId: 's2' });
    await routeViewMessage(ctx, { t: 'editNarration', sceneId: 's3', text: 'Hi' });
    await routeViewMessage(ctx, { t: 'chatStop' });
    expect(only('setStep')[0]?.args).toEqual(['j1', 'scenes']);
    expect(only('saveBrief')[0]?.args[0]).toBe('j1');
    expect(only('saveStoryboard')[0]?.args[0]).toBe('j1');
    expect(only('askAi')[0]?.args).toEqual(['j1', 'shorter', 's1']);
    expect(only('keepAiChange')).toHaveLength(1);
    expect(only('undoAiChange')).toHaveLength(1);
    expect(only('restoreStoryboard')[0]?.args).toEqual(['j1', 2]);
    expect(only('feedback')[0]?.args).toEqual(['j1', 's1', 'bigger']);
    expect(only('rebuild')[0]?.args).toEqual(['j1', 's2']);
    expect(only('editNarration')[0]?.args).toEqual(['j1', 's3', 'Hi']);
    expect(only('chatStop')[0]?.args).toEqual(['j1']);
  });

  it('routes every gate message to its gate method', async () => {
    await routeViewMessage(ctx, { t: 'confirm' });
    await routeViewMessage(ctx, { t: 'startBuilding' });
    await routeViewMessage(ctx, { t: 'buildAll' });
    await routeViewMessage(ctx, { t: 'accept', sceneId: 's1' });
    await routeViewMessage(ctx, { t: 'unaccept', sceneId: 's1' });
    await routeViewMessage(ctx, { t: 'pause' });
    await routeViewMessage(ctx, { t: 'resume' });
    await routeViewMessage(ctx, { t: 'cancel' });
    await routeViewMessage(ctx, { t: 'finalCut' });
    expect(only('confirmStoryboard')[0]?.args).toEqual(['j1']);
    expect(only('startBuilding')[0]?.args).toEqual(['j1']);
    expect(only('buildAll')[0]?.args).toEqual(['j1']);
    expect(only('acceptScene')[0]?.args).toEqual(['j1', 's1']);
    expect(only('unacceptScene')[0]?.args).toEqual(['j1', 's1']);
    expect(only('pause')).toHaveLength(1);
    expect(only('resume')).toHaveLength(1);
    expect(only('cancel')).toHaveLength(1);
    expect(actions.log).toContain('finalCut:j1');
    // The final cut goes through the progress wrapper, not straight to the service.
    expect(only('makeFinalCut')).toHaveLength(0);
  });

  it('routes editor and file actions to the host actions', async () => {
    await routeViewMessage(ctx, { t: 'compareStoryboards', a: 1, b: 2 });
    await routeViewMessage(ctx, { t: 'compareVersions', sceneId: 's1', a: 1, b: 2 });
    await routeViewMessage(ctx, { t: 'openSceneFile', sceneId: 's1' });
  await routeViewMessage(ctx, { t: 'openPreviewLarge', sceneId: 's1' });
    await routeViewMessage(ctx, { t: 'openOutput', name: 'final.mp4' });
    await routeViewMessage(ctx, { t: 'revealOutput' });
    await routeViewMessage(ctx, { t: 'copyOutput' });
    await routeViewMessage(ctx, { t: 'openStoryboardJson' });
    expect(actions.log).toEqual([
      'compareStoryboards:j1,1,2',
      'compareVersions:j1,s1,1,2',
      'openSceneFile:j1,s1',
    'openPreviewLarge:j1,s1',
      'openOutput:j1,final.mp4',
      'revealOutput:j1',
      'copyOutput:j1',
      'openStoryboardJson:j1'
    ]);
  });

  it('routes the Review with AI messages: the service for review, cancel and applied; the host actions for the log, the prompt and the critic pick', async () => {
    await routeViewMessage(ctx, { t: 'reviewScene', sceneId: 's1' });
    await routeViewMessage(ctx, { t: 'cancelReview', sceneId: 's1' });
    await routeViewMessage(ctx, { t: 'reviewApplied', sceneId: 's1', n: 2 });
    await routeViewMessage(ctx, { t: 'openCriticLog', sceneId: 's1', n: 2 });
    await routeViewMessage(ctx, { t: 'copyCriticPrompt', sceneId: 's1', n: 2 });
    const before = pushes;
    await routeViewMessage(ctx, { t: 'pickCriticModel' });
    expect(only('reviewScene')[0]?.args).toEqual(['j1', 's1']);
    expect(only('cancelReview')[0]?.args).toEqual(['j1', 's1']);
    expect(only('reviewApplied')[0]?.args).toEqual(['j1', 's1', 2]);
    expect(actions.log).toEqual(['openCriticLog:j1,s1,2', 'copyCriticPrompt:j1,s1,2', 'pickCriticModel:j1']);
    expect(pushes).toBe(before + 1);
  });

  it('pushes state on ready and refresh, and sends chat text to the chat handler', async () => {
    await routeViewMessage(ctx, { t: 'ready' });
    await routeViewMessage(ctx, { t: 'refresh' });
    await routeViewMessage(ctx, { t: 'chatSend', text: 'hello' });
    expect(pushes).toBe(2);
    expect(chats).toEqual(['hello']);
  });

  it('sign-in starts the browser then offers the save button', async () => {
    await routeViewMessage(ctx, { t: 'signIn' });
    expect(only('signIn')).toHaveLength(1);
    expect(actions.log).toContain('offerSignedIn:j1');
  });

  it('allowUrl asks with the URL the job is waiting on and allows only on yes', async () => {
    const view = await fake.getJobView('j1', { toWebviewUri: (p) => p });
    vi.spyOn(fake, 'getJobView').mockResolvedValue({ ...view, run: { ...view.run, needsUrlConfirm: 'https://third.example/x' } });
    await routeViewMessage(ctx, { t: 'allowUrl' });
    expect(actions.log).toContain('confirmThirdParty:j1,https://third.example/x');
    expect(only('allowThirdParty')[0]?.args).toEqual(['j1', 'https://third.example/x']);

    fake.calls.length = 0;
    actions = makeActions({ confirmThirdParty: () => Promise.resolve(false) });
    ctx.actions = actions;
    await routeViewMessage(ctx, { t: 'allowUrl' });
    expect(only('allowThirdParty')).toHaveLength(0);
  });

  it('allowUrl with no waiting URL does nothing and is logged', async () => {
    await routeViewMessage(ctx, { t: 'allowUrl' });
    expect(only('allowThirdParty')).toHaveLength(0);
    expect(logs.join()).toContain('no URL is waiting');
  });

  it('rejects invalid messages and logs them without calling the service', async () => {
    const bad: unknown[] = [null, 'x', { t: 'nope' }, { t: 'setStep', step: 'evil' }, { t: 'accept' }, { t: 'restoreStoryboard', version: -1 }, { t: 'feedback', sceneId: 's1', text: 5 }];
    for (const m of bad) expect(await routeViewMessage(ctx, m)).toBe(false);
    expect(fake.calls).toHaveLength(0);
    expect(logs.filter((l) => l.startsWith('warn:Rejected'))).toHaveLength(bad.length);
  });

  it('rejects a scene id that is not in the job', async () => {
    expect(await routeViewMessage(ctx, { t: 'accept', sceneId: 'ghost' })).toBe(false);
    expect(only('acceptScene')).toHaveLength(0);
    expect(logs.join()).toContain('ghost');
  });

  it('reports a failed service call to the user and keeps going', async () => {
    fake.failNext.set('pause', new Error('Only the user can pause.'));
    expect(await routeViewMessage(ctx, { t: 'pause' })).toBe(false);
    expect(actions.log).toContain('notify:error:Only the user can pause.');
    expect(pushes).toBe(1);
  });

  it('uses the storyboard override when the storyboard editor supplies one', async () => {
    const seen: unknown[] = [];
    ctx.saveStoryboard = (s) => {
      seen.push(s);
      return Promise.resolve();
    };
    await routeViewMessage(ctx, { t: 'saveStoryboard', scenes: [] });
    expect(seen).toEqual([[]]);
    expect(only('saveStoryboard')).toHaveLength(0);
  });
});
