import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProcessRunner } from '../../src/infra/processRunner';
import { Render } from '../../src/infra/render';
import { SceneTools } from '../../src/infra/sceneTools';
import { Semaphore } from '../../src/infra/semaphore';
import { makeTempDir } from '../helpers/tmp';

const fx = (n: string): string => path.resolve(__dirname, '../fixtures/infra', n);
const sig = (): AbortSignal => new AbortController().signal;

function runtime(): { root: string; scene: string } {
  const base = makeTempDir('dc-rt-');
  const root = path.join(base, 'runtime');
  mkdirSync(root, { recursive: true });
  for (const s of ['check-scene.mjs', 'preview.mjs', 'render.mjs']) copyFileSync(fx('fake-runtime.mjs'), path.join(root, s));
  const scene = path.join(base, 'scene');
  mkdirSync(scene);
  writeFileSync(path.join(scene, 'scene.html'), '<dc-scene-frame></dc-scene-frame>');
  return { root, scene: scene };
}

afterEach(() => {
  delete process.env.FAKE_MODE;
});

const tools = (root: string, extra: Partial<ConstructorParameters<typeof SceneTools>[0]> = {}) =>
  new SceneTools({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath, ...extra });

describe('SceneTools.checkScene', () => {
  it('returns [] when the scene passes lint', async () => {
    const { root, scene } = runtime();
    expect(await tools(root).checkScene(scene, sig())).toEqual([]);
  });

  it('turns lint errors into issues, with scene.html for a finding of the page', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'lint';
    const issues = await tools(root).checkScene(scene, sig());
    expect(issues).toEqual([
      { file: 'scene.html', line: 3, column: 0, message: 'invalid_inline_script_syntax: bad Fix: fix it' },
      { file: 'scene.html', line: 0, column: 0, message: 'missing_timeline_registry: no timeline' }
    ]);
  });

  it('reports a check that failed for another reason, and a missing runtime', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'fail';
    await expect(tools(root).checkScene(scene, sig())).rejects.toMatchObject({ code: 'SCENE_CHECK_FAILED', message: expect.stringContaining('snapshot exploded') as string });
    await expect(tools(path.join(root, 'none')).checkScene(scene, sig())).rejects.toBeTruthy();
  });
});

describe('SceneTools.renderStill', () => {
  it('returns the still path', async () => {
    const { root, scene } = runtime();
    const r = await tools(root).renderStill(scene, sig());
    expect(r.still).toContain('still.png');
  });
  it('maps a failed stage to a PortError with the first errors', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'lint';
    await expect(tools(root).renderStill(scene, sig())).rejects.toMatchObject({ code: 'SCENE_LINT', message: expect.stringContaining('scene.html:3:0 invalid_inline_script_syntax') as string });
  });
  it('aborts a hanging check within 5 s', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'hang';
    const ac = new AbortController();
    const p = tools(root).renderStill(scene, ac.signal);
    setTimeout(() => ac.abort(), 400);
    const t0 = Date.now();
    await expect(p).rejects.toMatchObject({ code: 'ABORTED' });
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});

describe('SceneTools.renderPreview and Render.finalCut', () => {
  it('preview asks for full size (scale 1, crf 20) and reports progress', async () => {
    const { root, scene } = runtime();
    const out = path.join(path.dirname(scene), 'out', 'p.mp4');
    const seen: Array<{ percent?: number; label?: string }> = [];
    const r = await tools(root).renderPreview(scene, out, sig(), (p) => seen.push(p));
    expect(r).toBe(out);
    expect(readFileSync(out, 'utf8')).toBe('mp4 {"scale":1,"crf":20}');
    expect(seen).toEqual([{ percent: 10, label: 'preparing' }, { percent: 60, label: 'rendering' }]);
  });

  it('final cut passes the manifest through and returns the output', async () => {
    const { root, scene } = runtime();
    const out = path.join(path.dirname(scene), 'final.mp4');
    const render = new Render({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath });
    const manifest = { output: out, fps: 30, width: 1280, height: 720, scenes: [{ id: 'a', dir: scene, props: {} }] };
    expect(await render.finalCut(manifest, sig())).toEqual({ output: out });
    expect(readFileSync(out, 'utf8')).toContain('"scenes":1');
  });

  it('final cut reports the error line, an empty storyboard and abort', async () => {
    const { root, scene } = runtime();
    const render = new Render({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath });
    const manifest = { output: path.join(scene, 'f.mp4'), fps: 30, width: 1280, height: 720, scenes: [{ id: 'a', dir: 'x', props: {} }] };
    process.env.FAKE_MODE = 'fail';
    await expect(render.finalCut(manifest, sig())).rejects.toMatchObject({ code: 'RENDER_FAILED', message: 'render exploded' });
    await expect(render.finalCut({ ...manifest, scenes: [] }, sig())).rejects.toMatchObject({ code: 'BAD_INPUT' });
    process.env.FAKE_MODE = 'hang';
    const ac = new AbortController();
    const p = render.finalCut(manifest, ac.signal, () => ac.abort());
    await expect(p).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('Semaphore', () => {
  it('runs one at a time and lets a waiter abort', async () => {
    const s = new Semaphore(1);
    const order: string[] = [];
    const first = s.run(undefined, async () => {
      order.push('a-start');
      await new Promise((r) => setTimeout(r, 50));
      order.push('a-end');
    });
    const second = s.run(undefined, () => Promise.resolve(void order.push('b')));
    const ac = new AbortController();
    const third = s.run(ac.signal, () => Promise.resolve(void order.push('c')));
    ac.abort();
    await expect(third).rejects.toMatchObject({ code: 'ABORTED' });
    await Promise.all([first, second]);
    expect(order).toEqual(['a-start', 'a-end', 'b']);
  });
});

