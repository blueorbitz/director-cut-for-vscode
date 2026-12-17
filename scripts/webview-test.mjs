// npm run test:webview: build the app and harness, then run the Playwright specs with node --test.
// Chromium lives in <repo>/.browsers (install once: PLAYWRIGHT_BROWSERS_PATH=.browsers npx playwright install chromium).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWebviewTestAssets } from './webview-build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(root, '.browsers');

await buildWebviewTestAssets();

const dir = path.join(root, 'test', 'webview');
const only = process.argv.slice(2);
const specs = readdirSync(dir)
  .filter((f) => f.endsWith('.spec.mjs'))
  .filter((f) => only.length === 0 || only.some((o) => f.includes(o)))
  .map((f) => path.join(dir, f));
const run = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=240000', '--test-reporter=spec', ...specs], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
  shell: false
});
process.exit(run.status ?? 1);
