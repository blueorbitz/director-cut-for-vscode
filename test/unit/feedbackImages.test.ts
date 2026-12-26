// Screenshots attached to scene feedback: saved in refs/, sent to a builder that sees, described for one that does not.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { criticPickKey } from '../../src/app/sceneReview';
import { parseViewMessage, ProtocolError } from '../../src/shared/protocol';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { autoPilot, call, GOOD_SCENE, makeModel } from '../helpers/fakeModel';
import type { SendCall } from '../helpers/fakeModel';

// A 1x1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const img = { mime: 'image/png' as const, base64: PNG, name: 'home.png' };

const firstPrompt = (c: SendCall): string => {
  const p = c.messages[0]?.parts.find((x) => x.type === 'text');
  return p && p.type === 'text' ? p.text : '';
};
const builderCalls = (calls: SendCall[]): SendCall[] => calls.filter((c) => firstPrompt(c).startsWith('ROLE: scene-builder'));

async function built(models = [makeModel()]) {
  const h = makeHarness({ models });
  const svc = createJobService(h.deps, h.options);
  autoPilot(h.client);
  const id = await jobBuilding(h, fauxScenes(3));
  await svc.startBuilding(id);
  await svc.whenIdle(id);
  return { h, svc, id };
}

describe('feedback images: protocol', () => {
  it('takes up to 3 PNG or JPEG pictures and refuses anything else', () => {
    expect(parseViewMessage({ t: 'feedback', sceneId: 's1', text: 'x', images: [img] })).toEqual({ t: 'feedback', sceneId: 's1', text: 'x', images: [img] });
    expect(parseViewMessage({ t: 'feedback', sceneId: 's1', text: 'x' })).toEqual({ t: 'feedback', sceneId: 's1', text: 'x' });
    expect(() => parseViewMessage({ t: 'feedback', sceneId: 's1', text: 'x', images: [img, img, img, img] })).toThrow(ProtocolError);
    expect(() => parseViewMessage({ t: 'feedback', sceneId: 's1', text: 'x', images: [{ ...img, mime: 'image/gif' }] })).toThrow(ProtocolError);
    expect(() => parseViewMessage({ t: 'feedback', sceneId: 's1', text: 'x', images: [{ ...img, base64: 'not base64!' }] })).toThrow(ProtocolError);
  });
});

describe('feedback history in the scene view', () => {
  const uris = { toWebviewUri: (p: string) => `w:${p}` };

  it('shows queued feedback with its screenshot, then the feedback and the changes behind the new version', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client, {
      override: (role, text, c) =>
        role === 'scene-builder' && c.messages.length === 1 && text.includes('make it warmer')
          ? [call('write_scene', { sceneHtml: GOOD_SCENE, changes: ['Background is now #f59e0b', 'Kept the layout'] })]
          : undefined
    });
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.startBuilding(id);
    await svc.whenIdle(id);
    await h.store.transition(id, 'building', 'ui');
    await svc.pause(id);
    await svc.feedback(id, 's2', 'make it warmer', [img]);
    const queued = (await svc.getJobView(id, uris)).storyboard?.scenes.find((s) => s.id === 's2');
    expect(queued?.queuedFeedback).toEqual([{ text: 'make it warmer', imageUris: [expect.stringMatching(/^w:.*refs[\\/]ref-.*\.png$/)] }]);
    await svc.resume(id);
    await svc.whenIdle(id);
    const after = (await svc.getJobView(id, uris)).storyboard?.scenes.find((s) => s.id === 's2');
    expect(after?.queuedFeedback).toBeUndefined();
    expect(after?.builtFrom).toMatchObject({ version: 2, text: 'make it warmer', changes: ['Background is now #f59e0b', 'Kept the layout'] });
    expect(after?.builtFrom?.imageUris).toHaveLength(1);
    // The builder was asked to say what it changed.
    const asked = builderCalls(h.client.calls).find((c) => firstPrompt(c).includes('make it warmer'));
    expect(firstPrompt(asked!)).toContain('set `changes` to one short line per point');
  });

  it('a version built from feedback without changes says so; a first build has no note', async () => {
    const { h, svc, id } = await built();
    const first = (await svc.getJobView(id, uris)).storyboard?.scenes.find((s) => s.id === 's2');
    expect(first?.builtFrom).toBeUndefined();
    await svc.feedback(id, 's2', 'slower');
    await svc.whenIdle(id);
    const v2 = (await svc.getJobView(id, uris)).storyboard?.scenes.find((s) => s.id === 's2');
    expect(v2?.builtFrom).toEqual({ version: 2, text: 'slower' });
    expect(existsSync(path.join(h.store.sceneDir(id, 's2', 2), 'feedback.json'))).toBe(true);
  });
});

describe('feedback images: build', () => {
  it('saves the picture in refs/ and sends it to a builder that sees', async () => {
    const { h, svc, id } = await built([makeModel({ imageInput: true })]);
    const before = builderCalls(h.client.calls).length;
    await svc.feedback(id, 's2', 'match my app', [img]);
    await svc.whenIdle(id);
    const refs = path.join(h.store.sceneRoot(id, 's2'), 'refs');
    const files = readdirSync(refs);
    expect(files).toHaveLength(1);
    expect(readFileSync(path.join(refs, files[0]!)).subarray(1, 4).toString()).toBe('PNG');
    const call = builderCalls(h.client.calls)[before]!;
    const parts = call.messages[0]!.parts;
    expect(parts.filter((p) => p.type === 'image')).toEqual([{ type: 'image', mime: 'image/png', base64: PNG }]);
    expect(firstPrompt(call)).toContain('The user attached a screenshot of the real app');
    expect((await h.store.get(id)).scenes.s2?.version).toBe(2);
  });

  it('refuses a file that is not a picture', async () => {
    const { svc, id } = await built();
    await expect(svc.feedback(id, 's2', 'x', [{ mime: 'image/png', base64: Buffer.from('hello').toString('base64') }])).rejects.toThrow('not a PNG or JPEG');
  });

  it('a builder with no vision gets notes from a critic that sees, saved with the version', async () => {
    const builder = makeModel({ imageInput: false });
    const critic = makeModel({ id: 'eye-1', name: 'Eye One', imageInput: true });
    const { h, svc, id } = await built([builder, critic]);
    await h.storage.set(criticPickKey(id), { id: critic.id, vendor: critic.vendor });
    const before = builderCalls(h.client.calls).length;
    await svc.feedback(id, 's2', 'match my app', [img]);
    await svc.whenIdle(id);
    const notesCall = h.client.calls.find((c) => firstPrompt(c).startsWith('ROLE: reference reader'));
    expect(notesCall?.model.id).toBe('eye-1');
    expect(notesCall?.messages[0]!.parts.some((p) => p.type === 'image')).toBe(true);
    const call = builderCalls(h.client.calls)[before]!;
    expect(call.messages[0]!.parts.some((p) => p.type === 'image')).toBe(false);
    expect(firstPrompt(call)).toContain('Eye One described it for you');
    expect(existsSync(path.join(h.store.sceneDir(id, 's2', 2), 'reference-notes.txt'))).toBe(true);
  });

  it('with no model that sees, the build still runs and the chat says the pictures were not read', async () => {
    const { h, svc, id } = await built([makeModel({ imageInput: false })]);
    const before = builderCalls(h.client.calls).length;
    await svc.feedback(id, 's2', 'match my app', [img]);
    await svc.whenIdle(id);
    const call = builderCalls(h.client.calls)[before]!;
    expect(call.messages[0]!.parts.some((p) => p.type === 'image')).toBe(false);
    expect(firstPrompt(call)).toContain('no model here could read it');
    const chat = await svc.getChat(id);
    expect(JSON.stringify(chat)).toContain('were not read');
    expect((await h.store.get(id)).scenes.s2?.version).toBe(2);
  });
});
