// Runs the integration suite inside a real VS Code (downloaded once into .vscode-test).
// Env: DC_VSCODE_PATH uses an installed VS Code instead of downloading.
// Loads two extensions under development: this one, and a test-only fake language model provider (vendor "dc-fake").
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fakeLm = path.join(root, 'test', 'integration', 'fixtures', 'fake-lm');
const fakeServiceBundle = path.join(root, 'test', 'integration', '.build', 'fakeJobService.cjs');

/** The scripted JobServiceApi used by the tests, bundled from test/helpers so unit and integration tests share it. */
async function bundleFake() {
  await esbuild.build({
    entryPoints: [path.join(root, 'test', 'helpers', 'fakeJobService.ts')],
    outfile: fakeServiceBundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    logLevel: 'warning'
  });
}

async function main() {
  await bundleFake();
  const workspace = mkdtempSync(path.join(tmpdir(), 'dc-int-ws-'));
  mkdirSync(path.join(workspace, 'src'));
  writeFileSync(path.join(workspace, 'README.md'), '# fixture\n');
  // A config with an error on line 3 (lengthSeconds below 15) and an unknown key on line 4.
  writeFileSync(path.join(workspace, 'director-cut.yaml'), 'folder: .director-cut\ndefaults:\n  lengthSeconds: 5\nbogus: 1\n');
  const userDataDir = mkdtempSync(path.join(tmpdir(), 'dc-int-user-'));
  const extensionsDir = mkdtempSync(path.join(tmpdir(), 'dc-int-ext-'));
  try {
    await runTests({
      extensionDevelopmentPath: [root, fakeLm],
      extensionTestsPath: path.join(root, 'test', 'integration', 'suite', 'index.cjs'),
      vscodeExecutablePath: process.env.DC_VSCODE_PATH || undefined,
      version: process.env.DC_VSCODE_PATH ? undefined : 'stable',
      launchArgs: [
        workspace,
        '--disable-extensions',
        '--disable-workspace-trust',
        `--user-data-dir=${userDataDir}`,
        `--extensions-dir=${extensionsDir}`
      ],
      extensionTestsEnv: { DC_TEST: '1', DC_INT_ONLY: process.env.DC_INT_ONLY || '', DC_TEST_WORKSPACE: workspace, DC_TEST_FAKE_SERVICE: fakeServiceBundle }
    });
  } catch (err) {
    console.error('Integration tests failed:', err);
    process.exit(1);
  }
}

await main();
