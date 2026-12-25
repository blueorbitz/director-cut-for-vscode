// Checks what `vsce package` would ship, without building a VSIX.
//   node scripts/vsix-contents.mjs
// 1. Every git-tracked file under runtime/ (except runtime/test) is in `vsce ls`, plus package-lock.json and the built
//    scene bundle (runtime/dist).
// 2. Nothing that must stay out ships (scripts, webview sources, harness, tests, caches, sourcemaps).
// 3. An installed-copy layout is built from the list; RuntimeInstaller's payload (everything but node_modules, test
//    and dot entries) is copied into a project runtime folder, and the good fixture scene is staged from there
//    with its lib/stage.mjs, which fails when a payload file is missing.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vsceJs = path.join(root, 'node_modules', '@vscode', 'vsce', 'vsce');
const norm = (p) => p.replace(/\\/g, '/');

export function listVsix() {
  const out = execFileSync(process.execPath, [vsceJs, 'ls', '--no-dependencies'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return out.split(/\r?\n/).map((l) => norm(l.trim())).filter(Boolean);
}

/** Built by scripts/build-runtime.mjs, not tracked by git, and needed by every scene render. */
export const BUILT_RUNTIME = ['runtime/dist/dc-kit.js', 'runtime/dist/dc-kit.css', 'runtime/dist/gsap.min.js'];

export function trackedRuntime() {
  const out = execFileSync('git', ['ls-files', '-z', 'runtime'], { cwd: root, encoding: 'utf8' });
  return out.split('\0').filter(Boolean).map(norm).filter((f) => !f.startsWith('runtime/test/'));
}

export function checkContents(files, tracked) {
  const problems = [];
  const have = new Set(files);
  for (const f of tracked) if (!have.has(f)) problems.push(`missing from VSIX: ${f}`);
  if (!have.has('runtime/package-lock.json')) problems.push('missing from VSIX: runtime/package-lock.json');
  for (const f of BUILT_RUNTIME) if (!have.has(f)) problems.push(`missing from VSIX: ${f} (run npm run build)`);
  const banned = [/^scripts\//, /^webview\//, /^src\//, /^test\//, /^docs\//, /^runtime\/test\//, /^runtime\/node_modules\//, /^runtime\/tmp\//, /^runtime\/\.browsers\//, /\.map$/, /^vitest\.config/, /^\.npm-cache\//, /^\.browsers\//, /^dist\/webview-harness\//, /^tsconfig\.json$/];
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
  const src = path.join(ext, 'runtime');
  const rt = path.join(dir, 'runtime');
  mkdirSync(rt, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'test' || e.name.startsWith('.')) continue;
    if (e.isDirectory()) {
      if (['src', 'dist', 'lib'].includes(e.name)) cpSync(path.join(src, e.name), path.join(rt, e.name), { recursive: true });
    } else copyFileSync(path.join(src, e.name), path.join(rt, e.name));
  }
  return { dir, rt };
}

/** Stages the fixture scene from the installed layout: the page, the vendor files and the props must all be there. */
export async function stageFromRuntime(rt) {
  const { stageScene } = await import(pathToFileURL(path.join(rt, 'lib', 'stage.mjs')).href);
  const staged = stageScene(path.join(root, 'runtime', 'test', 'fixtures', 'good'), { parent: path.join(rt, 'tmp') });
  try {
    for (const f of ['index.html', 'vendor/dc-kit.js', 'vendor/dc-kit.css', 'vendor/gsap.min.js']) {
      if (!existsSync(path.join(staged.dir, f))) throw new Error(`the staged scene has no ${f}`);
    }
  } finally {
    staged.cleanup();
  }
}

async function main() {
  const files = listVsix();
  const problems = checkContents(files, trackedRuntime());
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  const { dir, rt } = installedLayout(files);
  try {
    await stageFromRuntime(rt);
  } catch (err) {
    console.error('Staging a scene from the installed layout failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`VSIX contents OK (${files.length} files, ${trackedRuntime().length} runtime files checked, the fixture scene staged from the installed layout).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
