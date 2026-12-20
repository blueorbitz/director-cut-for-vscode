const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { activated, waitFor } = require('./helpers.cjs');

const ws = () => process.env.DC_TEST_WORKSPACE;
const yaml = () => vscode.Uri.file(path.join(ws(), 'director-cut.yaml'));

module.exports = {
  async 'activation survives a bad config and says why'() {
    const { api } = await activated();
    await waitFor(() => api.reason(), 'a start-up reason');
    assert.match(api.reason(), /director-cut\.yaml has errors/);
  },

  async 'bad director-cut.yaml shows diagnostics with line and column'() {
    await activated();
    const diags = await waitFor(() => {
      const d = vscode.languages.getDiagnostics(yaml());
      return d.length >= 2 ? d : undefined;
    }, 'config diagnostics');
    const error = diags.find((d) => d.severity === vscode.DiagnosticSeverity.Error);
    const warning = diags.find((d) => d.severity === vscode.DiagnosticSeverity.Warning);
    assert.ok(error && warning, JSON.stringify(diags));
    assert.strictEqual(error.range.start.line, 2);
    assert.strictEqual(error.source, "Director's Cut");
    assert.strictEqual(warning.range.start.line, 3);
    assert.strictEqual(warning.range.start.character, 0);
  },

  async 'commands that need the service explain the problem instead of crashing'() {
    await activated();
    // Must resolve: the error is shown as a notification, not thrown.
    await vscode.commands.executeCommand('directorsCut.newVideo');
    await vscode.commands.executeCommand('directorsCut.refresh');
  },

  async 'fixing the config clears diagnostics and still makes no data folder until a job starts (scene-polish M8)'() {
    const { api } = await activated();
    // Edit and save in the editor, as a user would. (The file watcher also reloads on outside edits, but file
    // events are not reliable for temp folders in the test VS Code, so the test does not depend on them.)
    const doc = await vscode.workspace.openTextDocument(yaml());
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), 'folder: .director-cut\ndefaults:\n  lengthSeconds: 45\n');
    assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
    // Live diagnostics follow the unsaved text.
    await waitFor(() => vscode.languages.getDiagnostics(yaml()).length === 0, 'diagnostics to clear while typing');
    assert.strictEqual(await doc.save(), true);
    // With the infra and app stubs the stack cannot start. Either way, activation did not crash.
    await waitFor(() => api.reason() === undefined || !/director-cut\.yaml has errors/.test(api.reason()), 'a new start-up result');
    // A project that never started a video keeps no .director-cut folder, even after activation and a config reload.
    assert.strictEqual(fs.existsSync(path.join(ws(), '.director-cut')), false, 'the data folder was made before any job');
    await vscode.commands.executeCommand('directorsCut.showLog');
  },

  async 'Create Config does not overwrite an existing file'() {
    await activated();
    const before = fs.readFileSync(path.join(ws(), 'director-cut.yaml'), 'utf8');
    await vscode.commands.executeCommand('directorsCut.createConfig');
    assert.strictEqual(fs.readFileSync(path.join(ws(), 'director-cut.yaml'), 'utf8'), before);
  }
};
