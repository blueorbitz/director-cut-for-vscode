// Real end-to-end run of the runtime. Skipped unless DC_REAL_RUNTIME=1 (it downloads about 400 MB and renders video).
//   DC_REAL_RUNTIME=1 npx vitest run test/unit/infraReal.test.ts
// The runtime goes to <repo>/.tmp-runtime/rt (git-ignored). A timing report is written next to it.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/core/config';
import { createInfra } from '../../src/infra';

const enabled = process.env.DC_REAL_RUNTIME === '1';
const repo = path.resolve(__dirname, '../..');
const tmp = path.join(repo, '.tmp-runtime');
// DC_E2E_RUNTIME reuses the shared runtime of the end-to-end run instead of installing a second copy.
const runtimeRoot = process.env.DC_E2E_RUNTIME || path.join(tmp, 'rt');

if (!enabled) {
  console.log('[infraReal] skipped: set DC_REAL_RUNTIME=1 to install the real runtime and render video (needs network, ~400 MB).');
}

function makePorts() {
  mkdirSync(tmp, { recursive: true });
  return createInfra({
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
    const ports = makePorts();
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

  it('a scene with a recorded clip and a voice file next to Scene.tsx renders its still and its preview', async () => {
    const ports = makePorts();
    const sig = new AbortController().signal;
    await ports.setup.installRuntime(() => undefined, sig);
    if ((await ports.setup.check()).items.find((i) => i.fixAction === 'installPlaywright' && i.state !== 'pass')) await ports.setup.installPlaywright(() => undefined, sig);
    // A real recording from a real page: the capture script writes clip.webm.
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><body style="background:#2563eb;color:#fff;font:40px sans-serif"><h1 id="t">Clip</h1><button id="b" onclick="t.textContent=\'Clicked\'">Go</button></body>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const dir = path.join(tmp, 'scene-clip');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    try {
      const cap = await ports.capture.capture({ jobId: 'j', sceneId: 's', url, steps: [{ action: 'goto', url }, { action: 'wait', ms: 400 }, { action: 'click', selector: '#b' }, { action: 'wait', ms: 400 }], viewport: { width: 1280, height: 720 }, outDir: dir, signal: sig });
      expect(path.basename(cap.clip)).toBe('clip.webm');
    } finally {
      server.close();
    }
    writeFileSync(path.join(dir, 'voice.wav'), silentWav(1));
    writeFileSync(
      path.join(dir, 'Scene.tsx'),
      'import React from "react";\nimport { RecordedClip, SceneFrame, type SceneProps } from "@dc/kit";\nexport default function Scene(props: SceneProps) {\n  return (\n    <SceneFrame scene={props}>\n      <RecordedClip src={props.clip!} maskRegions={props.maskRegions} />\n    </SceneFrame>\n  );\n}\n'
    );
    const props = { id: 's', title: 'Clip', brand: { name: 'Acme', color: '#2563eb' }, fps: 30, width: 1280, height: 720, audioSeconds: 1, padding: 0.6, durationInFrames: 48, audio: 'voice.wav', cues: [], clip: 'clip.webm', maskRegions: [] };
    writeFileSync(path.join(dir, 'props.json'), JSON.stringify(props));
    const still = await ports.scene.bundleAndStill(dir, sig);
    expect(statSync(still.still).size).toBeGreaterThan(1000);
    const preview = path.join(dir, 'preview.mp4');
    await ports.scene.renderPreview(dir, preview, sig);
    expect(statSync(preview).size).toBeGreaterThan(1000);
  }, 1_800_000);
});

/** A silent 16-bit mono WAV of `seconds`. */
function silentWav(seconds: number): Buffer {
  const rate = 22050;
  const data = Buffer.alloc(rate * seconds * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
