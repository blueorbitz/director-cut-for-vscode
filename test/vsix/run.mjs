// Smoke test of the packaged VSIX in a clean profile: installs director-cut-*.vsix into throwaway user-data and
// extensions folders with the VS Code CLI, then starts VS Code on a workspace with a director-cut.yaml and checks,
// from inside the extension host, that the INSTALLED extension (not a development copy) activates.
// Usage: npm run package && node test/vsix/run.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const vsix = readdirSync(root).filter((f) => /^director-cut-.*\.vsix$/.test(f)).sort().pop();
if (!vsix) {
  console.error('No director-cut-*.vsix in the repo root. Run npm run package first.');
  process.exit(1);
}

const exe = process.env.DC_VSCODE_PATH || (await downloadAndUnzipVSCode('stable'));
const userDataDir = mkdtempSync(path.join(tmpdir(), 'dc-vsix-user-'));
const extensionsDir = mkdtempSync(path.join(tmpdir(), 'dc-vsix-ext-'));
// Run the CLI the way bin/code.cmd does (Code.exe as Node on resources/app/out/cli.js), so no shell is needed.
const base = path.dirname(exe);
const cliJs = [path.join(base, 'resources', 'app', 'out', 'cli.js'), ...readdirSync(base).map((d) => path.join(base, d, 'resources', 'app', 'out', 'cli.js'))].find((p) => existsSync(p));
const install = cliJs
  ? spawnSync(exe, [cliJs, `--user-data-dir=${userDataDir}`, `--extensions-dir=${extensionsDir}`, '--install-extension', path.join(root, vsix), '--force'], {
      encoding: 'utf8',
      shell: false,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    })
  : (() => {
      const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(exe, { platform: process.platform });
      return spawnSync(cli, [...cliArgs, `--user-data-dir=${userDataDir}`, `--extensions-dir=${extensionsDir}`, '--install-extension', path.join(root, vsix), '--force'], { encoding: 'utf8', shell: false });
    })();
process.stdout.write(install.stdout ?? '');
process.stderr.write(install.stderr ?? '');
if (install.status !== 0) {
  console.error(`Installing ${vsix} failed with code ${install.status}.`);
  process.exit(1);
}
console.log(`Installed ${vsix} into ${extensionsDir}: ${readdirSync(extensionsDir).filter((d) => !d.endsWith('.json')).join(', ')}`);

const workspace = mkdtempSync(path.join(tmpdir(), 'dc-vsix-ws-'));
mkdirSync(path.join(workspace, 'src'));
writeFileSync(path.join(workspace, 'director-cut.yaml'), 'folder: .director-cut\n');
try {
  await runTests({
    vscodeExecutablePath: exe,
    // A development extension is required by the runner; the small fake model provider is harmless here.
    extensionDevelopmentPath: path.join(root, 'test', 'integration', 'fixtures', 'fake-lm'),
    extensionTestsPath: path.join(root, 'test', 'vsix', 'suite.cjs'),
    launchArgs: [workspace, '--disable-workspace-trust', `--user-data-dir=${userDataDir}`, `--extensions-dir=${extensionsDir}`],
    extensionTestsEnv: { DC_VSIX_EXTENSIONS_DIR: extensionsDir }
  });
  console.log('VSIX smoke test passed.');
} catch (err) {
  console.error('VSIX smoke test failed:', err);
  process.exit(1);
}
