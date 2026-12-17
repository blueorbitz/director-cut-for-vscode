import { waitFor } from '../helpers/waitFor';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import type { JobService } from '../../src/app/jobService';
import type { JobEvent, UriMapper } from '../../src/app/jobServiceApi';
import { JobStore } from '../../src/core/jobStore';
import { PortError } from '../../src/core/ports';
import { autoPilot, call, calls, fail } from '../helpers/fakeModel';
import { makeHarness } from '../helpers/appHarness';
import type { Harness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

const uris: UriMapper = { toWebviewUri: (p) => `webview:${p.replace(/\\/g, '/')}` };

function boot(h: Harness = makeHarness()): { h: Harness; svc: JobService; events: JobEvent[] } {
  const svc = createJobService(h.deps, h.options);
  const events: JobEvent[] = [];
  svc.onDidChange((e) => events.push(e));
  return { h, svc, events };
}

const brief = (over = {}) => makeBrief({ source: { type: 'none', value: '' }, ...over });

async function created(t: ReturnType<typeof boot>, b = brief()): Promise<string> {
  const id = await t.svc.createJob({ title: 'My demo', brief: b });
  await t.svc.whenIdle(id);
  return id;
}

async function built(t: ReturnType<typeof boot>, b = brief()): Promise<string> {
  const id = await created(t, b);
  await t.svc.confirmStoryboard(id);
  await t.svc.whenIdle(id);
  return id;
}

describe('JobService flow', () => {
  it('goes from a brief to a finished video: create, review, confirm, build, accept all, final cut, done', async () => {
    const t = boot(makeHarness({ config: (c) => void (c.config.output.copyFinalTo = 'docs/demo') }));
    autoPilot(t.h.client);
    const id = await t.svc.createJob({ title: 'My demo', brief: brief() });
    await t.svc.whenIdle(id);

    let view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('storyboard_review');
    expect(view.step).toBe('storyboard');
    expect(view.steps).toEqual({ brief: 'reached', storyboard: 'current', scenes: 'locked', final: 'locked' });
    expect(view.storyboard?.scenes.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(view.storyboard?.totalSeconds).toBe(24);
    expect(view.storyboard?.estimate).toEqual({ modelCalls: 14, maxModelCalls: 400, recordings: 0, voiceClips: 3 });
    expect(view).toMatchObject({ canConfirm: true, canStartBuilding: false, canMakeFinalCut: false, storyboardLocked: false, requestsPending: 0 });
    expect(view.run).toMatchObject({ live: false, paused: false, interrupted: false });

    await t.svc.confirmStoryboard(id);
    await t.svc.whenIdle(id);
    view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('scenes_review');
    expect(view.steps.scenes).toBe('current');
    const s1 = view.storyboard?.scenes[0];
    expect(s1).toMatchObject({ status: 'ready', version: 1, versions: [1] });
    expect(s1?.previewUri).toMatch(/^webview:.*\/v1\/preview\.mp4$/);
    expect(s1?.stillUri).toMatch(/still\.png$/);
    expect(s1?.captionsUri).toMatch(/captions\.vtt$/);
    expect(s1?.audioUri).toMatch(/voice\.wav$/);
    expect(view.canMakeFinalCut).toBe(false);
    await expect(t.svc.makeFinalCut(id)).rejects.toThrow('Accept every scene');

    for (const s of ['s1', 's2', 's3']) await t.svc.acceptScene(id, s);
    view = await t.svc.getJobView(id, uris);
    expect(view.canMakeFinalCut).toBe(true);
    expect(view.steps.final).toBe('reached');

    await t.svc.makeFinalCut(id);
    expect((await t.svc.getJobView(id, uris)).storyboardLocked).toBe(true);
    await t.svc.whenIdle(id);
    view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('done');
    expect(view.output.map((o) => o.name)).toEqual(['final.mp4', 'subtitles.srt', 'subtitles.vtt', 'script.md', 'storyboard.json']);
    expect(view.output[0]?.uri).toMatch(/^webview:/);
    const list = await t.svc.listJobs();
    expect(list.jobs[0]).toMatchObject({ id, status: 'done', hasOutput: true, storyboardVersion: 1 });
    expect(list.jobs[0]?.scenes.map((s) => s.status)).toEqual(['accepted', 'accepted', 'accepted']);
    expect(await fsp.stat(path.join(t.h.workspaceRoot, 'docs', 'demo', id, 'final.mp4')).then(() => true, () => false)).toBe(true);
    expect(await t.svc.copyOutput(id)).toBe(path.join(t.h.workspaceRoot, 'docs', 'demo', id));
    expect(t.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['created', 'state', 'storyboard', 'scene', 'progress', 'finished']));
    expect(t.h.client.violations).toEqual([]);

    await t.svc.reopen(id);
    expect((await t.svc.getJobView(id, uris)).status).toBe('scenes_review');
  });

  it('refuses gate calls in the wrong state', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t);
    await expect(t.svc.makeFinalCut(id)).rejects.toThrow();
    await expect(t.svc.acceptScene(id, 's1')).rejects.toThrow();
    await expect(t.svc.startBuilding(id)).rejects.toThrow('not building');
    await expect(t.svc.pause(id)).rejects.toThrow();
    await t.svc.confirmStoryboard(id);
    await t.svc.whenIdle(id);
    await expect(t.svc.confirmStoryboard(id)).rejects.toThrow('not waiting for confirmation');
  });

  it('a failed source leaves a readable error and reopen tries again', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t, brief({ source: { type: 'folder', value: 'nope' } }));
    let view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('failed');
    expect(view.error).toContain('Could not read the source');
    await fsp.mkdir(path.join(t.h.workspaceRoot, 'nope'));
    await t.svc.reopen(id);
    await t.svc.whenIdle(id);
    view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('storyboard_review');
    expect(view.error).toBeUndefined();
  });

  it('a third-party URL waits for the user, then runs', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t, brief({ source: { type: 'url', value: 'https://example.com/' } }));
    let view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('awaiting_confirmation');
    expect(view.run.needsUrlConfirm).toBe('https://example.com/');
    expect(t.h.client.calls).toHaveLength(0);
    expect(t.events.some((e) => e.kind === 'needUrlConfirm')).toBe(true);
    await t.svc.allowThirdParty(id, 'https://example.com/');
    await t.svc.whenIdle(id);
    view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('storyboard_review');
    expect(view.run.needsUrlConfirm).toBeUndefined();
    expect((await t.h.store.get(id)).thirdPartyOk).toEqual(['example.com']);
  });

  it('a local URL needs no confirmation', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t, brief({ source: { type: 'url', value: 'http://localhost:3000/' } }));
    expect((await t.svc.getJobView(id, uris)).status).toBe('storyboard_review');
  });

  it('pause stops after the current scene and resume finishes', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t);
    t.h.ports.hold('scene.bundleAndStill');
    await t.svc.confirmStoryboard(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    await t.svc.pause(id);
    t.h.ports.release('scene.bundleAndStill');
    for (let i = 0; i < 200 && (await t.h.store.get(id)).scenes.s1?.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 80));
    let view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('paused');
    expect(view.run.paused).toBe(true);
    expect(view.storyboard?.scenes.map((s) => s.status)).toEqual(['ready', 'pending', 'pending']);
    await t.svc.resume(id);
    await t.svc.whenIdle(id);
    view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('scenes_review');
  });

  it('cancel stops a running build within 5 seconds and marks the job cancelled', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t);
    t.h.ports.hold('scene.bundleAndStill');
    await t.svc.confirmStoryboard(id);
    await t.h.ports.waitForCalls('scene.bundleAndStill', 1);
    const t0 = Date.now();
    await t.svc.cancel(id);
    expect(Date.now() - t0).toBeLessThan(5000);
    const view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('cancelled');
    expect(view.run.live).toBe(false);
    await t.svc.reopen(id);
    expect((await t.svc.getJobView(id, uris)).status).toBe('storyboard_review');
  });

  it('crash and resume: a new service on a new store continues from the first unfinished scene', async () => {
    const h = makeHarness();
    const a = boot(h);
    autoPilot(h.client);
    const id = await created(a);
    h.ports.hold('scene.bundleAndStill');
    await a.svc.confirmStoryboard(id);
    await h.ports.waitForCalls('scene.bundleAndStill', 1);
    // Release and hold in one tick: call 1 already passed its gate, call 2 cannot start before the hold is back.
    h.ports.release('scene.bundleAndStill');
    h.ports.hold('scene.bundleAndStill');
    await h.ports.waitForCalls('scene.bundleAndStill', 2);
    // the window dies here: nothing is stopped cleanly, the owner lock stays on disk
    const store2 = new JobStore({ dataRoot: h.store.dataRoot, sessionId: 'second-window', pidAlive: () => false });
    const h2 = makeHarness({ workspaceRoot: h.workspaceRoot, storeOptions: { sessionId: 'second-window', pidAlive: () => false } });
    expect(store2.isInterrupted(await store2.get(id))).toBe(true);
    const b = boot(h2);
    autoPilot(h2.client);
    expect(await b.svc.findInterrupted()).toEqual([id]);
    expect((await b.svc.getJobView(id, uris)).run.interrupted).toBe(true);
    expect((await b.svc.getJobView(id, uris)).canStartBuilding).toBe(true);
    await b.svc.startBuilding(id);
    await b.svc.whenIdle(id);
    const view = await b.svc.getJobView(id, uris);
    expect(view.status).toBe('scenes_review');
    expect(view.storyboard?.scenes.map((s) => [s.status, s.version])).toEqual([['ready', 1], ['ready', 1], ['ready', 1]]);
    const runs = (await h2.store.readLog(id, 'agent-runs.jsonl')) as Array<{ sceneId?: string; role: string }>;
    expect(runs.filter((r) => r.sceneId === 's1' && r.role === 'scene-builder')).toHaveLength(1);
    h.ports.release('scene.bundleAndStill');
    await a.svc.whenIdle(id).catch(() => undefined);
  });

  it('feedback rebuilds only that scene and takes it out of accepted', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await built(t);
    for (const s of ['s1', 's2', 's3']) await t.svc.acceptScene(id, s);
    await t.svc.feedback(id, 's2', 'make it warmer');
    await t.svc.whenIdle(id);
    const view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('scenes_review');
    expect(view.storyboard?.scenes.map((s) => [s.status, s.version])).toEqual([['accepted', 1], ['ready', 2], ['accepted', 1]]);
    expect(view.storyboard?.scenes[1]?.versions).toEqual([1, 2]);
    await t.svc.unacceptScene(id, 's1');
    expect((await t.svc.getJobView(id, uris)).storyboard?.scenes[0]?.status).toBe('ready');
  });

  it('narration edit and rebuild requests run, and unknown scenes are refused', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await built(t);
    await t.svc.editNarration(id, 's1', 'My own words.');
    await t.svc.whenIdle(id);
    expect(await fsp.readFile(path.join(t.h.store.sceneDir(id, 's1', 2), 'narration.txt'), 'utf8')).toBe('My own words.');
    await t.svc.rebuild(id, 's3');
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).scenes.s3?.version).toBe(2);
    await expect(t.svc.feedback(id, 'zzz', 'x')).rejects.toThrow('no scene zzz');
    await expect(t.svc.feedback(id, 's1', '  ')).rejects.toThrow('Write what to change');
  });

  it('a login page pauses the run, sign-in saves the session and resumes', async () => {
    const t = boot(makeHarness({ config: (c) => void (c.config.auth.site = 'http://localhost:3000/login') }));
    autoPilot(t.h.client, {
      scenes: [
        { id: 'r1', title: 'Rec', kind: 'record', seconds: 8, narration: 'Show it.', url: 'http://localhost:3000/', steps: [{ action: 'goto', url: 'http://localhost:3000/' }] },
        { id: 'f1', title: 'Two', kind: 'faux', seconds: 8, narration: 'Two.' },
        { id: 'f2', title: 'Three', kind: 'faux', seconds: 8, narration: 'Three.' }
      ]
    });
    t.h.ports.failNext('capture.capture', new PortError('LOGIN_REQUIRED', 'login'));
    const id = await created(t, brief({ run: { mode: 'task', task: 'dev' } }));
    await t.svc.confirmStoryboard(id);
    await waitFor(async () => (await t.svc.getJobView(id, uris)).run.needsSignIn === true, 'the sign-in hold');
    let view = await t.svc.getJobView(id, uris);
    expect(view.run).toMatchObject({ live: true, paused: true, needsSignIn: true });
    await t.svc.signIn(id);
    expect(t.h.ports.count('auth.signIn')).toBe(1);
    await t.svc.confirmSignedIn(id);
    await t.svc.whenIdle(id);
    view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('scenes_review');
    expect(t.h.ports.signInSaves).toBe(1);
    expect(t.h.ports.callsOf('capture.capture')[1]?.args[0]).toMatchObject({ authStatePath: path.join(t.h.workspaceRoot, '.director-cut', 'auth', 'state.json') });
    await t.svc.forgetSession();
    expect(t.h.ports.count('auth.forget')).toBe(1);
  });

  it('a model error pauses the run and shows the reason, resume continues', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t);
    t.h.client.enqueue(fail('consent', 'Allow the model first'));
    await t.svc.confirmStoryboard(id);
    await waitFor(async () => (await t.svc.getJobView(id, uris)).run.paused === true, 'the paused run');
    const view = await t.svc.getJobView(id, uris);
    expect(view.run.paused).toBe(true);
    expect(t.events.some((e) => e.kind === 'error' && e.message?.includes('permission'))).toBe(true);
    await t.svc.resume(id);
    await t.svc.whenIdle(id);
    expect((await t.svc.getJobView(id, uris)).status).toBe('scenes_review');
  });
});

describe('JobService: AI edits in review', () => {
  const edit = { edit: (_t: string, v: number) => ({ storyboardVersion: v, ops: [{ op: 'update', sceneId: 's2', fields: { title: 'Better title' } }] }) };

  it('Ask AI saves a new version with a pending change, Keep clears it', async () => {
    const t = boot();
    autoPilot(t.h.client, edit);
    const id = await created(t);
    await t.svc.askAi(id, 'rename scene two');
    await t.svc.whenIdle(id);
    let view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('storyboard_review');
    expect(view.storyboard?.version).toBe(2);
    expect(view.storyboard?.by).toBe('crew');
    expect(view.pendingAiChange).toMatchObject({ fromVersion: 1, toVersion: 2, changed: ['s2'], added: [], removed: [] });
    expect(view.versions.map((v) => v.version)).toEqual([1, 2]);
    await t.svc.keepAiChange(id);
    view = await t.svc.getJobView(id, uris);
    expect(view.pendingAiChange).toBeUndefined();
    expect(view.storyboard?.scenes[1]?.title).toBe('Better title');
  });

  it('Undo restores the previous version as a new version', async () => {
    const t = boot();
    autoPilot(t.h.client, edit);
    const id = await created(t);
    await t.svc.askAi(id, 'rename scene two');
    await t.svc.whenIdle(id);
    await t.svc.undoAiChange(id);
    const view = await t.svc.getJobView(id, uris);
    expect(view.storyboard?.version).toBe(3);
    expect(view.storyboard?.by).toBe('user');
    expect(view.storyboard?.scenes[1]?.title).toBe('Scene 2');
    expect(view.pendingAiChange).toBeUndefined();
    await expect(t.svc.undoAiChange(id)).rejects.toThrow('no AI change');
    const v1 = await t.h.store.getStoryboard(id, 1);
    const v3 = await t.h.store.getStoryboard(id, 3);
    expect(v3?.scenes).toEqual(v1?.scenes);
  });

  it('the user can edit the storyboard, and confirm is blocked while a change is queued or running', async () => {
    const t = boot();
    autoPilot(t.h.client, edit);
    const id = await created(t);
    const sb = (await t.h.store.getStoryboard(id))!;
    await t.svc.saveStoryboard(id, sb.scenes.map((s) => (s.id === 's1' ? { ...s, seconds: 5 } : s)));
    expect((await t.svc.getJobView(id, uris)).storyboard?.version).toBe(2);
    await expect(t.svc.saveStoryboard(id, sb.scenes.slice(0, 2))).rejects.toThrow('at least 3 scenes');
    t.h.client.enqueue({ kind: 'hang' });
    await t.svc.askAi(id, 'something slow');
    await waitFor(async () => (await t.svc.getJobView(id, uris)).canConfirm === false, 'the AI change to start');
    expect((await t.svc.getJobView(id, uris)).canConfirm).toBe(false);
    await expect(t.svc.confirmStoryboard(id)).rejects.toThrow('being changed');
    await t.svc.cancel(id);
    expect((await t.svc.getJobView(id, uris)).status).toBe('cancelled');
  });

  it('a storyboard edit after building rebuilds only the changed scene and returns to building', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await built(t);
    const sb = (await t.h.store.getStoryboard(id))!;
    await t.svc.saveStoryboard(id, sb.scenes.map((s) => (s.id === 's3' ? { ...s, title: 'New third' } : s)));
    await t.svc.whenIdle(id);
    const view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('scenes_review');
    expect(view.storyboard?.scenes.map((s) => s.version)).toEqual([1, 1, 2]);
  });

  it('brief edits in review write a new storyboard; an edit while rendering is refused', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t);
    await t.svc.saveBrief(id, brief({ text: 'A different idea' }));
    await t.svc.whenIdle(id);
    const view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('storyboard_review');
    expect(view.storyboard?.version).toBe(2);
    expect(view.brief.text).toBe('A different idea');
    await expect(t.svc.saveBrief(id, { ...brief(), lengthSeconds: 5 })).rejects.toThrow('lengthSeconds');
  });
});

describe('JobService: chat', () => {
  it('answers from the snapshot, streams text, writes the thread with a run row', async () => {
    const t = boot();
    autoPilot(t.h.client, { chatReply: () => [{ type: 'text', value: 'All three scenes are ' }, { type: 'text', value: 'ready.' }] });
    const id = await built(t);
    const deltas: string[] = [];
    await t.svc.chatSend(id, 'How is it going?', { onDelta: (d) => deltas.push(d) });
    expect(deltas.join('')).toBe('All three scenes are ready.');
    const chatCall = t.h.client.calls.length - 1;
    const prompt = t.h.client.firstPrompt(chatCall);
    expect(prompt).toContain('Status: scenes_review');
    expect(prompt).toContain('- s2 "Scene 2" faux 8s: ready v1');
    expect(prompt).toContain('How is it going?');
    await waitFor(async () => (await t.svc.getChat(id)).some((e) => e.kind === 'run' && e.run?.role === 'chat' && e.run.status === 'done'), 'the chat run row');
    const entries = await t.svc.getChat(id);
    expect(entries.map((e) => e.kind)).toEqual(expect.arrayContaining(['user', 'assistant', 'run']));
    const runRows = entries.filter((e) => e.kind === 'run' && e.run?.role === 'chat');
    expect(runRows).toHaveLength(1);
    expect(runRows[0]?.run?.status).toBe('done');
    expect(entries.at(-1)).toMatchObject({ kind: 'assistant', text: 'All three scenes are ready.' });
  });

  it('turns a typed edit into a queued request and starts the work', async () => {
    const t = boot();
    autoPilot(t.h.client, {
      chatReply: (_t, lastUser) =>
        lastUser.includes('Tool results above') ? [{ type: 'text', value: 'Queued it.' }] : calls(call('queue_edit', { type: 'feedback', sceneId: 's2', text: 'bigger title' })),
    });
    const id = await built(t);
    await t.svc.chatSend(id, 'Make the title of scene two bigger');
    await t.svc.whenIdle(id);
    const view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('scenes_review');
    expect(view.storyboard?.scenes[1]?.version).toBe(2);
    expect((await t.svc.getChat(id)).filter((e) => e.kind === 'assistant').at(-1)).toMatchObject({ text: 'Queued it.' });
  });

  it('shows a model error as a note and chatStop aborts a long answer', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await created(t);
    t.h.client.enqueue(fail('quota', 'Too many'));
    await t.svc.chatSend(id, 'hello');
    expect((await t.svc.getChat(id)).at(-1)).toMatchObject({ kind: 'note' });
    t.h.client.enqueue({ kind: 'hang' });
    const callsBefore = t.h.client.calls.length;
    const p = t.svc.chatSend(id, 'again');
    await waitFor(() => t.h.client.calls.length > callsBefore, 'the chat model call');
    t.svc.chatStop(id);
    await p;
    expect((await t.svc.getChat(id)).at(-1)).toMatchObject({ kind: 'note', text: 'Stopped.' });
  });
});
