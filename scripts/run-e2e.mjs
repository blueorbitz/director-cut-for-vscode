// npm run test:e2e: the real end-to-end run (R22.6). Installs the runtime into a temp folder and renders video, so it
// needs network and about 400 MB. It is skipped by `npm test` because it sets nothing by itself.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vitest = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
const run = spawnSync(process.execPath, [vitest, 'run', 'test/unit/infraReal.test.ts'], { cwd: root, stdio: 'inherit', shell: false, env: { ...process.env, DC_REAL_RUNTIME: '1' } });
process.exit(run.status ?? 1);