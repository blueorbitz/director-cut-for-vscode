// Seams between the app layer and the UI found during integration: each block is one fix.
import { waitFor } from '../helpers/waitFor';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import type { JobService } from '../../src/app/jobService';
import type { JobEvent } from '../../src/app/jobServiceApi';
import { PortError } from '../../src/core/ports';
import { autoPilot, fail, makeModel } from '../helpers/fakeModel';

async function waitUntil(fn: () => Promise<boolean>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}
import { makeBrief } from '../helpers/fixtures';
import { fauxScenes, jobBuilding, jobInReview, makeHarness } from '../helpers/appHarness';
import type { Scene } from '../../src/core/schemas';
import { mergeFormScenes } from '../../src/core/storyboardOps';
import type { Harness } from '../helpers/appHarness';

function boot(h: Harness = makeHarness()): { h: Harness; svc: JobService; events: JobEvent[] } {
  const svc = createJobService(h.deps, h.options);
  const events: JobEvent[] = [];
  svc.onDidChange((e) => events.push(e));
  return { h, svc, events };
}

async function readJson(p: string): Promise<unknown> {
  return JSON.parse(await fsp.readFile(p, 'utf8'));
}

describe('per-role model overrides through the service (R16.6)', () => {
  const base = makeModel({ id: 'base', vendor: 'v1', name: 'Base' });
  const other = makeModel({ id: 'strong', vendor: 'v2', name: 'Strong' });

  it('runs the director on the override and the voiceover on the picked model', async () => {
    const h = makeHarness({ models: [base, other] });
    h.deps.roleOverrides = () => ({ director: { vendor: 'v2', id: 'strong' } });
    const t = boot(h);
    autoPilot(t.h.client);
    const id = await t.svc.createJob({ title: 'Demo', brief: makeBrief({ source: { type: 'none', value: '' } }) });
    await t.svc.whenIdle(id);
    const directorCalls = t.h.client.calls.filter((_, i) => t.h.client.firstPrompt(i).startsWith('ROLE: director\n'));
    expect(directorCalls.length).toBeGreaterThan(0);
    expect(new Set(directorCalls.map((c) => c.model.id))).toEqual(new Set(['strong']));
    await t.svc.confirmStoryboard(id);
    await t.svc.whenIdle(id);
    const voice = t.h.client.calls.filter((_, i) => t.h.client.firstPrompt(i).startsWith('ROLE: voiceover\n'));
    expect(voice.length).toBeGreaterThan(0);
    for (const c of voice) expect(c.model.id).toBe('base');
  });

  it('falls back to the picked model with ONE warning when the override is missing', async () => {
    const h = makeHarness({ models: [base] });
    h.deps.roleOverrides = () => ({ director: { vendor: 'gone', id: 'nope' } });
    const t = boot(h);
    autoPilot(t.h.client);
    for (const title of ['One', 'Two']) {
      const id = await t.svc.createJob({ title, brief: makeBrief({ source: { type: 'none', value: '' } }) });
      await t.svc.whenIdle(id);
      expect((await t.h.store.get(id)).status).toBe('storyboard_review');
    }
    expect(t.h.client.calls.every((c) => c.model.id === 'base')).toBe(true);
    expect(t.h.logs.warn.filter((w) => w.includes('gone/nope'))).toHaveLength(1);
  });
});

describe('saveStoryboard keeps the fields the form does not post', () => {
  const rec: Scene = {
    id: 's1',
    title: 'Record',
    kind: 'record',
    seconds: 8,
    narration: 'Show it.',
    url: 'http://localhost:3000/',
    steps: [{ action: 'goto', url: 'http://localhost:3000/' }, { action: 'click', selector: '#go' }],
    notes: 'Use the demo account.',
    roadmap: true
  };
  const form = (s: Scene): Scene => {
    const f: Scene = { id: s.id, title: s.title, kind: s.kind, seconds: s.seconds, narration: s.narration };
    if (s.roadmap) f.roadmap = true;
    return f;
  };

  it('mergeFormScenes: form fields win, url/steps/notes survive, roadmap follows the form, new ids pass', () => {
    const renamed: Scene = { id: 's1', title: 'Renamed', kind: 'record', seconds: 8, narration: 'Show it.' };
    const added: Scene = { id: 's9', title: 'New', kind: 'card', seconds: 5, narration: '' };
    const out = mergeFormScenes([renamed, added], [rec]);
    expect(out[0]).toEqual({ id: 's1', title: 'Renamed', kind: 'record', seconds: 8, narration: 'Show it.', url: rec.url, steps: rec.steps, notes: rec.notes });
    expect(out[1]).toEqual(added);
    expect(mergeFormScenes([form(rec)], [rec])).toEqual([rec]);
  });

  it('JobService.saveStoryboard merges with the stored scenes of the same id', async () => {
    const t = boot();
    const scenes = [rec, ...fauxScenes(3).slice(1)];
    const id = await jobInReview(t.h, scenes);
    const posted = scenes.map(form).map((s) => (s.id === 's1' ? { ...s, title: 'Record, shorter', seconds: 6 } : s));
    posted.push({ id: 's4', title: 'Outro', kind: 'card', seconds: 4, narration: 'Bye.' });
    await t.svc.saveStoryboard(id, posted);
    const sb = await t.h.store.getStoryboard(id);
    expect(sb?.by).toBe('user');
    expect(sb?.scenes[0]).toEqual({ ...rec, title: 'Record, shorter', seconds: 6 });
    expect(sb?.scenes[3]).toEqual({ id: 's4', title: 'Outro', kind: 'card', seconds: 4, narration: 'Bye.' });
    expect(sb?.scenes.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4']);
  });
});

describe('scene version selection (selectSceneVersion)', () => {
  const uris = { toWebviewUri: (p: string) => `webview:${p.replace(/\\/g, '/')}` };

  it('points the view at the chosen version, clears on latest or a rebuild, refuses unknown versions', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    await t.svc.startBuilding(id);
    await t.svc.whenIdle(id);
    await t.svc.rebuild(id, 's1');
    await t.svc.whenIdle(id);
    let s1 = (await t.svc.getJobView(id, uris)).storyboard?.scenes[0];
    expect(s1).toMatchObject({ version: 2, versions: [1, 2] });
    expect(s1?.selectedVersion).toBeUndefined();
    expect(s1?.previewUri).toMatch(/\/v2\/preview\.mp4$/);

    t.events.length = 0;
    await t.svc.selectSceneVersion(id, 's1', 1);
    expect(t.events.some((e) => e.kind === 'scene')).toBe(true);
    s1 = (await t.svc.getJobView(id, uris)).storyboard?.scenes[0];
    expect(s1?.selectedVersion).toBe(1);
    for (const k of ['previewUri', 'stillUri', 'captionsUri', 'audioUri'] as const) expect(s1?.[k], k).toMatch(/\/s1\/v1\//);
    expect((await t.svc.getJobView(id, uris)).storyboard?.scenes[1]?.selectedVersion).toBeUndefined();

    await t.svc.selectSceneVersion(id, 's1', 2);
    expect((await t.svc.getJobView(id, uris)).storyboard?.scenes[0]?.selectedVersion).toBeUndefined();
    await expect(t.svc.selectSceneVersion(id, 's1', 7)).rejects.toThrow('no version 7');
    await expect(t.svc.selectSceneVersion(id, 'nope', 1)).rejects.toThrow('no scene');

    await t.svc.selectSceneVersion(id, 's1', 1);
    await t.svc.rebuild(id, 's1');
    await t.svc.whenIdle(id);
    s1 = (await t.svc.getJobView(id, uris)).storyboard?.scenes[0];
    expect(s1?.version).toBe(3);
    expect(s1?.selectedVersion).toBeUndefined();
    expect(t.svc.sceneFile(id, 's1', 1)).toMatch(/[\\/]s1[\\/]v1[\\/]scene\.html$/);
  });
});

describe('full New Video form: draft, save brief, Start', () => {
  it('a draft waits; Start with a saved valid brief writes the storyboard', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await t.svc.createDraft({ title: 'Full form', brief: makeBrief({ text: '', source: { type: 'none', value: '' } }) });
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).status).toBe('draft');
    expect(t.h.client.calls).toHaveLength(0);
    await expect(t.svc.startUnderstanding(id)).rejects.toThrow('Describe what the video should show');
    expect((await t.h.store.get(id)).status).toBe('draft');

    await t.svc.saveBrief(id, makeBrief({ text: 'Show the checkout', source: { type: 'none', value: '' } }));
    expect((await t.h.store.get(id)).status).toBe('draft');
    await t.svc.startUnderstanding(id);
    await t.svc.whenIdle(id);
    const s = await t.h.store.get(id);
    expect(s.status).toBe('storyboard_review');
    expect(s.brief.text).toBe('Show the checkout');
    await expect(t.svc.startUnderstanding(id)).rejects.toThrow('already started');
  });

  it('Start on a third-party URL source waits for the user to allow it', async () => {
    const t = boot();
    const id = await t.svc.createDraft({ title: 'URL', brief: makeBrief({ text: 'Show the site', source: { type: 'url', value: 'https://example.com/' } }) });
    await t.svc.startUnderstanding(id);
    expect((await t.h.store.get(id)).status).toBe('awaiting_confirmation');
    expect(t.events.some((e) => e.kind === 'needUrlConfirm')).toBe(true);
  });
});

describe("a held run stays 'building' and tells the view why (RunView.holdReason)", () => {
  const uris = { toWebviewUri: (p: string) => p };

  it('a model error: paused with the reason, no sign-in or URL flag; resume clears it', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    t.h.client.enqueue(fail('quota', 'Too many requests.'));
    await t.svc.startBuilding(id);
    await waitUntil(async () => (await t.svc.getJobView(id, uris)).run.holdReason !== undefined);
    const view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('building');
    expect(view.run).toMatchObject({ live: true, paused: true });
    expect(view.run.holdReason).toContain('quota or rate limit');
    expect(view.run.needsSignIn).toBeUndefined();
    expect(view.run.needsUrlConfirm).toBeUndefined();
    await t.svc.resume(id);
    await t.svc.whenIdle(id);
    const after = await t.svc.getJobView(id, uris);
    expect(after.status).toBe('scenes_review');
    expect(after.run.holdReason).toBeUndefined();
  });

  it('a login: needsSignIn with the reason', async () => {
    const t = boot();
    autoPilot(t.h.client);
    const rec: Scene = { id: 'r1', title: 'Rec', kind: 'record', seconds: 8, narration: 'x', url: 'http://localhost:3000/' };
    const id = await jobBuilding(t.h, [rec, ...fauxScenes(2).map((s, i) => ({ ...s, id: `f${i}` }))], makeBrief({ source: { type: 'none', value: '' }, run: { mode: 'url', url: 'http://localhost:3000/' } }));
    t.h.ports.failNext('capture.capture', new PortError('LOGIN_REQUIRED', 'login page'));
    await t.svc.startBuilding(id);
    await waitUntil(async () => (await t.svc.getJobView(id, uris)).run.needsSignIn === true);
    const view = await t.svc.getJobView(id, uris);
    expect(view.status).toBe('building');
    expect(view.run.holdReason).toContain('Sign in');
    await t.svc.cancel(id);
    await t.svc.whenIdle(id);
  });
});

describe('voice fallback is shown to the user (R17.4)', () => {
  it('a failed voice adds a chat note and a warning event; the scene is captions only', async () => {
    const t = boot();
    autoPilot(t.h.client);
    t.h.ports.failNext('voice.synthesize', new PortError('NO_PIPER', 'piper is not installed'));
    const id = await jobBuilding(t.h, fauxScenes(3));
    await t.svc.startBuilding(id);
    await t.svc.whenIdle(id);
    const warnings = t.events.filter((e) => e.kind === 'warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toMatch(/^Scene 1: The piper voice failed \(.*piper is not installed.*\)\. This scene has captions only\.$/);
    const notes = (await t.svc.getChat(id)).filter((c) => c.kind === 'note');
    expect(notes.some((n) => /Scene 1: .*captions only.*rebuild the scene/.test(n.text ?? ''))).toBe(true);
    const props = JSON.parse(await fsp.readFile(path.join(t.h.store.sceneDir(id, 's1', 1), 'props.json'), 'utf8')) as { audio: string };
    expect(props.audio).toBe('');
  });
});

describe('events the UI waits for', () => {
  async function accepted(t: ReturnType<typeof boot>): Promise<string> {
    autoPilot(t.h.client);
    const id = await jobBuilding(t.h, fauxScenes(3));
    await t.svc.startBuilding(id);
    await t.svc.whenIdle(id);
    for (const s of ['s1', 's2', 's3']) await t.svc.acceptScene(id, s);
    return id;
  }
  const ends = (events: JobEvent[]) => events.filter((e) => e.kind === 'finished' || e.kind === 'error').map((e) => `${e.kind}:${e.message ?? ''}`);

  it("emits 'finished' when the final cut is done", async () => {
    const t = boot();
    const id = await accepted(t);
    t.events.length = 0;
    await t.svc.makeFinalCut(id);
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).status).toBe('done');
    expect(ends(t.events)).toEqual(['finished:The final cut is ready.']);
  });

  it("emits 'error' when the final cut fails", async () => {
    const t = boot();
    const id = await accepted(t);
    t.h.ports.failNext('render.finalCut', new PortError('RENDER_FAILED', 'ffmpeg exploded'));
    t.events.length = 0;
    await t.svc.makeFinalCut(id);
    await t.svc.whenIdle(id);
    expect(ends(t.events)).toHaveLength(1);
    expect(ends(t.events)[0]).toMatch(/^error:The final cut failed.*ffmpeg exploded/);
  });

  it("emits 'finished' (not nothing) when the final cut is cancelled, so the progress closes", async () => {
    const t = boot();
    const id = await accepted(t);
    t.h.ports.hold('render.finalCut');
    t.events.length = 0;
    await t.svc.makeFinalCut(id);
    await t.h.ports.waitForCalls('render.finalCut', 1);
    await t.svc.cancel(id);
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).status).toBe('scenes_review');
    expect(ends(t.events)).toEqual(['finished:The final cut was cancelled.']);
  });

  it("emits 'removed' when a job is deleted, with or without a trash, and refuses while it runs", async () => {
    const t = boot();
    const a = await jobBuilding(t.h, fauxScenes(3));
    await t.svc.deleteJob(a);
    expect(t.events.filter((e) => e.kind === 'removed').map((e) => e.jobId)).toEqual([a]);
    await expect(fsp.stat(t.h.store.jobDir(a))).rejects.toThrow();

    const b = await jobBuilding(t.h, fauxScenes(3));
    const trashed: string[] = [];
    await t.svc.deleteJob(b, {
      trash: async (dir) => {
        trashed.push(dir);
        await fsp.rm(dir, { recursive: true, force: true });
      }
    });
    expect(trashed).toEqual([t.h.store.jobDir(b)]);
    expect(t.events.filter((e) => e.kind === 'removed').map((e) => e.jobId)).toEqual([a, b]);

    const c = await jobBuilding(t.h, fauxScenes(3));
    t.h.ports.hold('voice.synthesize');
    await t.svc.startBuilding(c);
    await t.h.ports.waitForCalls('voice.synthesize', 1);
    await expect(t.svc.deleteJob(c)).rejects.toThrow('Pause or cancel');
    t.h.ports.release('voice.synthesize');
    await t.svc.cancel(c);
    await t.svc.whenIdle(c);
  });
});

describe('scene type diagnostics (R11.5)', () => {
  it('reports the issues of each check, writes typecheck.json into the version and clears after the fix', async () => {
    const t = boot();
    autoPilot(t.h.client);
    t.h.ports.typecheckResults = [[{ file: 'scene.html', line: 3, column: 5, message: 'Type error one' }], []];
    const id = await jobBuilding(t.h, fauxScenes(3));
    const seen: string[][] = [];
    t.svc.onDidChange((e) => {
      if (e.kind === 'typeIssues' && e.sceneId === 's1') void t.svc.getTypeIssues(id, 's1').then((x) => seen.push(x.map((i) => `${path.basename(path.dirname(i.file))}/${path.basename(i.file)}:${i.line}:${i.column} ${i.message}`)));
    });
    await t.svc.startBuilding(id);
    await t.svc.whenIdle(id);
    const typeEvents = () => t.events.filter((e) => e.kind === 'typeIssues' && e.sceneId === 's1').length;
    await waitFor(() => typeEvents() >= 3 && seen.length >= typeEvents(), 'the type issue events and their reads');
    expect(typeEvents()).toBeGreaterThanOrEqual(3);
    expect(seen[0]).toEqual(['.building/scene.html:3:5 Type error one']);
    expect(seen.at(-1)).toEqual([]);
    const rec = (await readJson(path.join(t.h.store.sceneDir(id, 's1', 1), 'typecheck.json'))) as { checks: number; issues: unknown[] };
    expect(rec).toEqual({ checks: 2, issues: [] });
    expect(await t.svc.getTypeIssues(id, 's1')).toEqual([]);
  });

  it('keeps a failed build scene.html with its issues, also across a restart, and clears it when a rebuild passes', async () => {
    const h = makeHarness();
    const t = boot(h);
    autoPilot(t.h.client);
    const bad = { file: 'scene.html', line: 2, column: 7, message: "Cannot find name 'x'." };
    t.h.ports.typecheckResults = [[bad], [bad], [bad], [bad]];
    const id = await jobBuilding(t.h, fauxScenes(3));
    await t.svc.startBuilding(id);
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('failed');
    const failedDir = path.join(t.h.store.sceneRoot(id, 's1'), 'failed');
    const issues = await t.svc.getTypeIssues(id, 's1');
    expect(issues).toEqual([{ file: path.join(failedDir, 'scene.html'), line: 2, column: 7, message: "Cannot find name 'x'." }]);
    expect(await fsp.readFile(path.join(failedDir, 'scene.html'), 'utf8')).toContain('<dc-scene-frame>');

    // A new service (VS Code restarted) reads the record from disk.
    const again = createJobService(h.deps, h.options);
    expect(await again.getTypeIssues(id, 's1')).toEqual(issues);
    again.dispose();

    await t.svc.rebuild(id, 's1');
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('ready');
    expect(await t.svc.getTypeIssues(id, 's1')).toEqual([]);
    await expect(fsp.stat(failedDir)).rejects.toThrow();
  });

  it('returns no issues for a scene that never ran a check', async () => {
    const t = boot();
    const id = await jobBuilding(t.h, fauxScenes(3));
    expect(await t.svc.getTypeIssues(id, 's2')).toEqual([]);
  });
});
