// Real end-to-end run of the runtime. Skipped unless DC_REAL_RUNTIME=1 (it downloads about 400 MB and renders video).
//   DC_REAL_RUNTIME=1 npx vitest run test/unit/infraReal.test.ts
// The runtime goes to <repo>/.tmp-runtime/rt (git-ignored). A timing report is written next to it.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/core/config';
import { createInfra } from '../../src/infra';

const enabled = process.env.DC_REAL_RUNTIME === '1';
const repo = path.resolve(__dirname, '../..');
const tmp = path.join(repo, '.tmp-runtime');
const runtimeRoot = path.join(tmp, 'rt');

if (!enabled) {
  console.log('[infraReal] skipped: set DC_REAL_RUNTIME=1 to install the real runtime and render video (needs network, ~400 MB).');
}

describe.skipIf(!enabled)('real runtime end to end', () => {
  it('installs, typechecks, bundles a still, renders a preview and a one-scene final cut', async () => {
    const timings: Record<string, number> = {};
    const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      const t0 = Date.now();
      try {
        return await fn();
      } finally {
        timings[name] = Math.round((Date.now() - t0) / 100) / 10;
        console.log(`[infraReal] ${name}: ${timings[name]} s`);
      }
    };
    mkdirSync(tmp, { recursive: true });
    const ports = createInfra({
      workspaceRoot: tmp,
      extensionPath: repo,
      runtimeRoot,
      authStatePath: path.join(tmp, 'auth', 'state.json'),
      config: defaultConfig(),
      taskHost: { isTrusted: () => true, runTask: () => Promise.reject(new Error('unused')), startLaunch: () => Promise.reject(new Error('unused')) },
      secrets: { get: () => Promise.resolve(undefined), set: () => Promise.resolve(), delete: () => Promise.resolve() },
      log: { debug() {}, info: (m) => console.log(`[infraReal] ${m}`), warn: (m) => console.log(`[infraReal] warn ${m}`), error: (m) => console.log(`[infraReal] error ${m}`) },
      isTrusted: () => true
    });
    const sig = new AbortController().signal;
    const labels: string[] = [];

    await timed('installRuntime', () => ports.setup.installRuntime((p) => p.label && labels.push(p.label), sig));
    const report = await ports.setup.check();
    console.log('[infraReal] setup', JSON.stringify(report.items.map((i) => `${i.id}:${i.state}`)));
    expect(report.items.find((i) => i.id === 'runtime')?.state).toBe('pass');
    await timed('installRuntime again (idempotent)', () => ports.setup.installRuntime(() => undefined, sig));

    const fixtures = path.join(repo, 'remotion', 'test', 'fixtures');
    const good = path.join(tmp, 'scene-good');
    const bad = path.join(tmp, 'scene-bad');
    for (const [from, to] of [[path.join(fixtures, 'good'), good], [path.join(fixtures, 'bad'), bad]] as const) {
      rmSync(to, { recursive: true, force: true });
      cpSync(from, to, { recursive: true });
    }

    expect(await timed('typecheck good', () => ports.scene.typecheck(good, sig))).toEqual([]);
    const issues = await timed('typecheck bad', () => ports.scene.typecheck(bad, sig));
    console.log('[infraReal] bad issues', JSON.stringify(issues.slice(0, 2)));
    expect(issues.length).toBeGreaterThan(0);

    const still = await timed('bundleAndStill', () => ports.scene.bundleAndStill(good, sig));
    expect(statSync(still.still).size).toBeGreaterThan(1000);
    expect(existsSync(still.bundle)).toBe(true);

    const preview = path.join(tmp, 'out', 'preview.mp4');
    const pct: number[] = [];
    await timed('renderPreview', () => ports.scene.renderPreview(good, preview, sig, (p) => p.percent !== undefined && pct.push(p.percent)));
    expect(statSync(preview).size).toBeGreaterThan(1000);

    const finalMp4 = path.join(tmp, 'out', 'final.mp4');
    const props = JSON.parse(readFileSync(path.join(good, 'props.json'), 'utf8')) as Record<string, unknown>;
    await timed('finalCut (1 scene)', () =>
      ports.render.finalCut({ output: finalMp4, fps: 30, width: 1280, height: 720, scenes: [{ id: 'intro', file: path.join(good, 'Scene.tsx'), props }] }, sig)
    );
    expect(statSync(finalMp4).size).toBeGreaterThan(1000);
    console.log(`[infraReal] sizes preview=${statSync(preview).size} final=${statSync(finalMp4).size}`);
    writeFileSync(path.join(tmp, 'e2e-report.json'), JSON.stringify({ timings, previewBytes: statSync(preview).size, finalBytes: statSync(finalMp4).size }, null, 2));
  }, 1_800_000);
});
