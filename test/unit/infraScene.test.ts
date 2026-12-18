import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProcessRunner } from '../../src/infra/processRunner';
import { Render } from '../../src/infra/render';
import { SceneTools, parseTscOutput } from '../../src/infra/sceneTools';
import { Semaphore } from '../../src/infra/semaphore';
import { makeTempDir } from '../helpers/tmp';

const fx = (n: string): string => path.resolve(__dirname, '../fixtures/infra', n);
const sig = (): AbortSignal => new AbortController().signal;

function runtime(): { root: string; scene: string } {
  const base = makeTempDir('dc-rt-');
  const root = path.join(base, 'runtime');
  mkdirSync(path.join(root, 'node_modules', 'typescript', 'bin'), { recursive: true });
  copyFileSync(fx('fake-tsc.cjs'), path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'));
  for (const s of ['bundle-scene.mjs', 'preview.mjs', 'render.mjs']) copyFileSync(fx('fake-remotion.mjs'), path.join(root, s));
  const scene = path.join(base, 'scene');
  mkdirSync(scene);
  writeFileSync(path.join(scene, 'Scene.tsx'), 'export default () => null;');
  return { root, scene: scene };
}

afterEach(() => {
  delete process.env.FAKE_MODE;
});

const tools = (root: string, extra: Partial<ConstructorParameters<typeof SceneTools>[0]> = {}) =>
  new SceneTools({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath, ...extra });

describe('parseTscOutput', () => {
  it('keeps only scene files, with continuation lines, relative to the scene folder', () => {
    const dir = path.resolve('/w/scene');
    const out = [
      `${path.join(dir, 'Scene.tsx')}(3,7): error TS2322: nope.`,
      '  more detail',
      `${path.resolve('/w/rt/src/kit/x.ts')}(1,1): error TS1: kit`,
      `${path.join(dir, 'sub', 'a.ts')}(2,2): error TS2: other`
    ].join('\n');
    expect(parseTscOutput(out, dir, path.resolve('/w/rt'))).toEqual([
      { file: 'Scene.tsx', line: 3, column: 7, message: 'TS2322: nope.\nmore detail' },
      { file: 'sub/a.ts', line: 2, column: 2, message: 'TS2: other' }
    ]);
  });
});

describe('SceneTools.typecheck', () => {
  it('returns [] when tsc is clean and writes a config with the kit paths, then removes it', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'clean';
    expect(await tools(root).typecheck(scene, sig())).toEqual([]);
    expect(readdirSync(path.join(root, 'tmp'))).toEqual([]);
  });

  it('parses diagnostics into TypeIssue[] and drops kit errors', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'errors';
    const issues = await tools(root).typecheck(scene, sig());
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatchObject({ file: 'Scene.tsx', line: 3, column: 7 });
    expect(issues[0]?.message).toContain("TS2322: Type 'string' is not assignable");
    expect(issues[1]).toMatchObject({ line: 9, column: 1 });
  });

  it('reports a tool crash, a missing scene and a missing runtime', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'crash';
    await expect(tools(root).typecheck(scene, sig())).rejects.toMatchObject({ code: 'TYPECHECK_FAILED' });
    expect((await tools(root).typecheck(path.join(scene, 'nope'), sig()))[0]?.message).toBe('Scene.tsx not found');
    await expect(tools(path.join(root, 'none')).typecheck(scene, sig())).rejects.toMatchObject({ code: 'RUNTIME_MISSING' });
  });
});

describe('SceneTools.bundleAndStill', () => {
  it('returns bundle and still paths', async () => {
    const { root, scene } = runtime();
    const r = await tools(root).bundleAndStill(scene, sig());
    expect(r.bundle).toContain('scene.bundle.mjs');
    expect(r.still).toContain('still.png');
  });
  it('maps a failed stage to a PortError with the first errors', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'fail';
    await expect(tools(root).bundleAndStill(scene, sig())).rejects.toMatchObject({ code: 'SCENE_TYPECHECK', message: expect.stringContaining('Scene.tsx:3:7 bad type') as string });
  });
  it('aborts a hanging bundle within 5 s', async () => {
    const { root, scene } = runtime();
    process.env.FAKE_MODE = 'hang';
    const ac = new AbortController();
    const p = tools(root).bundleAndStill(scene, ac.signal);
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
    expect(seen).toEqual([{ percent: 10, label: 'bundling' }, { percent: 60, label: 'rendering' }]);
  });

  it('final cut passes the manifest through and returns the output', async () => {
    const { root, scene } = runtime();
    const out = path.join(path.dirname(scene), 'final.mp4');
    const render = new Render({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath });
    const manifest = { output: out, fps: 30, width: 1280, height: 720, scenes: [{ id: 'a', file: path.join(scene, 'Scene.tsx'), props: {} }] };
    expect(await render.finalCut(manifest, sig())).toEqual({ output: out });
    expect(readFileSync(out, 'utf8')).toContain('"scenes":1');
  });

  it('final cut reports the error line, an empty storyboard and abort', async () => {
    const { root, scene } = runtime();
    const render = new Render({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath });
    const manifest = { output: path.join(scene, 'f.mp4'), fps: 30, width: 1280, height: 720, scenes: [{ id: 'a', file: 'x', props: {} }] };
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

