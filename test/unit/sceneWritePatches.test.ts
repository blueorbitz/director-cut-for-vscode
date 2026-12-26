import { promises as fsp } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { Orchestrator } from '../../src/app/orchestrator';
import { MAX_LINT_ROUNDS, SCENE_READ_BUDGET } from '../../src/app/sceneBuild';
import { applyPatches, PatchError } from '../../src/app/scenePatch';
import { GOOD_SCENE, autoPilot, call } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';

describe('applyPatches', () => {
  const files = { html: '<div>one</div><p>two</p>', js: 'DC.props({a:1});' };

  it('applies edits in order to html and js', () => {
    const out = applyPatches(files, [
      { file: 'scene.html', find: '<p>two</p>', replace: '<p>three</p>' },
      { file: 'scene.js', find: 'a:1', replace: 'a:2' },
      { file: 'scene.html', find: 'three', replace: '$&four' }
    ]);
    expect(out.html).toBe('<div>one</div><p>$&four</p>');
    expect(out.js).toBe('DC.props({a:2});');
  });

  it('refuses no match, several matches, an empty find, a missing scene.js and too many patches', () => {
    expect(() => applyPatches(files, [{ file: 'scene.html', find: 'nope', replace: 'x' }])).toThrow(/not found in scene.html/);
    expect(() => applyPatches({ html: 'a a', js: undefined }, [{ file: 'scene.html', find: 'a', replace: 'b' }])).toThrow(/matches 2 places/);
    expect(() => applyPatches(files, [{ file: 'scene.html', find: '', replace: 'b' }])).toThrow(/find: is empty/);
    expect(() => applyPatches({ html: 'a', js: undefined }, [{ file: 'scene.js', find: 'a', replace: 'b' }])).toThrow(/no scene.js/);
    expect(() => applyPatches(files, Array.from({ length: 21 }, () => ({ file: 'scene.html', find: 'one', replace: 'x' })))).toThrow(PatchError);
    expect(() => applyPatches(files, [])).toThrow(/is empty/);
  });

  it('a failed second patch leaves the input untouched', () => {
    expect(() => applyPatches(files, [{ file: 'scene.html', find: 'one', replace: '1' }, { file: 'scene.html', find: 'zzz', replace: '' }])).toThrow(PatchError);
    expect(files.html).toBe('<div>one</div><p>two</p>');
  });
});

describe('write_scene patches in a build', () => {
  const cardScenes = (n: number) => fauxScenes(n).map((s) => ({ ...s, kind: 'card' as const }));
  const make = () => {
    const h = makeHarness();
    return { h, orch: new Orchestrator(createAppContext(h.deps, h.options)) };
  };
  const results = (h: ReturnType<typeof make>['h']): string[] =>
    h.client.calls.flatMap((c) => c.messages.flatMap((m) => m.parts.map((p) => (p.type === 'toolResult' ? p.text : '')))).filter(Boolean);

  it('keeps the numbers: lint rounds 2, read budget 6', () => {
    expect(MAX_LINT_ROUNDS).toBe(2);
    expect(SCENE_READ_BUDGET).toBe(6);
  });

  it('fixes the saved scene from patches and tells the builder not to re-plan', async () => {
    const t = make();
    const marker = 'data-marker="old"';
    const html = GOOD_SCENE.replace('<div ', `<div ${marker} `);
    let step = 0;
    autoPilot(t.h.client, {
      override: (role, text) => {
        if (role !== 'scene-builder' || !text.includes('scene s1 (')) return undefined;
        step += 1;
        if (step === 1) return [call('write_scene', { sceneHtml: html })];
        if (step === 2) return [call('write_scene', { patches: [{ file: 'scene.html', find: marker, replace: 'data-marker="new"' }] })];
        return [{ type: 'text', value: 'done' }];
      }
    });
    const id = await jobBuilding(t.h, cardScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const texts = results(t.h);
    const first = texts.find((x) => x.includes('breaks'));
    expect(first).toContain('do not re-plan and do not read more files');
    expect(first).toContain('`patches`');
    const dir = t.h.store.sceneDir(id, 's1', 1);
    expect(await fsp.readFile(`${dir}/scene.html`, 'utf8')).toContain('data-marker="new"');
    expect(await fsp.readFile(`${dir}/scene.html`, 'utf8')).not.toContain('data-marker="old"');
  });

  it('answers a patch that does not match with a clear error and keeps the saved scene', async () => {
    const t = make();
    let step = 0;
    autoPilot(t.h.client, {
      override: (role, text) => {
        if (role !== 'scene-builder' || !text.includes('scene s1 (')) return undefined;
        step += 1;
        if (step === 1) return [call('write_scene', { sceneHtml: GOOD_SCENE })];
        if (step === 2) return [call('write_scene', { patches: [{ file: 'scene.html', find: 'no such text', replace: 'x' }] })];
        if (step === 3) return [call('write_scene', { sceneHtml: GOOD_SCENE, patches: [{ file: 'scene.html', find: 'a', replace: 'b' }] })];
        return [{ type: 'text', value: 'done' }];
      }
    });
    const id = await jobBuilding(t.h, cardScenes(3));
    t.orch.start(id);
    await t.orch.whenIdle();
    const all = results(t.h).join('\n');
    expect(all).toMatch(/patches\[0\]: `find` text was not found in scene\.html/);
    expect(all).toContain('Send either sceneHtml or patches, not both.');
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('ready');
  });
});
