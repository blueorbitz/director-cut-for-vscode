// Runs inside the extension host started by test/vsix/run.mjs.
const assert = require('node:assert');
const path = require('node:path');
const vscode = require('vscode');

async function run() {
  const ext = vscode.extensions.getExtension('pakwai.director-cut');
  assert.ok(ext, 'pakwai.director-cut is not installed');
  const dir = path.resolve(process.env.DC_VSIX_EXTENSIONS_DIR || '');
  assert.ok(path.resolve(ext.extensionPath).toLowerCase().startsWith(dir.toLowerCase()), `expected the installed copy under ${dir}, got ${ext.extensionPath}`);
  if (!ext.isActive) await ext.activate();
  assert.ok(ext.isActive, 'the extension did not activate');
  const cmds = await vscode.commands.getCommands(true);
  for (const c of ['directorsCut.newVideo', 'directorsCut.checkSetup', 'directorsCut.showLog']) assert.ok(cmds.includes(c), `${c} is not registered`);
  // The packaged webview bundle, the scene bundle and the kit sources are in the install.
  const fs = require('node:fs');
  for (const f of ['dist/webview/index.js', 'dist/webview/index.css', 'runtime/src/kit/index.ts', 'runtime/dist/dc-kit.js', 'runtime/check-scene.mjs', 'skills/scene-builder/SKILL.md', 'director-cut.schema.json']) {
    assert.ok(fs.existsSync(path.join(ext.extensionPath, f)), `${f} is missing from the install`);
  }
  console.log(`  PASS installed extension ${ext.packageJSON.version} activated from ${ext.extensionPath}`);
}

module.exports = { run };
