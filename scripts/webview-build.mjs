// Builds everything the webview tests need: the app (esbuild.mjs), the harness page script, and the
// TypeScript fixtures and protocol validator as plain ESM so `node --test` specs can import them.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildWebviewTestAssets() {
  const app = spawnSync(process.execPath, ['esbuild.mjs'], { cwd: root, stdio: 'inherit', shell: false });
  if (app.status !== 0) throw new Error('esbuild.mjs failed');
  const out = path.join(root, 'test', 'webview', '.out');
  mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(root, 'webview', 'harness', 'harness.ts')],
    outfile: path.join(root, 'dist', 'webview-harness', 'harness.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'warning'
  });
  await esbuild.build({
    entryPoints: {
      fixtures: path.join(root, 'test', 'webview', 'fixtures.ts'),
      protocol: path.join(root, 'src', 'shared', 'protocol.ts'),
      schemas: path.join(root, 'src', 'core', 'schemas.ts')
    },
    outdir: out,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    logLevel: 'warning'
  });
}

if (import.meta.url === new URL(process.argv[1] ?? '', 'file:').href || process.argv[1]?.endsWith('webview-build.mjs')) {
  await buildWebviewTestAssets();
}
