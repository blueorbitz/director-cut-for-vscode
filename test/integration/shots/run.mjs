// Takes screenshots of the real VS Code window: Jobs tree, job panel, storyboard editor.
// Needs playwright-core (not a project dependency). Point DC_PLAYWRIGHT at its folder, for example
//   npm install --prefix .npm-cache/shot playwright-core
//   set DC_PLAYWRIGHT=.npm-cache/shot/node_modules/playwright-core
// and DC_VSCODE_PATH at Code.exe (defaults to the one in .vscode-test). Output: test/integration/screens/*.png.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require(path.resolve(root, process.env.DC_PLAYWRIGHT || '.npm-cache/shot/node_modules/playwright-core'));

function findCode() {
  if (process.env.DC_VSCODE_PATH) return process.env.DC_VSCODE_PATH;
  const base = path.join(root, '.vscode-test');
  for (const d of readdirSync(base)) {
    const exe = path.join(base, d, 'Code.exe');
    if (existsSync(exe)) return exe;
  }
  throw new Error('No VS Code found. Run npm run test:int once or set DC_VSCODE_PATH.');
}

const bundle = path.join(root, 'test', 'integration', '.build', 'fakeJobService.cjs');
await esbuild.build({ entryPoints: [path.join(root, 'test', 'helpers', 'fakeJobService.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node20', logLevel: 'warning' });

const out = path.join(root, 'test', 'integration', 'screens');
mkdirSync(out, { recursive: true });
const signals = mkdtempSync(path.join(tmpdir(), 'dc-shot-'));
const ws = mkdtempSync(path.join(tmpdir(), 'dc-shot-ws-'));
writeFileSync(path.join(ws, 'director-cut.yaml'), 'folder: .director-cut\n');

const app = await _electron.launch({
  executablePath: findCode(),
  args: [
    ws,
    `--extensionDevelopmentPath=${root}`,
    `--extensionDevelopmentPath=${path.join(root, 'test', 'integration', 'fixtures', 'fake-lm')}`,
    `--extensionTestsPath=${path.join(root, 'test', 'integration', 'shots', 'scene.cjs')}`,
    '--disable-extensions',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'dc-shot-user-'))}`,
    `--extensions-dir=${mkdtempSync(path.join(tmpdir(), 'dc-shot-ext-'))}`
  ],
  env: { ...process.env, DC_SHOT_DIR: signals, DC_TEST_WORKSPACE: ws, DC_TEST_FAKE_SERVICE: bundle },
  timeout: 60000
});

const win = await app.firstWindow();
await win.setViewportSize({ width: 1400, height: 900 }).catch(() => undefined);
const wait = async (f) => {
  for (let i = 0; i < 600 && !existsSync(f); i++) await new Promise((r) => setTimeout(r, 100));
  if (!existsSync(f)) throw new Error(`timed out waiting for ${f}`);
};
for (const name of ['tree', 'panel', 'storyboard']) {
  await wait(path.join(signals, `stage-${name}`));
  const file = path.join(out, `${name}.png`);
  await win.screenshot({ path: file });
  console.log(`saved ${file}`);
  writeFileSync(path.join(signals, `ack-${name}`), '');
}
await app.close().catch(() => undefined);
