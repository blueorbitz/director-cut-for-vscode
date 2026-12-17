// Checks what `vsce package` would ship, without building a VSIX.
//   node scripts/vsix-contents.mjs
// 1. Every git-tracked file under remotion/ (except remotion/test) is in `vsce ls`, plus package-lock.json.
// 2. Nothing that must stay out ships (scripts, webview sources, harness, tests, caches, sourcemaps).
// 3. An installed-copy layout is built from the list; RuntimeInstaller's payload (everything but node_modules, test
//    and dot entries) is copied into a project runtime folder, and Final.tsx and the good fixture scene
//    are bundled from there with esbuild (bare packages external), which fails when a relative import is missing.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vsceJs = path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce');
const norm = (p) => p.replace(/\\/g, '/');

export function listVsix() {
  const out = execFileSync(process.execPath, [vsceJs, 'ls', '--no-dependencies'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return out.split(/\r?\n/).map((l) => norm(l.trim())).filter(Boolean);
}

export function trackedRemotion() {
  const out = execFileSync('git', ['ls-files', '-z', 'remotion'], { cwd: root, encoding: 'utf8' });
  return out.split('\0').filter(Boolean).map(norm).filter((f) => !f.startsWith('remotion/test/'));
}

export function checkContents(files, tracked) {
  const problems = [];
  const have = new Set(files);
  for (const f of tracked) if (!have.has(f)) problems.push(`missing from VSIX: ${f}`);
  if (!have.has('remotion/package-lock.json')) problems.push('missing from VSIX: remotion/package-lock.json');
  const banned = [/^scripts\//, /^webview\//, /^src\//, /^test\//, /^docs\//, /^remotion\/test\//, /^remotion\/node_modules\//, /^remotion\/\.browsers\//, /\.map$/, /^vitest\.config/, /^\.npm-cache\//, /^\.browsers\//, /^dist\/webview-harness\//, /^tsconfig\.json$/];
  for (const f of files) if (banned.some((r) => r.test(f))) problems.push(`must not ship: ${f}`);
  for (const f of ['dist/extension.js', 'package.json', 'director-cut.schema.json']) if (!have.has(f)) problems.push(`missing from VSIX: ${f}`);
  return problems;
}

/** Copies the listed files to <dir>/extension, then the runtime payload (as RuntimeInstaller.copyPayload does) to <dir>/runtime. */
export function installedLayout(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dc-vsix-layout-'));
  const ext = path.join(dir, 'extension');
  for (const f of files) {
    const to = path.join(ext, f);
    mkdirSync(path.dirname(to), { recursive: true });
    if (existsSync(path.join(root, f))) copyFileSync(path.join(root, f), to);
  }
  const src = path.join(ext, 'remotion');
  const rt = path.join(dir, 'runtime');
  mkdirSync(rt, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'test' || e.name.startsWith('.')) continue;
    if (e.isDirectory()) {
      if (e.name === 'src') cpSync(path.join(src, e.name), path.join(rt, e.name), { recursive: true });
    } else copyFileSync(path.join(src, e.name), path.join(rt, e.name));
  }
  return { dir, rt };
}

export async function bundleFromRuntime(rt) {
  const fixture = path.join(root, 'remotion', 'test', 'fixtures', 'good', 'Scene.tsx');
  const common = { bundle: true, write: false, platform: 'neutral', format: 'esm', packages: 'external', jsx: 'automatic', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } };
  const alias = { '@dc/kit': path.join(rt, 'src', 'kit', 'index.ts'), '@dc/stageshow': path.join(rt, 'src', 'stageshow', 'kit', 'index.ts') };
  await esbuild.build({ ...common, entryPoints: [path.join(rt, 'src', 'Final.tsx')], alias });
  await esbuild.build({ ...common, entryPoints: [fixture], alias });
}

async function main() {
  const files = listVsix();
  const problems = checkContents(files, trackedRemotion());
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  const { dir, rt } = installedLayout(files);
  try {
    await bundleFromRuntime(rt);
  } catch (err) {
    console.error('Bundling from the installed layout failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`VSIX contents OK (${files.length} files, ${trackedRemotion().length} remotion files checked, Final.tsx and the fixture scene bundle from the installed layout).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
