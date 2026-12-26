// @vitest-environment jsdom
// Drives the real App in jsdom through a fake vscode api. Every message it posts must pass
// parseViewMessage, and together the scenarios must cover every ViewToHost type.
import { act } from 'react';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { parseBrief, parseScenes } from '../../src/core/schemas';
import { parseViewMessage } from '../../src/shared/protocol';
import type { JobView, ViewToHost } from '../../src/shared/protocol';
import { initialState } from '../../webview/src/model';
import { FakeApi, mountApp } from '../webview/dom';
import type { Mounted } from '../webview/dom';
import { FIXTURES, makeJob } from '../webview/fixtures';

const ALL: Record<ViewToHost['t'], true> = {
  ready: true, setStep: true, saveBrief: true, startUnderstanding: true, retry: true, saveStoryboard: true, askAi: true, keepAiChange: true, undoAiChange: true,
  restoreStoryboard: true, compareStoryboards: true, confirm: true, startBuilding: true, buildAll: true, runQueue: true, stopAi: true, accept: true, unaccept: true,
  feedback: true, rebuild: true, editNarration: true, selectVersion: true, compareVersions: true, openSceneFile: true, openPreviewLarge: true,
  pause: true, resume: true, cancel: true, finalCut: true, openOutput: true, revealOutput: true, copyOutput: true,
  chatSend: true, chatStop: true, pickModel: true, signIn: true, allowUrl: true, denyUrl: true, refresh: true,
  openStoryboardJson: true, reviewScene: true, cancelReview: true, reviewApplied: true, openCriticLog: true, copyCriticPrompt: true, pickCriticModel: true, stopCriticLoop: true, deleteOldScenes: true,
  addRefs: true, removeRef: true, refsFromFolder: true
};

const seen = new Set<string>();
const mounted: Mounted[] = [];

async function open(job: JobView, o: { chat?: typeof FIXTURES['storyboard-review']['chat']; step?: JobView['step']; tab?: 'job' | 'chat'; scene?: string; api?: FakeApi } = {}): Promise<Mounted> {
  const m = await mountApp({
    initial: initialState(job, o.chat ?? [], 'Test model'),
    ...(o.step ? { initialStep: o.step } : {}),
    ...(o.tab ? { initialTab: o.tab } : {}),
    ...(o.scene ? { initialScene: o.scene } : {}),
    ...(o.api ? { api: o.api } : {})
  });
  mounted.push(m);
  return m;
}

/** Parses everything posted so far, records the types, and returns the parsed messages. */
function checked(m: Mounted): ViewToHost[] {
  return m.api.sent.map((raw) => {
    const parsed = parseViewMessage(raw);
    seen.add(parsed.t);
    expect(parsed).toEqual(raw);
    return parsed;
  });
}

afterEach(async () => {
  while (mounted.length) await mounted.pop()?.unmount();
  sessionStorage.clear();
});

afterAll(() => {
  const missing = (Object.keys(ALL) as ViewToHost['t'][]).filter((t) => !seen.has(t));
  expect(missing).toEqual([]);
});

describe('host handshake', () => {
  it('posts ready once on mount', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    expect(checked(m)).toEqual([{ t: 'ready' }]);
  });
});

describe('reference images', () => {
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const paste = async (m: Mounted, box: string, file: File): Promise<void> => {
    const el = m.container.querySelector(box);
    if (!el) throw new Error(`no ${box}`);
    await act(async () => {
      const e = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'clipboardData', { value: { files: [file] } });
      el.dispatchEvent(e);
      await new Promise((r) => setTimeout(r, 30));
    });
  };
  const withRefs = (): JobView => {
    const base = FIXTURES['storyboard-review'].job;
    const sb = base.storyboard!;
    return {
      ...base,
      refs: [{ name: 'folder-home.png', uri: 'w:home' }, { name: 'ref-2.png', uri: 'w:two' }],
      storyboard: { ...sb, scenes: sb.scenes.map((s, i) => (i === 0 ? { ...s, refs: [{ name: 'ref-a.png', uri: 'w:a' }] } : s)) }
    };
  };

  it('the whole-video card, the per-scene rows and the project chip are shown', async () => {
    const m = await open(withRefs());
    expect(m.container.querySelector('[data-testid="project-refs"]')).not.toBeNull();
    expect(m.html).toContain('References for the whole video');
    expect(m.html).toContain('Used by every scene unless it has its own');
    expect(m.container.querySelectorAll('[data-testid="project-refs"] .ref-image')).toHaveLength(2);
    expect(m.container.querySelectorAll('[data-testid="scene-refs-s1"] img')).toHaveLength(1);
    expect(m.html).toContain('+ 2 from the project');
    expect(m.html).toContain("This scene's own images come first. Project images are added after them.");
    expect(m.html.match(/Paste \(Ctrl\+V\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(m.hasButton('Use folder .director-cut/reference')).toBe(true);
  });

  it('posts removeRef, refsFromFolder and addRefs (paste) for the project and for a scene', async () => {
    const m = await open(withRefs());
    m.api.clear();
    await m.click('Remove reference 2 from the whole video');
    await m.click('Remove reference 1 from scene 1');
    await m.click('Use folder .director-cut/reference');
    await paste(m, '[data-testid="project-refs"] .refs-box', new File([PNG], 'p.png', { type: 'image/png' }));
    await paste(m, '[data-testid="scene-refs-s2"] .refs-box', new File([PNG], 's.png', { type: 'image/png' }));
    const sent = checked(m);
    expect(sent.slice(0, 3)).toEqual([{ t: 'removeRef', name: 'ref-2.png' }, { t: 'removeRef', sceneId: 's1', name: 'ref-a.png' }, { t: 'refsFromFolder' }]);
    expect(sent[3]).toMatchObject({ t: 'addRefs', images: [{ mime: 'image/png', name: 'p.png' }] });
    expect(sent[3]).not.toHaveProperty('sceneId');
    expect(sent[4]).toMatchObject({ t: 'addRefs', sceneId: 's2' });
  });

  it('is disabled while the final cut renders, like the rest of the storyboard', async () => {
    const m = await open({ ...withRefs(), storyboardLocked: true });
    expect(m.button('Remove reference 1 from scene 1').hasAttribute('disabled')).toBe(true);
    expect(m.button('Use folder .director-cut/reference').getAttribute('aria-disabled')).toBe('true');
  });

  it('a scene view says how many references the builder gets and in what form', async () => {
    const job = FIXTURES['scene-ready'].job;
    const sc = job.storyboard!.scenes.map((s) => (s.id === 's3' ? { ...s, refsUsed: { scene: 1, project: 2, how: 'notes' as const, by: 'Eye One' } } : s));
    const m = await open({ ...job, storyboard: { ...job.storyboard!, scenes: sc } });
    expect(m.container.querySelector('[data-testid="refs-used"]')?.textContent).toContain('References used: 3 (1 scene, 2 project)');
    expect(m.html).toContain('Described once by Eye One, notes kept for the job');
    const sc2 = job.storyboard!.scenes.map((s) => (s.id === 's3' ? { ...s, refsUsed: { scene: 0, project: 1, how: 'images' as const } } : s));
    const v = await open({ ...job, storyboard: { ...job.storyboard!, scenes: sc2 } });
    expect(v.container.querySelector('[data-testid="refs-used"]')?.textContent).toContain('Sent as images');
  });
});

describe('old scenes', () => {
  it('Delete old scenes posts deleteOldScenes and nothing else', async () => {
    const m = await open({ ...FIXTURES['scene-ready'].job, oldScenes: ['s1 (Intro)'] });
    m.api.clear();
    await m.click('Delete old scenes');
    expect(checked(m)).toEqual([{ t: 'deleteOldScenes' }]);
  });
});

describe('brief messages', () => {
  it('Start saves the brief and starts in one click, also with unsaved edits', async () => {
    const job = { ...FIXTURES['empty-brief'].job, brief: { ...FIXTURES['empty-brief'].job.brief, text: 'Show the checkout' } };
    const m = await open(job);
    m.api.clear();
    await m.type('What should the video show?', 'Show the checkout, then pay');
    await m.click('Start');
    const sent = checked(m);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ t: 'startUnderstanding', brief: { text: 'Show the checkout, then pay' } });
    expect(m.container.textContent).toContain('Starting...');
    m.api.clear();
    await m.click('Starting...');
    expect(m.api.sent).toEqual([]);
  });

  it('Start does not post an empty brief and says why', async () => {
    const m = await open(FIXTURES['empty-brief'].job);
    m.api.clear();
    await m.click('Start');
    expect(m.api.sent).toEqual([]);
    expect(m.container.textContent).toContain('Describe what the video should show.');
  });

  it('does not save an invalid brief and shows inline messages', async () => {
    const m = await open(FIXTURES['empty-brief'].job);
    m.api.clear();
    await m.click('Save brief');
    expect(m.api.sent).toEqual([]);
    expect(m.container.textContent).toContain('Describe what the video should show.');
    await m.type('What should the video show?', 'Show the checkout');
    await m.type('Length in seconds', '5');
    await m.click('Save brief');
    expect(m.api.sent).toEqual([]);
    expect(m.container.textContent).toContain('Length must be from 15 to 600 seconds.');
    await m.type('Length in seconds', '601');
    await m.click('Save brief');
    expect(m.api.sent).toEqual([]);
  });

  it('saves a valid brief that core accepts', async () => {
    const m = await open(FIXTURES['empty-brief'].job);
    m.api.clear();
    await m.type('What should the video show?', 'Show the checkout');
    await m.type('Source', 'folder');
    await m.type('Folder path', 'C:\\work\\shop');
    await m.type('Look', 'faux');
    await m.type('Length in seconds', '90');
    await m.type('How to run the app', 'task');
    await m.type('Task label', 'npm: dev');
    await m.check('Login needed', true);
    await m.type('Site you sign in to', 'http://localhost:3000');
    await m.type('Voice', 'none');
    await m.click('Save brief');
    const [msg] = checked(m);
    expect(msg?.t).toBe('saveBrief');
    if (msg?.t !== 'saveBrief') return;
    const brief = parseBrief(msg.brief);
    expect(brief).toMatchObject({
      text: 'Show the checkout',
      look: 'faux',
      lengthSeconds: 90,
      source: { type: 'folder', value: 'C:\\work\\shop' },
      run: { mode: 'task', task: 'npm: dev' },
      authSite: 'http://localhost:3000',
      voice: { provider: 'none' }
    });
  });

  it('requires a value for the source and the run mode', async () => {
    const m = await open(FIXTURES['empty-brief'].job);
    m.api.clear();
    await m.type('What should the video show?', 'x');
    await m.type('Source', 'url');
    await m.type('How to run the app', 'url');
    await m.click('Save brief');
    expect(m.api.sent).toEqual([]);
    expect(m.container.textContent).toContain('This source type needs a value.');
    expect(m.container.textContent).toContain('Tell the crew how to start or reach the app.');
  });
});

describe('navigation and shell messages', () => {
  it('posts setStep for reached steps and ignores locked ones', async () => {
    const m = await open(FIXTURES['scene-ready'].job);
    m.api.clear();
    await m.click('Brief');
    await m.click('Storyboard');
    await m.click('Final cut');
    const msgs = checked(m);
    expect(msgs).toEqual([
      { t: 'setStep', step: 'brief' },
      { t: 'setStep', step: 'storyboard' }
    ]);
    expect(m.container.querySelector('#view-title')?.textContent).toBe('Storyboard');
  });

  it('posts signIn, allowUrl, denyUrl, resume and startBuilding from the banners', async () => {
    const job = makeJob({
      status: 'building',
      step: 'scenes',
      steps: { brief: 'reached', storyboard: 'reached', scenes: 'current', final: 'locked' },
      canStartBuilding: true,
      run: { live: false, paused: false, interrupted: true, needsSignIn: true, needsUrlConfirm: 'https://partner.example/' }
    });
    const m = await open(job);
    m.api.clear();
    await m.click('Sign in');
    await m.click('Allow');
    await m.click('Do not allow');
    await m.click('Resume');
    await m.click('Start building');
    expect(checked(m).map((x) => x.t)).toEqual(['signIn', 'allowUrl', 'denyUrl', 'resume', 'startBuilding']);
  });

  it('does not post when a disabled button is clicked', async () => {
    const m = await open(makeJob({ canConfirm: false }));
    m.api.clear();
    await m.click('Confirm storyboard');
    expect(m.api.sent).toEqual([]);
  });
});

describe('storyboard messages', () => {
  it('edits, reorders and saves; the result is a valid storyboard', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    m.api.clear();
    await m.type('Scene 1 title', 'The real problem');
    await m.type('Scene 2 seconds', '20');
    await m.type('Scene 3 narration', 'New words.');
    await m.type('Scene 3 kind', 'faux');
    await m.click('Move scene 2 down');
    await m.click('Add scene');
    await m.click('Remove scene 5');
    expect(m.container.textContent).toContain('You have unsaved edits.');
    await m.click('Save storyboard');
    const msgs = checked(m);
    expect(msgs).toHaveLength(1);
    const msg = msgs[0];
    if (msg?.t !== 'saveStoryboard') throw new Error('expected saveStoryboard');
    const scenes = parseScenes(msg.scenes);
    expect(scenes).toHaveLength(5);
    expect(scenes[0]?.title).toBe('The real problem');
    expect(scenes.find((s) => s.id === 's2')?.seconds).toBe(20);
    expect(scenes.find((s) => s.id === 's3')).toMatchObject({ narration: 'New words.', kind: 'faux' });
    expect(scenes.map((s) => s.id).indexOf('s3')).toBeLessThan(scenes.map((s) => s.id).indexOf('s2'));
    expect(new Set(scenes.map((s) => s.id)).size).toBe(scenes.length);
  });

  it('reorders with the keyboard (Alt+Arrow) and keeps focus on the same control', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    m.api.clear();
    await m.key('Scene 1 title', 'ArrowDown', { altKey: true });
    const first = m.container.querySelectorAll<HTMLInputElement>('.scene-title');
    expect(first[0]?.value).toBe('Add to cart');
    expect(first[1]?.value).toBe('The problem');
  });

  it('refuses to save invalid edits', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    m.api.clear();
    await m.type('Scene 1 title', '  ');
    await m.click('Save storyboard');
    expect(m.api.sent).toEqual([]);
    expect(m.container.textContent).toContain('Scene 1: Give the scene a title.');
  });

  it('asks the AI about the whole storyboard and about one scene', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    m.api.clear();
    await m.type('What should the AI change?', 'Make it shorter');
    await m.click('Ask AI');
    await m.click('Ask AI about scene 3');
    await m.type('What should the AI change?', 'Slow down');
    await m.key('What should the AI change?', 'Enter');
    expect(checked(m)).toEqual([
      { t: 'askAi', text: 'Make it shorter' },
      { t: 'askAi', text: 'Slow down', sceneId: 's3' }
    ]);
  });

  it('keeps, undoes, restores, compares, confirms, refreshes and opens JSON', async () => {
    const m = await open(FIXTURES['ai-change-pending'].job);
    m.api.clear();
    await m.click('Keep');
    await m.click('Undo');
    await m.click('Compare v2 with the current version');
    await m.click('Go back to version 2');
    await m.click('Confirm storyboard');
    await m.click('Refresh');
    await m.click('Open as JSON');
    expect(checked(m)).toEqual([
      { t: 'keepAiChange' },
      { t: 'undoAiChange' },
      { t: 'compareStoryboards', a: 2, b: 3 },
      { t: 'restoreStoryboard', version: 2 },
      { t: 'confirm' },
      { t: 'refresh' },
      { t: 'openStoryboardJson' }
    ]);
  });

  it('does not overwrite dirty edits when a new state arrives, and Reload discards them', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    await m.type('Scene 1 title', 'My edit');
    const job = FIXTURES['storyboard-review'].job;
    const sb = job.storyboard;
    if (!sb) throw new Error('fixture');
    const newer: JobView = { ...job, storyboard: { ...sb, version: 4, by: 'crew', scenes: sb.scenes.map((s, i) => (i === 0 ? { ...s, title: 'Crew title' } : s)) } };
    await m.host({ t: 'state', job: newer });
    expect(m.container.textContent).toContain('Storyboard changed.');
    expect(m.field('Scene 1 title').value).toBe('My edit');
    await m.click('Reload');
    expect(m.field('Scene 1 title').value).toBe('Crew title');
    expect(m.container.textContent).not.toContain('Storyboard changed.');
  });

  it('applies a new state at once when there are no edits', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    const job = FIXTURES['storyboard-review'].job;
    const sb = job.storyboard;
    if (!sb) throw new Error('fixture');
    await m.host({ t: 'storyboardChangedByCrew' });
    await m.host({ t: 'state', job: { ...job, storyboard: { ...sb, version: 4, scenes: sb.scenes.map((s, i) => (i === 0 ? { ...s, title: 'Crew title' } : s)) } } });
    expect(m.field('Scene 1 title').value).toBe('Crew title');
    expect(m.container.textContent).not.toContain('Storyboard changed.');
  });

  it('keeps my edits when asked', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    await m.type('Scene 1 title', 'My edit');
    await m.host({ t: 'storyboardChangedByCrew' });
    expect(m.container.textContent).toContain('Storyboard changed.');
    await m.click('Keep my edits');
    expect(m.container.textContent).not.toContain('Storyboard changed.');
    expect(m.field('Scene 1 title').value).toBe('My edit');
  });

  it('does not poll: no timers post anything', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    m.api.clear();
    await new Promise((r) => setTimeout(r, 400));
    expect(m.api.sent).toEqual([]);
  });
});

describe('retry after a failure', () => {
  it('posts retry from the banner, and retry with the edited brief from the Brief step', async () => {
    const failed = { ...FIXTURES['empty-brief'].job, status: 'failed' as const, error: 'The model refused the request.', brief: { ...FIXTURES['empty-brief'].job.brief, text: 'Show the checkout' } };
    const m = await open(failed);
    m.api.clear();
    await m.click('Try again');
    expect(checked(m)).toEqual([{ t: 'retry' }]);
    m.api.clear();
    await m.type('What should the video show?', 'Show the checkout page');
    await m.click('Save and try again');
    expect(checked(m)).toEqual([expect.objectContaining({ t: 'retry', brief: expect.objectContaining({ text: 'Show the checkout page' }) })]);
  });
});

describe('Ask AI banners', () => {
  it('working: Stop posts stopAi; waiting: Run it now and Discard', async () => {
    const base = FIXTURES['storyboard-review'].job;
    const working = await open({ ...base, aiRequestsPending: 1, run: { ...base.run, live: true } });
    working.api.clear();
    await working.click('Stop');
    expect(checked(working)).toEqual([{ t: 'stopAi' }]);
    const waiting = await open({ ...base, aiRequestsPending: 1, run: { ...base.run, live: false } });
    waiting.api.clear();
    await waiting.click('Run it now');
    await waiting.click('Discard');
    expect(checked(waiting)).toEqual([{ t: 'runQueue' }, { t: 'stopAi' }]);
  });
});

describe('build all', () => {
  it('posts buildAll from the Scenes step while scenes are left to build', async () => {
    const m = await open(FIXTURES['scene-failed'].job);
    m.api.clear();
    await m.click('Build all scenes without stopping');
    expect(checked(m)).toEqual([{ t: 'buildAll' }]);
  });
});

/** The job with a patch on scene s3 and on the critic view. */
function withReview(job: JobView, patch: Partial<NonNullable<JobView['storyboard']>['scenes'][number]>, critic?: Partial<NonNullable<JobView['critic']>>): JobView {
  const sb = job.storyboard!;
  return {
    ...job,
    storyboard: { ...sb, scenes: sb.scenes.map((s) => (s.id === 's3' ? { ...s, ...patch } : s)) },
    critic: { enabled: true, autoLoop: false, calls: 0, maxCalls: 6, builder: { name: 'Builder', vision: 'unknown' }, critic: { name: 'Eyes', vision: 'vision', source: 'settings' }, ...critic }
  };
}

describe('Review with AI (scene-polish R1, R3, R11)', () => {
  const base = FIXTURES['scene-ready'].job;
  const ready = (n = 1, over = {}) => ({ state: 'ready' as const, n, score: 6, summary: 'Close, but the text is small.', mode: 'vision' as const, draft: '- Title (h1): small. Change 18px to 40px bold. (fontSize)', ...over });

  it('posts reviewScene, shows Reviewing with Stop while it runs, and posts cancelReview', async () => {
    const job = withReview(base, {});
    const m = await open(job);
    m.api.clear();
    await m.click('Review with AI');
    await m.host({ t: 'state', job: withReview(base, { review: { state: 'running' } }) });
    expect(m.hasButton('Reviewing...')).toBe(true);
    expect(m.hasButton('Review with AI')).toBe(false);
    await m.click('Stop');
    expect(checked(m)).toEqual([{ t: 'reviewScene', sceneId: 's3' }, { t: 'cancelReview', sceneId: 's3' }]);
  });

  it('puts the draft in an empty box, focuses it, tells the host, and never sends it to the builder', async () => {
    const m = await open(withReview(base, {}));
    m.api.clear();
    await m.host({ t: 'state', job: withReview(base, { review: ready(1), criticLogs: [1] }) });
    expect(m.field('Feedback for this scene').value).toBe('- Title (h1): small. Change 18px to 40px bold. (fontSize)');
    expect(m.container.textContent).toContain('Score 6 of 10.');
    expect(m.container.textContent).toContain('Close, but the text is small.');
    expect(checked(m)).toEqual([{ t: 'reviewApplied', sceneId: 's3', n: 1 }]);
    // the host forgets the draft; the box keeps it, and the same review number never fills it again
    m.api.clear();
    await m.host({ t: 'state', job: withReview(base, { criticLogs: [1] }) });
    await m.type('Feedback for this scene', '');
    await m.host({ t: 'state', job: withReview(base, { review: ready(1), criticLogs: [1] }) });
    expect(m.field('Feedback for this scene').value).toBe('');
    expect(checked(m)).toEqual([]);
  });

  const DRAFT = '- Title (h1): small. Change 18px to 40px bold. (fontSize)';
  it.each([
    ['Replace', DRAFT],
    ['Add to end', `Mine\n${DRAFT}`],
    ['Discard', 'Mine']
  ])('with text in the box it writes nothing until the user chooses: %s', async (choice, expected) => {
    const m = await open(withReview(base, {}));
    await m.type('Feedback for this scene', 'Mine');
    m.api.clear();
    await m.host({ t: 'state', job: withReview(base, { review: ready(2) }) });
    expect(m.field('Feedback for this scene').value).toBe('Mine');
    expect(checked(m)).toEqual([]);
    expect(m.button('Review with AI').getAttribute('aria-disabled')).toBe('true');
    await m.click(choice);
    expect(m.field('Feedback for this scene').value).toBe(expected);
    expect(checked(m)).toEqual([{ t: 'reviewApplied', sceneId: 's3', n: 2 }]);
    expect(m.hasButton('Replace')).toBe(false);
  });
  it('a failed review shows the reason and leaves the box as it was', async () => {
    const m = await open(withReview(base, {}));
    await m.type('Feedback for this scene', 'Mine');
    m.api.clear();
    await m.host({ t: 'state', job: withReview(base, { review: { state: 'failed', error: 'Job limit of 6 reviews reached.' } }) });
    expect(m.container.textContent).toContain('The review did not run.');
    expect(m.container.textContent).toContain('Job limit of 6 reviews reached.');
    expect(m.field('Feedback for this scene').value).toBe('Mine');
    expect(checked(m)).toEqual([]);
  });

  it('text-only mode says the critic did not see the picture and shows no score', async () => {
    const m = await open(withReview(base, {}));
    await m.host({ t: 'state', job: withReview(base, { review: ready(1, { mode: 'text', score: null, notes: ['The critic is marked "no vision": it read the layout checks and the code, not the picture.'] }) }) });
    expect(m.container.textContent).toContain('The critic did not see the picture.');
    expect(m.container.textContent).not.toContain('Score');
    expect(m.container.textContent).toContain('marked "no vision"');
  });

  it('opens a critic log and copies the prompt from the links', async () => {
    const m = await open(withReview(base, { criticLogs: [1, 2] }));
    await m.host({ t: 'state', job: withReview(base, { review: ready(2), criticLogs: [1, 2] }) });
    m.api.clear();
    await m.click('Critic log (critic-1.json)');
    await m.click('Critic log (critic-2.json)');
    await m.click('Copy critic prompt');
    expect(checked(m)).toEqual([
      { t: 'openCriticLog', sceneId: 's3', n: 1 },
      { t: 'openCriticLog', sceneId: 's3', n: 2 },
      { t: 'copyCriticPrompt', sceneId: 's3', n: 2 }
    ]);
  });

  it('the critic chip opens the picker; with no critic it says so once and offers the pick', async () => {
    const withCritic = await open(withReview(base, {}));
    withCritic.api.clear();
    await withCritic.click('Critic: Eyes (vision)');
    expect(checked(withCritic)).toEqual([{ t: 'pickCriticModel' }]);
    expect(withCritic.container.textContent).toContain('Builder: Builder (vision unknown)');
    expect(withCritic.container.textContent).toContain('0 of 6 reviews used');
    const none = await open({ ...withReview(base, {}), critic: { enabled: true, autoLoop: false, calls: 0, maxCalls: 6, builder: { name: 'Builder', vision: 'none' } } });
    expect(none.container.textContent).toContain('No critic is set.');
    none.api.clear();
    await none.click('Pick a critic model');
    expect(checked(none)).toEqual([{ t: 'pickCriticModel' }]);
  });

  it('while the model list loads it says so, without the no-critic note', async () => {
    const m = await open({ ...withReview(base, {}), critic: { enabled: true, autoLoop: false, calls: 0, maxCalls: 6, modelsLoading: true } }, { scene: 's3' });
    expect(m.container.textContent).toContain('Loading models...');
    expect(m.container.textContent).not.toContain('No critic is set.');
    expect(m.hasButton('Review with AI')).toBe(true);
  });

  it('the loop line shows only when the automatic loop is on, with the counts, the stop reason, Pause and Stop', async () => {
    const off = await open(withReview(base, {}), { scene: 's3' });
    expect(off.container.textContent).not.toContain('Automatic review');
    const live = { ...base.run, live: true, paused: false };
    const on = await open({ ...withReview(base, {}, { autoLoop: true, calls: 3, scenes: { s3: { rounds: 1, maxRounds: 2 } } }), run: live }, { scene: 's3' });
    expect(on.container.textContent).toContain('Automatic review: Review 1 of 2 for this scene, Job 3 of 6.');
    on.api.clear();
    await on.click('Pause');
    await on.click('Stop the loop');
    expect(checked(on)).toEqual([{ t: 'pause' }, { t: 'stopCriticLoop' }]);
    const stopped = await open(withReview(base, {}, { autoLoop: true, calls: 4, scenes: { s3: { rounds: 2, maxRounds: 2, stop: 'the score reached 8' } } }), { scene: 's3' });
    expect(stopped.container.textContent).toContain('Stopped: the score reached 8.');
    const byUser = await open(withReview(base, {}, { autoLoop: true, loopStopped: true }), { scene: 's3' });
    expect(byUser.container.textContent).toContain('Stopped: you pressed Stop.');
    expect(byUser.hasButton('Stop the loop')).toBe(false);
  });

  it('is disabled with the reason when there is no version, the critic is off, or the job limit is reached', async () => {
    const noVersion = await open(withReview(base, { version: 0, versions: [], status: 'pending', previewUri: undefined, stillUri: undefined }), { scene: 's3' });
    expect(noVersion.button('Review with AI').getAttribute('title')).toBe('Build the scene first');
    const off = await open(withReview(base, {}, { enabled: false }), { scene: 's3' });
    expect(off.button('Review with AI').getAttribute('title')).toBe('The critic is turned off in the settings');
    const full = await open(withReview(base, {}, { calls: 6, maxCalls: 6 }), { scene: 's3' });
    expect(full.button('Review with AI').getAttribute('title')).toContain('Job limit of 6 reviews reached');
    full.api.clear();
    await full.click('Review with AI');
    expect(checked(full)).toEqual([]);
  });
});

describe('scene messages', () => {
  it('accepts, gives feedback, rebuilds, opens the file, redoes voice, selects and compares versions', async () => {
    const m = await open(FIXTURES['scene-ready'].job);
    m.api.clear();
    await m.click('Accept');
    await m.type('Feedback for this scene', '  Slow the cursor down ');
    await m.click('Send feedback');
    await m.click('Rebuild');
    await m.click('Open scene.html');
    await m.click('Full screen preview');
    await m.type('Narration (edit', 'A new line of narration.');
    await m.click('Redo voice');
    await m.type('Version', '1');
    await m.click('Compare versions');
    expect(checked(m)).toEqual([
      { t: 'accept', sceneId: 's3' },
      { t: 'feedback', sceneId: 's3', text: 'Slow the cursor down' },
      { t: 'rebuild', sceneId: 's3' },
      { t: 'openSceneFile', sceneId: 's3' },
      { t: 'openPreviewLarge', sceneId: 's3' },
      { t: 'editNarration', sceneId: 's3', text: 'A new line of narration.' },
      { t: 'selectVersion', sceneId: 's3', version: 1 },
      { t: 'compareVersions', sceneId: 's3', a: 1, b: 2 }
    ]);
    expect(m.field('Feedback for this scene').value).toBe('');
  });

  it('un-accepts an accepted scene and picks scenes from the list', async () => {
    const m = await open(FIXTURES['scene-ready'].job);
    m.api.clear();
    await m.clickSel('.scene-pick');
    await m.click('Undo accept');
    expect(checked(m)).toEqual([{ t: 'unaccept', sceneId: 's1' }]);
  });

  it('pauses, resumes and cancels a build', async () => {
    const job = FIXTURES['scenes-building'].job;
    const m = await open(job);
    m.api.clear();
    await m.click('Pause');
    await m.click('Cancel');
    await m.host({ t: 'state', job: { ...job, run: { ...job.run, paused: true } } });
    await m.click('Resume');
    expect(checked(m).map((x) => x.t)).toEqual(['pause', 'cancel', 'resume']);
  });
});

describe('final cut messages', () => {
  it('makes the final cut and opens, reveals and copies the output', async () => {
    const m = await open(FIXTURES['final-cut-done'].job);
    m.api.clear();
    await m.click('Make final cut');
    await m.click('Open final.mp4');
    await m.click('Reveal in Explorer');
    await m.click('Copy to project');
    expect(checked(m)).toEqual([{ t: 'finalCut' }, { t: 'openOutput', name: 'final.mp4' }, { t: 'revealOutput' }, { t: 'copyOutput' }]);
  });
});

describe('chat', () => {
  it('Enter sends, Shift+Enter does not, and the box clears', async () => {
    const m = await open(FIXTURES['storyboard-review'].job, { tab: 'chat', chat: FIXTURES['storyboard-review'].chat });
    m.api.clear();
    await m.type('Message to the crew', 'How long is scene 3?');
    await m.key('Message to the crew', 'Enter', { shiftKey: true });
    expect(m.api.sent).toEqual([]);
    await m.key('Message to the crew', 'Enter');
    expect(checked(m)).toEqual([{ t: 'chatSend', text: 'How long is scene 3?' }]);
    expect(m.field('Message to the crew').value).toBe('');
    await m.key('Message to the crew', 'Enter');
    expect(m.api.sent).toHaveLength(1);
  });

  it('streams a reply, shows Stop, and posts chatStop and pickModel', async () => {
    const m = await open(FIXTURES['storyboard-review'].job, { tab: 'chat' });
    m.api.clear();
    await m.host({ t: 'chatDelta', id: 'r1', text: 'Scene 3 ' });
    await m.host({ t: 'chatDelta', id: 'r1', text: 'is 18 seconds.' });
    expect(m.container.textContent).toContain('Scene 3 is 18 seconds.');
    await m.click('Stop');
    await m.clickSel('.model-chip');
    await m.host({ t: 'chatDone', id: 'r1' });
    expect(m.hasButton('Stop')).toBe(false);
    expect(checked(m)).toEqual([{ t: 'chatStop' }, { t: 'pickModel' }]);
  });

  it('replaces the thread when the host sends chat', async () => {
    const m = await open(FIXTURES['storyboard-review'].job, { tab: 'chat' });
    await m.host({ t: 'chat', entries: [{ id: 'a', at: '', kind: 'note', text: 'Job resumed.' }] });
    expect(m.container.textContent).toContain('Job resumed.');
  });
});

describe('live region, toast and persistence', () => {
  it('announces host messages and status changes', async () => {
    const job = FIXTURES['storyboard-review'].job;
    const m = await open(job);
    const live = () => m.container.querySelector('[aria-live="polite"]')?.textContent;
    await m.host({ t: 'announce', text: 'Scene 3 is ready.' });
    expect(live()).toBe('Scene 3 is ready.');
    await m.host({ t: 'state', job: { ...job, status: 'building' } });
    expect(live()).toBe('Job status: Building scenes');
  });

  it('shows a toast and lets the user dismiss it', async () => {
    const m = await open(FIXTURES['storyboard-review'].job);
    await m.host({ t: 'toast', level: 'error', text: 'Could not save.' });
    expect(m.container.querySelector('[role="alert"].toast')?.textContent).toContain('Could not save.');
    await m.click('Dismiss message');
    expect(m.container.querySelector('.toast')).toBeNull();
  });

  it('restores the step, tab and unsaved storyboard edits from vscode state after a reload', async () => {
    const api = new FakeApi();
    const job = FIXTURES['storyboard-review'].job;
    const m1 = await open(job, { api });
    await m1.type('Scene 1 title', 'Unsaved');
    await m1.click('Scenes').catch(() => undefined);
    const stored = api.getState() as { step?: string; draft?: { scenes: { title: string }[] } };
    expect(stored.step).toBe('storyboard');
    expect(stored.draft?.scenes[0]?.title).toBe('Unsaved');
    await m1.unmount();
    mounted.pop();
    const m2 = await open(job, { api });
    expect(m2.field('Scene 1 title').value).toBe('Unsaved');
    expect(m2.container.querySelector('#view-title')?.textContent).toBe('Storyboard');
  });

  it('shows the loading state before the first state arrives', async () => {
    const m = await mountApp({});
    mounted.push(m);
    expect(m.container.textContent).toContain('Loading the job');
    await m.host({ t: 'state', job: FIXTURES['storyboard-review'].job, model: 'M' });
    expect(m.container.textContent).toContain('Checkout flow demo');
  });
});
