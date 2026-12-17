// Points git at .githooks so the pre-commit hook (npm run check, R22.7) runs. Runs from `npm install` (prepare).
// Does nothing outside a git checkout (for example inside a packed copy) and never fails the install.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.git')) && existsSync(path.join(root, '.githooks'))) {
  spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'ignore', shell: false });
}