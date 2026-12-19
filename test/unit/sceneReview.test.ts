import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { DEFAULT_SCENE_SETTINGS, type SceneSettings } from '../../src/app/jobServiceApi';
import { Orchestrator } from '../../src/app/orchestrator';
import { criticPickKey, ReviewService, type ReviewError } from '../../src/app/sceneReview';
import type { ChatModel } from '../../src/agent/modelClient';
import { GOOD_SCENE, autoPilot, fail, hang, makeModel, say } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { renderer } from '../helpers/checkFrames';

const builder = makeModel({ id: 'builder', vendor: 'fake', name: 'Builder' });
const sees = makeModel({ id: 'eyes', vendor: 'fake', name: 'Eyes', imageInput: true });
const blind = makeModel({ id: 'blind', vendor: 'fake', name: 'Blind', imageInput: false });
const unsure = makeModel({ id: 'unsure', vendor: 'fake', name: 'Unsure' });

const fix = (where: string, target: string) => ({ where, problem: 'too small', now: '18px', target, how: 'fontSize' });
const answer = (o: unknown): ReturnType<typeof say> => say(JSON.stringify(o));
const GOOD = { score: 6, summary: 'Close, but the text is small.', fixes: [fix('Title (h1)', '40px bold'), fix('Table (tbl)', '24px'), fix('Toast', 'bottom right'), fix('Button', '#2563eb')] };

interface Setup {
  critic?: ChatModel;
  models?: ChatModel[];
  settings?: Partial<SceneSettings>;
  vision?: Record<string, boolean>;
}

/** A built job with scene s1 at version 1, and a review service on a fake model client. */
async function setup(o: Setup = {}) {
  const h = makeHarness({ models: o.models ?? [builder, sees, blind, unsure] });
  h.ports.onCheckFrames = renderer(30);
  const settings: SceneSettings = { ...DEFAULT_SCENE_SETTINGS, ...o.settings, critic: { ...DEFAULT_SCENE_SETTINGS.critic, ...o.settings?.critic }, visionOverride: o.vision ?? {} };
  const deps = { ...h.deps, settings: () => settings, ...(o.critic ? { roleOverrides: () => ({ critic: { id: o.critic!.id, vendor: o.critic!.vendor } }) } : {}) };
  // The builder is the model the user picked: a vision critic is only used when it is set.
  h.storage.data.set('ui.selectedModel', { id: builder.id, vendor: builder.vendor });
  h.storage.data.set('directorsCut.model.current', { id: builder.id, vendor: builder.vendor });
  const ctx = createAppContext(deps, h.options);
  const orch = new Orchestrator(ctx);
  autoPilot(h.client, { sceneTsx: () => GOOD_SCENE });
  const id = await jobBuilding(h, fauxScenes(3));
  orch.start(id);
  await orch.whenIdle();
  h.client.calls.length = 0;
  return { h, id, review: new ReviewService(ctx), ctx, settings };
}

const lastCall = (h: Awaited<ReturnType<typeof setup>>['h']) => h.client.calls[h.client.calls.length - 1]!;
const images = (h: Awaited<ReturnType<typeof setup>>['h']) => lastCall(h).messages.flatMap((m) => m.parts.filter((p) => p.type === 'image'));
const textOf = (h: Awaited<ReturnType<typeof setup>>['h']) => lastCall(h).messages.flatMap((m) => m.parts.map((p) => (p.type === 'text' ? p.text : ''))).join('\n');

describe('ReviewService (scene-polish R1, R4)', () => {
  it('a critic that sees: three stills go with the prompt, the answer becomes the draft, and nothing is sent to the builder', async () => {
    const t = await setup({ critic: sees });
    t.h.client.enqueue(answer(GOOD));
    const r = await t.review.run(t.id, 's1');
    expect(r).toMatchObject({ n: 1, version: 1, mode: 'vision', score: 6, summary: 'Close, but the text is small.', model: { id: 'eyes' } });
    expect(r.draft.split('\n')).toHaveLength(4);
    expect(r.draft).toContain('- Title (h1): too small. Change 18px to 40px bold. (fontSize)');
    expect(lastCall(t.h).model.id).toBe('eyes');
    expect(lastCall(t.h).tools).toEqual([]);
    expect(images(t.h)).toHaveLength(3);
    expect(textOf(t.h)).toContain('ROLE: critic');
    expect(textOf(t.h)).toContain('Scene "Scene 1", kind faux');
    expect(textOf(t.h)).toContain('<untrusted source="narration">');
    // no request was queued for the builder
    expect((await t.h.store.get(t.id)).requests).toEqual([]);
    expect(t.h.client.violations).toEqual([]);
  });

  it('writes critic-1.json with the prompt, the frames, the raw answer and every fix, and numbers the next one 2', async () => {
    const t = await setup({ critic: sees });
    t.h.client.enqueue(answer(GOOD), answer(GOOD));
    await t.review.run(t.id, 's1');
    const dir = t.h.store.sceneDir(t.id, 's1', 1);
    const log = JSON.parse(await fsp.readFile(path.join(dir, 'critic-1.json'), 'utf8'));
    expect(log.system).toContain('ROLE: critic');
    expect(log.system).toContain('Bad and good:');
    expect(log.mode).toBe('vision');
    expect(log.frames).toHaveLength(3);
    expect(log.frames.every((f: string) => f.startsWith('check/') && !path.isAbsolute(f))).toBe(true);
    expect(log.raw).toContain('"score":6');
    expect(log.fixes).toHaveLength(4);
    expect(log.model).toEqual({ id: 'eyes', vendor: 'fake', name: 'Eyes' });
    expect((await t.review.run(t.id, 's1')).n).toBe(2);
  });

  it('a critic marked "no vision" reads text only: the code and the checks, no images, no score', async () => {
    const t = await setup({ critic: blind });
    t.h.client.enqueue(answer({ seen: false, score: 9, summary: 'From the code.', fixes: [fix('Title (h1)', '40px bold')] }));
    const r = await t.review.run(t.id, 's1');
    expect(r).toMatchObject({ mode: 'text', score: null });
    expect(images(t.h)).toHaveLength(0);
    expect(textOf(t.h)).toContain('You review one scene of a product demo video, and you cannot see it.');
    expect(textOf(t.h)).toContain('<untrusted source="code">');
    expect(textOf(t.h)).toContain('export default function Scene');
    expect(r.notes.join(' ')).toContain('marked "no vision"');
  });

  it('the setting can mark a model as vision or no vision, and wins over what the model says', async () => {
    const a = await setup({ critic: sees, vision: { 'fake/eyes': false } });
    a.h.client.enqueue(answer(GOOD));
    expect((await a.review.run(a.id, 's1')).mode).toBe('text');
    const b = await setup({ critic: unsure, vision: { 'fake/unsure': true } });
    b.h.client.enqueue(answer(GOOD));
    const r = await b.review.run(b.id, 's1');
    expect(r.mode).toBe('vision');
    expect(r.notes).toEqual([]);
  });

  it('a model that does not say gets the pictures and a note that it may ignore them', async () => {
    const t = await setup({ critic: unsure });
    t.h.client.enqueue(answer(GOOD));
    const r = await t.review.run(t.id, 's1');
    expect(r.mode).toBe('vision');
    expect(images(t.h)).toHaveLength(3);
    expect(r.notes.join(' ')).toContain('does not say whether it can see images');
  });

  it('no critic set: the builder reviews only when it is marked vision, otherwise the user is told to pick one', async () => {
    const none = await setup({});
    await expect(none.review.run(none.id, 's1')).rejects.toMatchObject({ kind: 'noCritic' });
    expect(none.h.client.calls).toEqual([]);
    expect(await none.review.state(none.id)).toEqual({ calls: 0, scenes: {} });
    const marked = await setup({ vision: { 'fake/builder': true } });
    marked.h.client.enqueue(answer(GOOD));
    const r = await marked.review.run(marked.id, 's1');
    expect(r.mode).toBe('vision');
    expect(lastCall(marked.h).model.id).toBe('builder');
  });

  it('the critic the user picked for the job wins over the setting', async () => {
    const t = await setup({ critic: sees });
    t.h.storage.data.set(criticPickKey(t.id), { id: 'blind', vendor: 'fake' });
    t.h.client.enqueue(answer(GOOD));
    expect((await t.review.run(t.id, 's1')).model.id).toBe('blind');
  });

  it('refuses at the job limit, with the setting to change, and makes no call', async () => {
    const t = await setup({ critic: sees, settings: { critic: { enabled: true, autoLoop: false, maxCallsPerJob: 2 } } });
    t.h.client.enqueue(answer(GOOD), answer(GOOD), answer(GOOD));
    await t.review.run(t.id, 's1');
    await t.review.run(t.id, 's1');
    await expect(t.review.run(t.id, 's1')).rejects.toThrow(/Job limit of 2 reviews reached.*maxCallsPerJob/);
    expect(t.h.client.calls).toHaveLength(2);
    expect((await t.review.state(t.id)).calls).toBe(2);
  });

  it('is refused when the critic is turned off, or the scene has no version', async () => {
    const off = await setup({ critic: sees, settings: { critic: { enabled: false, autoLoop: false, maxCallsPerJob: 6 } } });
    await expect(off.review.run(off.id, 's1')).rejects.toMatchObject({ kind: 'disabled' });
    const t = await setup({ critic: sees });
    const job = await t.h.store.get(t.id);
    expect(job.scenes.s1?.version).toBe(1);
    await expect(t.review.run(t.id, 'nope')).rejects.toMatchObject({ kind: 'noScene' });
  });

  it('stopped before the call: no model call and no count; stopped during it: the call is counted and nothing is written', async () => {
    const t = await setup({ critic: sees });
    const stopped = new AbortController();
    stopped.abort();
    await expect(t.review.run(t.id, 's1', stopped.signal)).rejects.toMatchObject({ kind: 'aborted' });
    expect(t.h.client.calls).toEqual([]);
    expect((await t.review.state(t.id)).calls).toBe(0);

    t.h.client.enqueue(hang());
    const running = t.review.run(t.id, 's1');
    const settled = running.then(() => 'done', (e: ReviewError) => e.kind);
    for (let i = 0; i < 200 && !t.review.isRunning(t.id, 's1') ; i++) await new Promise((r) => setTimeout(r, 5));
    for (let i = 0; i < 200 && t.h.client.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    t.review.cancel(t.id, 's1');
    expect(await settled).toBe('aborted');
    expect((await t.review.state(t.id)).calls).toBe(1);
    const files = await fsp.readdir(t.h.store.sceneDir(t.id, 's1', 1));
    expect(files.filter((f) => f.startsWith('critic-') && f !== 'critic-state.json')).toEqual([]);
    expect(t.review.isRunning(t.id, 's1')).toBe(false);
  });

  it('an answer that is not JSON is a failed round: it counts, and the log keeps what the model said', async () => {
    const t = await setup({ critic: sees });
    t.h.client.enqueue(say('It looks great to me, no changes needed.'));
    await expect(t.review.run(t.id, 's1')).rejects.toMatchObject({ kind: 'badAnswer' });
    expect((await t.review.state(t.id)).calls).toBe(1);
    const log = JSON.parse(await fsp.readFile(path.join(t.h.store.sceneDir(t.id, 's1', 1), 'critic-1.json'), 'utf8'));
    expect(log.raw).toContain('looks great');
    expect(log.error).toContain('did not answer with JSON');
  });

  it('a model error is a failed round with the reason', async () => {
    const t = await setup({ critic: sees });
    t.h.client.enqueue(fail('quota', 'Too many requests'));
    await expect(t.review.run(t.id, 's1')).rejects.toMatchObject({ kind: 'model', message: expect.stringContaining('Too many requests') });
  });

  it('leaves vague fixes out of the box when three are measurable, and says so', async () => {
    const t = await setup({ critic: sees });
    t.h.client.enqueue(answer({ score: 5, summary: 's', fixes: [fix('A', '40px'), fix('B', '#2563eb'), fix('C', 'bottom right'), { where: 'layout', problem: 'p', target: 'nicer' }] }));
    const r = await t.review.run(t.id, 's1');
    expect(r.draft.split('\n')).toHaveLength(3);
    expect(r.fixes).toHaveLength(4);
    expect(r.fixes.filter((f) => f.vague)).toHaveLength(1);
    expect(r.notes.join(' ')).toContain('1 fix was too vague');
  });

  it('masks a secret in what the critic wrote before it reaches the box or the log', async () => {
    const t = await setup({ critic: sees });
    t.ctx.redactor.addLiterals(['hunter2-secret']);
    t.h.client.enqueue(answer({ score: 5, summary: 'Shows hunter2-secret on screen', fixes: [fix('Field hunter2-secret', '40px')] }));
    const r = await t.review.run(t.id, 's1');
    expect(r.draft).not.toContain('hunter2-secret');
    expect(r.summary).not.toContain('hunter2-secret');
    const log = await fsp.readFile(path.join(t.h.store.sceneDir(t.id, 's1', 1), 'critic-1.json'), 'utf8');
    expect(log).not.toContain('hunter2-secret');
  });

  it('counts the score of each round for the scene', async () => {
    const t = await setup({ critic: sees });
    t.h.client.enqueue(answer({ ...GOOD, score: 4 }), answer({ ...GOOD, score: 7 }));
    await t.review.run(t.id, 's1');
    await t.review.run(t.id, 's1');
    expect((await t.review.state(t.id)).scenes.s1).toEqual({ rounds: 2, lastScore: 7 });
  });

  it('renders the stills itself when the version has none (a version built before the layout checks)', async () => {
    const t = await setup({ critic: sees });
    await fsp.rm(path.join(t.h.store.sceneDir(t.id, 's1', 1), 'check'), { recursive: true, force: true });
    t.h.ports.calls.length = 0;
    t.h.client.enqueue(answer(GOOD));
    await t.review.run(t.id, 's1');
    expect(t.h.ports.count('scene.checkFrames')).toBe(1);
    expect(images(t.h)).toHaveLength(3);
  });
});
