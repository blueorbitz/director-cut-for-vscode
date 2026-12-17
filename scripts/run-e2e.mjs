// npm run test:e2e: the real end-to-end run (R22.6). Needs network once (runtime install, about 400 MB, into
// .tmp-runtime/shared or DC_E2E_RUNTIME) and a downloaded VS Code in .vscode-test. Not part of `npm run check`.
//   1. builds dist/   2. the real-runtime unit test (infraReal)   3. the whole product in a real VS Code (test/e2e/run.mjs)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, DC_REAL_RUNTIME: '1', DC_E2E_RUNTIME: process.env.DC_E2E_RUNTIME || path.join(root, '.tmp-runtime', 'shared') };
const step = (args) => spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', shell: false, env }).status ?? 1;

if (step([path.join(root, 'esbuild.mjs')]) !== 0) process.exit(1);
if (step([path.join(root, 'scripts', 'e2e-install-runtime.mjs')]) !== 0) process.exit(1);
const unit = step([path.join(root, 'node_modules', 'vitest', 'vitest.mjs'), 'run', 'test/unit/infraReal.test.ts']);
const e2e = step([path.join(root, 'test', 'e2e', 'run.mjs')]);
process.exit(unit === 0 && e2e === 0 ? 0 : 1);
