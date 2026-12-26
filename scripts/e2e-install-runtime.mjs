// Installs the real HyperFrames runtime once into a shared folder (default <worktree>/.tmp-runtime/shared), so repeated e2e runs are fast.
// Env: DC_E2E_RUNTIME = the shared folder. Idempotent: a runtime that is already installed is left alone.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function sharedRuntimeFolder() {
  return process.env.DC_E2E_RUNTIME || path.join(root, '.tmp-runtime', 'shared');
}

export async function ensureSharedRuntime() {
  const runtimeRoot = sharedRuntimeFolder();
  mkdirSync(runtimeRoot, { recursive: true });
  const out = path.join(root, '.tmp-runtime', 'install-runtime.cjs');
  await esbuild.build({ entryPoints: [path.join(root, 'src', 'infra', 'index.ts')], outfile: out, bundle: true, platform: 'node', format: 'cjs', target: 'node20', logLevel: 'warning' });
  const { createInfra } = await import(pathToFileURL(out).href);
  const { defaultConfig } = await import(pathToFileURL(await bundleConfig()).href);
  const log = { debug() {}, info: (m) => console.log(`[runtime] ${m}`), warn: (m) => console.log(`[runtime] warn ${m}`), error: (m) => console.log(`[runtime] error ${m}`) };
  const ports = createInfra({
    workspaceRoot: path.join(root, '.tmp-runtime'),
    extensionPath: root,
    runtimeRoot,
    authStatePath: path.join(root, '.tmp-runtime', 'auth', 'state.json'),
    config: defaultConfig(),
    taskHost: { isTrusted: () => true, runTask: () => Promise.reject(new Error('unused')), startLaunch: () => Promise.reject(new Error('unused')) },
    secrets: { get: () => Promise.resolve(undefined), set: () => Promise.resolve(), delete: () => Promise.resolve() },
    log,
    isTrusted: () => true
  });
  const t0 = Date.now();
  await ports.setup.installRuntime((p) => p.label && console.log(`[runtime] ${p.label}`), new AbortController().signal);
  let report = await ports.setup.check();
  // Recording needs Playwright's Chromium, which Check Setup installs on request (Install browser).
  const browser = report.items.find((i) => i.fixAction === 'installPlaywright' && i.state !== 'pass');
  if (browser) {
    await ports.setup.installPlaywright((p) => p.label && console.log(`[runtime] ${p.label}`), new AbortController().signal);
    report = await ports.setup.check();
  }
  console.log(`[runtime] setup: ${report.items.map((i) => `${i.id}:${i.state}`).join(' ')}`);
  const rt = report.items.find((i) => i.id === 'runtime');
  console.log(`[runtime] ${runtimeRoot}: runtime ${rt?.state} in ${Math.round((Date.now() - t0) / 1000)} s`);
  if (rt?.state !== 'pass') throw new Error('The shared runtime is not usable.');
  return runtimeRoot;
}

async function bundleConfig() {
  const out = path.join(root, '.tmp-runtime', 'config.cjs');
  await esbuild.build({ entryPoints: [path.join(root, 'src', 'core', 'config.ts')], outfile: out, bundle: true, platform: 'node', format: 'cjs', target: 'node20', logLevel: 'warning' });
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await ensureSharedRuntime();
}
