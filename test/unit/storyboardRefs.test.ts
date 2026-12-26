// Reference images of the storyboard: the store and its index, the protocol, what the builder and the director receive.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { refNamesNote } from '../../src/app/director';
import { createJobService } from '../../src/app/jobService';
import { criticPickKey } from '../../src/app/sceneReview';
import { MAX_PROJECT_REFS, MAX_SCENE_REFS, parseViewMessage, ProtocolError, type FeedbackImage } from '../../src/shared/protocol';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { autoPilot, makeModel } from '../helpers/fakeModel';
import type { SendCall } from '../helpers/fakeModel';

/** A picture the store accepts: the PNG signature, then one byte that tells the pictures apart. */
const png = (n: number): FeedbackImage => ({ mime: 'image/png', base64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]).toString('base64'), name: `p${n}.png` });
const uris = { toWebviewUri: (p: string) => `w:${p}` };

const firstPrompt = (c: SendCall): string => {
  const p = c.messages[0]?.parts.find((x) => x.type === 'text');
  return p && p.type === 'text' ? p.text : '';
};
const builderCalls = (calls: SendCall[]): SendCall[] => calls.filter((c) => firstPrompt(c).startsWith('ROLE: scene-builder'));
const imagesOf = (c: SendCall): string[] => c.messages[0]!.parts.flatMap((p) => (p.type === 'image' ? [p.base64] : []));

async function built(models = [makeModel()], scenes = 3) {
  const h = makeHarness({ models });
  const svc = createJobService(h.deps, h.options);
  autoPilot(h.client);
  const id = await jobBuilding(h, fauxScenes(scenes));
  await svc.startBuilding(id);
  await svc.whenIdle(id);
  return { h, svc, id };
}
/** The scene as the view shows it once the model list has loaded in the background. */
async function sceneOf(svc: ReturnType<typeof createJobService>, id: string, sceneId: string) {
  for (let i = 0; i < 100; i++) {
    const v = await svc.getJobView(id, uris);
    if (!v.critic?.modelsLoading) return v.storyboard?.scenes.find((s) => s.id === sceneId);
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('the model list never loaded');
}

/** The activity lines of the job (one per add, remove, paste and builder input). */
async function activityText(h: ReturnType<typeof makeHarness>, id: string): Promise<string> {
  await new Promise((r) => setTimeout(r, 30));
  return JSON.stringify(await h.store.readLog(id, 'activity.jsonl'));
}

describe('references: protocol', () => {
  it('addRefs takes at most 8 pictures for the project and 6 for a scene, and removeRef a plain file name', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => png(i));
    expect(parseViewMessage({ t: 'addRefs', images: many(MAX_PROJECT_REFS) })).toMatchObject({ t: 'addRefs' });
    expect(() => parseViewMessage({ t: 'addRefs', images: many(MAX_PROJECT_REFS + 1) })).toThrow(ProtocolError);
    expect(parseViewMessage({ t: 'addRefs', sceneId: 's1', images: many(MAX_SCENE_REFS) })).toMatchObject({ sceneId: 's1' });
    expect(() => parseViewMessage({ t: 'addRefs', sceneId: 's1', images: many(MAX_SCENE_REFS + 1) })).toThrow(ProtocolError);
    expect(() => parseViewMessage({ t: 'addRefs', images: [] })).toThrow(ProtocolError);
    expect(() => parseViewMessage({ t: 'addRefs', images: [{ ...png(1), mime: 'image/gif' }] })).toThrow(/addRefs\.images\[0\]\.mime/);
    expect(() => parseViewMessage({ t: 'addRefs', images: [{ ...png(1), base64: 'not base64!' }] })).toThrow(ProtocolError);
    expect(parseViewMessage({ t: 'removeRef', name: 'ref-1.png' })).toEqual({ t: 'removeRef', name: 'ref-1.png' });
    expect(parseViewMessage({ t: 'removeRef', sceneId: 's2', name: 'ref-1.png' })).toEqual({ t: 'removeRef', sceneId: 's2', name: 'ref-1.png' });
    expect(() => parseViewMessage({ t: 'removeRef', name: '../x.png' })).toThrow(ProtocolError);
    expect(parseViewMessage({ t: 'refsFromFolder' })).toEqual({ t: 'refsFromFolder' });
  });
});

describe('references: store and index', () => {
  it('adds project and scene pictures inside the job and lists them in the view; no references, no refs.json', async () => {
    const { h, svc, id } = await built();
    const job = h.store.jobDir(id);
    expect(existsSync(path.join(job, 'refs.json'))).toBe(false);
    expect((await svc.getJobView(id, uris)).refs).toBeUndefined();
    await svc.addRefs(id, undefined, [png(1), png(2)]);
    await svc.addRefs(id, 's2', [png(3)]);
    const index = JSON.parse(readFileSync(path.join(job, 'refs.json'), 'utf8')) as { project: string[]; scenes: Record<string, string[]> };
    expect(index.project).toHaveLength(2);
    expect(index.scenes.s2).toHaveLength(1);
    expect(readdirSync(path.join(job, 'refs', 'project')).sort()).toEqual([...index.project].sort());
    expect(readdirSync(path.join(h.store.sceneRoot(id, 's2'), 'refs-storyboard'))).toEqual(index.scenes.s2);
    // Feedback screenshots keep their own folder.
    expect(existsSync(path.join(h.store.sceneRoot(id, 's2'), 'refs'))).toBe(false);
    const view = await svc.getJobView(id, uris);
    expect(view.refs?.map((r) => r.name)).toEqual(index.project);
    expect(view.refs?.[0]?.uri).toMatch(/^w:.*refs[\\/]project[\\/]/);
    expect(view.storyboard?.scenes.find((s) => s.id === 's2')?.refs?.map((r) => r.name)).toEqual(index.scenes.s2);
    expect(view.storyboard?.scenes.find((s) => s.id === 's1')?.refs).toBeUndefined();
    expect(await activityText(h, id)).toContain('Added 2 reference image(s) to the whole video');
  });

  it('keeps every picture when two are added at once', async () => {
    const { h, svc, id } = await built();
    await Promise.all([svc.addRefs(id, 's1', [png(1)]), svc.addRefs(id, 's1', [png(2)]), svc.addRefs(id, undefined, [png(3)])]);
    const index = JSON.parse(readFileSync(path.join(h.store.jobDir(id), 'refs.json'), 'utf8')) as { project: string[]; scenes: Record<string, string[]> };
    expect(index.scenes.s1).toHaveLength(2);
    expect(index.project).toHaveLength(1);
  });

  it('removes a picture from disk and index; an unknown name changes nothing', async () => {
    const { h, svc, id } = await built();
    await svc.addRefs(id, 's1', [png(1), png(2)]);
    const [first, second] = (await sceneOf(svc, id, 's1'))!.refs!.map((r) => r.name) as [string, string];
    await svc.removeRef(id, 's1', first);
    await svc.removeRef(id, 's1', 'nothing.png');
    expect(existsSync(path.join(h.store.sceneRoot(id, 's1'), 'refs-storyboard', first))).toBe(false);
    expect((await sceneOf(svc, id, 's1'))!.refs!.map((r) => r.name)).toEqual([second]);
    await svc.removeRef(id, 's1', second);
    expect((await sceneOf(svc, id, 's1'))!.refs).toBeUndefined();
    expect(JSON.parse(readFileSync(path.join(h.store.jobDir(id), 'refs.json'), 'utf8'))).toEqual({ project: [], scenes: {} });
  });

  it('stops at 6 pictures for a scene and 8 for the project, and refuses non-pictures', async () => {
    const { svc, id } = await built();
    await svc.addRefs(id, 's1', Array.from({ length: 5 }, (_, i) => png(i)));
    // One fits, the next is left out and the chat is not blocked.
    await svc.addRefs(id, 's1', [png(10), png(11)]);
    expect((await sceneOf(svc, id, 's1'))!.refs).toHaveLength(MAX_SCENE_REFS);
    await expect(svc.addRefs(id, 's1', [png(12)])).rejects.toThrow('already has 6 reference images');
    await svc.addRefs(id, undefined, Array.from({ length: MAX_PROJECT_REFS }, (_, i) => png(i)));
    await expect(svc.addRefs(id, undefined, [png(1)])).rejects.toThrow('already has 8 reference images');
    await expect(svc.addRefs(id, 's2', [{ mime: 'image/png', base64: Buffer.from('hello world').toString('base64') }])).rejects.toThrow('not a PNG or JPEG');
    await expect(svc.addRefs(id, 'nope', [png(1)])).rejects.toThrow('There is no scene nope');
  });

  it('deleting a scene from the storyboard removes its pictures and keeps the others', async () => {
    const { h, svc, id } = await built([makeModel()], 4);
    await svc.addRefs(id, 's2', [png(1)]);
    await svc.addRefs(id, 's3', [png(2)]);
    const gone = path.join(h.store.sceneRoot(id, 's2'), 'refs-storyboard');
    expect(existsSync(gone)).toBe(true);
    const scenes = (await h.store.getStoryboard(id))!.scenes.filter((s) => s.id !== 's2');
    await svc.saveStoryboard(id, scenes);
    // The pictures go first, then refs.json is written: wait for the index.
    const readIndex = () => JSON.parse(readFileSync(path.join(h.store.jobDir(id), 'refs.json'), 'utf8')) as { scenes: Record<string, string[]> };
    for (let i = 0; i < 100 && 's2' in readIndex().scenes; i++) await new Promise((r) => setTimeout(r, 20));
    expect(existsSync(gone)).toBe(false);
    const index = readIndex();
    expect(Object.keys(index.scenes)).toEqual(['s3']);
    expect((await sceneOf(svc, id, 's3'))!.refs).toHaveLength(1);
  });

  it('Use folder copies the images of .director-cut/reference, skips repeats, and leaves the folder alone', async () => {
    const { h, svc, id } = await built();
    const folder = path.join(h.workspaceRoot, '.director-cut', 'reference');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'home.png'), Buffer.from(Buffer.from(png(1).base64, 'base64')));
    writeFileSync(path.join(folder, 'cart.PNG'), Buffer.from(Buffer.from(png(2).base64, 'base64')));
    writeFileSync(path.join(folder, 'notes.txt'), 'x');
    writeFileSync(path.join(folder, 'fake.png'), 'not a picture');
    expect(await svc.refsFromFolder(id)).toBe(2);
    expect((await svc.getJobView(id, uris)).refs?.map((r) => r.name)).toEqual(['folder-cart.PNG', 'folder-home.png']);
    expect(existsSync(path.join(h.store.jobDir(id), 'refs', 'project', 'folder-home.png'))).toBe(true);
    expect(readdirSync(folder).sort()).toEqual(['cart.PNG', 'fake.png', 'home.png', 'notes.txt']);
    expect(await svc.refsFromFolder(id)).toBe(0);
    expect((await svc.getJobView(id, uris)).refs).toHaveLength(2);
    expect(await activityText(h, id)).toContain('Copied 2 reference image(s)');
  });

  it('Use folder with no folder adds nothing and creates nothing', async () => {
    const { h, svc, id } = await built();
    expect(await svc.refsFromFolder(id)).toBe(0);
    expect(existsSync(path.join(h.workspaceRoot, '.director-cut', 'reference'))).toBe(false);
    expect(existsSync(path.join(h.store.jobDir(id), 'refs.json'))).toBe(false);
  });
});

describe('references: what the builder and the director get', () => {
  it('a builder that sees gets the scene pictures first, then the project pictures, with the scene text', async () => {
    const { h, svc, id } = await built([makeModel({ imageInput: true })]);
    await svc.addRefs(id, undefined, [png(21), png(22)]);
    await svc.addRefs(id, 's2', [png(11)]);
    const before = builderCalls(h.client.calls).length;
    await svc.rebuild(id, 's2');
    await svc.whenIdle(id);
    const call = builderCalls(h.client.calls)[before]!;
    const sent = imagesOf(call).filter((b) => [11, 21, 22].some((n) => b === png(n).base64));
    expect(sent).toEqual([png(11).base64, png(21).base64, png(22).base64]);
    expect(firstPrompt(call)).toContain('Its narration:');
    expect(await activityText(h, id)).toContain('The builder gets 3 reference image(s) (1 from the scene, 2 from the project), sent as images');
  });

  it('a scene with no pictures of its own uses the project pictures; one scene does not borrow another scene\'s', async () => {
    const { h, svc, id } = await built([makeModel({ imageInput: true })]);
    await svc.addRefs(id, 's1', [png(11)]);
    await svc.addRefs(id, undefined, [png(21)]);
    const before = builderCalls(h.client.calls).length;
    await svc.rebuild(id, 's3');
    await svc.whenIdle(id);
    const sent = imagesOf(builderCalls(h.client.calls)[before]!);
    expect(sent).toContain(png(21).base64);
    expect(sent).not.toContain(png(11).base64);
  });

  it('with none set, the old search of the project still applies', async () => {
    const { h, svc, id } = await built([makeModel({ imageInput: true })]);
    const demo = path.join(h.workspaceRoot, 'docs', 'demo');
    mkdirSync(demo, { recursive: true });
    writeFileSync(path.join(demo, 'home.png'), Buffer.from(png(31).base64, 'base64'));
    const before = builderCalls(h.client.calls).length;
    await svc.rebuild(id, 's2');
    await svc.whenIdle(id);
    expect(imagesOf(builderCalls(h.client.calls)[before]!)).toContain(png(31).base64);
    // Once the user adds one, the fallback stops: only theirs go.
    await svc.addRefs(id, undefined, [png(21)]);
    const again = builderCalls(h.client.calls).length;
    await svc.rebuild(id, 's2');
    await svc.whenIdle(id);
    const sent = imagesOf(builderCalls(h.client.calls)[again]!);
    expect(sent).toContain(png(21).base64);
    expect(sent).not.toContain(png(31).base64);
  });

  it('a builder with no vision gets notes the critic writes once; the notes are refreshed when the pictures change', async () => {
    const builder = makeModel({ imageInput: false });
    const critic = makeModel({ id: 'eye-1', name: 'Eye One', imageInput: true });
    const { h, svc, id } = await built([builder, critic]);
    await h.storage.set(criticPickKey(id), { id: critic.id, vendor: critic.vendor });
    await svc.addRefs(id, undefined, [png(21)]);
    const readers = () => h.client.calls.filter((c) => firstPrompt(c).startsWith('ROLE: reference reader')).length;
    const before = builderCalls(h.client.calls).length;
    await svc.rebuild(id, 's1');
    await svc.whenIdle(id);
    await svc.rebuild(id, 's2');
    await svc.whenIdle(id);
    expect(readers()).toBe(1);
    const call = builderCalls(h.client.calls)[before]!;
    expect(imagesOf(call)).toEqual([]);
    expect(firstPrompt(call)).toContain('Eye One');
    expect(existsSync(path.join(h.store.jobDir(id), 'reference-notes.json'))).toBe(true);
    // A new picture changes the key, so the critic reads them again.
    await svc.addRefs(id, undefined, [png(22)]);
    await svc.rebuild(id, 's1');
    await svc.whenIdle(id);
    expect(readers()).toBe(2);
    const view = await sceneOf(svc, id, 's1');
    expect(view?.refsUsed).toEqual({ scene: 0, project: 2, how: 'notes', by: 'Eye One' });
  });

  it('the scene view says how the references are used', async () => {
    const { svc, id } = await built([makeModel({ imageInput: true })]);
    expect((await sceneOf(svc, id, 's1'))?.refsUsed).toBeUndefined();
    await svc.addRefs(id, undefined, [png(21)]);
    await svc.addRefs(id, 's1', [png(11), png(12)]);
    expect((await sceneOf(svc, id, 's1'))?.refsUsed).toEqual({ scene: 2, project: 1, how: 'images' });
    expect((await sceneOf(svc, id, 's2'))?.refsUsed).toEqual({ scene: 0, project: 1, how: 'images' });
  });

  it('the director is told the names of the project pictures, never the pictures', async () => {
    const { h, svc, id } = await built();
    expect(await refNamesNote({ store: h.store } as never, id)).toBe('');
    await svc.addRefs(id, undefined, [png(21), png(22)]);
    const names = (await svc.getJobView(id, uris)).refs!.map((r) => r.name);
    const note = await refNamesNote({ store: h.store } as never, id);
    for (const n of names) expect(note).toContain(n);
    expect(note).toContain('You cannot see them');
    // A scene's own pictures are not listed.
    await svc.addRefs(id, 's1', [png(30)]);
    expect(await refNamesNote({ store: h.store } as never, id)).toBe(note);
  });
});
