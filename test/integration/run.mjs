// Runs the integration suite inside a real VS Code (downloaded once into .vscode-test).
// Env: DC_VSCODE_PATH uses an installed VS Code instead of downloading.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function main() {
  const workspace = mkdtempSync(path.join(tmpdir(), 'dc-int-ws-'));
  mkdirSync(path.join(workspace, 'src'));
  writeFileSync(path.join(workspace, 'README.md'), '# fixture\n');
  const userDataDir = mkdtempSync(path.join(tmpdir(), 'dc-int-user-'));
  const extensionsDir = mkdtempSync(path.join(tmpdir(), 'dc-int-ext-'));
  try {
    await runTests({
      extensionDevelopmentPath: root,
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
      extensionTestsEnv: { DC_TEST_WORKSPACE: workspace }
    });
  } catch (err) {
    console.error('Integration tests failed:', err);
    process.exit(1);
  }
}

await main();
