const assert = require('node:assert');
const vscode = require('vscode');

const EXT_ID = 'pakwai.director-cut';

async function activated() {
  const ext = vscode.extensions.getExtension(EXT_ID);
  assert.ok(ext, `extension ${EXT_ID} not found`);
  if (!ext.isActive) await ext.activate();
  return ext;
}

module.exports = {
  async 'extension activates'() {
    const ext = await activated();
    assert.strictEqual(ext.isActive, true);
  },
  async 'showLog command is registered'() {
    await activated();
    const cmds = await vscode.commands.getCommands(true);
    assert.ok(cmds.includes('directorsCut.showLog'));
    await vscode.commands.executeCommand('directorsCut.showLog');
  }
};
