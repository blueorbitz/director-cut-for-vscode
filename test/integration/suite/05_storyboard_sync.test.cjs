// FIXAPP area A in a real VS Code: the storyboard editor and storyboard.json go through the service (B-1, D-2), the form
// follows the document after Undo (D-3), external edits are picked up (C-12), and a restore while the service is still
// starting opens the editor instead of a permanent error page (D-5).
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { activated, waitFor, newFake } = require('./helpers.cjs');

const ws = () => process.env.DC_TEST_WORKSPACE;
const jobsRoot = () => path.join(ws(), '.director-cut', 'jobs');
const fileOf = (id) => path.join(jobsRoot(), id, 'storyboard.json');

function writeMirror(fake, id) {
  const j = fake.jobs.get(id);
  fs.mkdirSync(path.dirname(fileOf(id)), { recursive: true });
  fs.writeFileSync(fileOf(id), JSON.stringify({ version: j.storyboardVersion, by: 'crew', at: '2026-01-01T00:00:00.000Z', summary: 'First draft', scenes: j.scenes }, null, 2) + '\n');
}

async function freshFake(id) {
  const { api } = await activated();
  const fake = newFake();
  fake.root = jobsRoot();
  fake.addJob({ id, title: `Sync ${id}`, status: 'storyboard_review' });
  writeMirror(fake, id);
  api.setService(fake);
  return { api, fake };
}

async function openEditor(id) {
  const uri = vscode.Uri.file(fileOf(id));
  await vscode.commands.executeCommand('vscode.openWith', uri, 'directorscut.storyboard');
  return waitFor(() => vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath), `document of ${id}`);
}

const titleIn = (doc) => JSON.parse(doc.getText()).scenes[0].title;
const dumpText = async (api, id) => (await api.dumpWebview(id, 'storyboard')).text;

module.exports = {
  async 'the form Save goes through the service: new version, file rewritten from it, document reloaded and clean'() {
    const { api, fake } = await freshFake('sync-1');
    const doc = await openEditor('sync-1');
    await waitFor(async () => (await dumpText(api, 'sync-1')).includes('Scene 1'), 'the form to show the scenes');
    const scenes = JSON.parse(doc.getText()).scenes;
    scenes[0].title = 'Saved through the service';
    assert.strictEqual(await api.editorMessage('sync-1', { t: 'saveStoryboard', scenes }), true);
    await waitFor(() => fake.callsOf('syncStoryboardFile').length > 0 && fake.jobs.get('sync-1').scenes[0].title === 'Saved through the service', 'the service to take the save');
    assert.strictEqual(fake.jobs.get('sync-1').storyboardVersion, 2, 'a new version was made by the service');
    await waitFor(() => JSON.parse(fs.readFileSync(fileOf('sync-1'), 'utf8')).version === 2, 'the file to be rewritten from the store');
    await waitFor(() => JSON.parse(doc.getText()).version === 2 && !doc.isDirty, 'the document to reload the store version and be clean');
    await waitFor(async () => (await dumpText(api, 'sync-1')).includes('Saved through the service'), 'the form to show the saved title');
  },

  async 'Undo after a save changes the form (D-3)'() {
    const { api } = await activated();
    const doc = await openEditor('sync-1');
    const saved = titleIn(doc);
    assert.strictEqual(saved, 'Saved through the service');
    const scenes = JSON.parse(doc.getText()).scenes;
    scenes[0].title = 'Typed after the save';
    await api.applyScenes(doc, scenes);
    assert.strictEqual(doc.isDirty, true);
    await waitFor(async () => (await dumpText(api, 'sync-1')).includes('Typed after the save'), 'the form to show the document edit');
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    await vscode.commands.executeCommand('undo');
    await waitFor(() => titleIn(doc) === saved, 'undo to restore the document text', 5000);
    await waitFor(async () => {
      const t = await dumpText(api, 'sync-1');
      return t.includes(saved) && !t.includes('Typed after the save');
    }, 'the form to follow the undo');
    await vscode.commands.executeCommand('redo');
    await waitFor(async () => (await dumpText(api, 'sync-1')).includes('Typed after the save'), 'the form to follow the redo');
    await vscode.commands.executeCommand('undo');
  },

  async 'Ctrl+S in the plain JSON editor makes a new version through the service (D-2)'() {
    const { fake } = await freshFake('sync-2');
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fileOf('sync-2')));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), doc.getText().replace('Scene 2', 'Renamed in JSON'));
    await vscode.workspace.applyEdit(edit);
    assert.strictEqual(doc.isDirty, true);
    assert.strictEqual(await doc.save(), true);
    await waitFor(() => fake.jobs.get('sync-2').scenes[1].title === 'Renamed in JSON', 'the service to take the JSON save');
    assert.strictEqual(fake.jobs.get('sync-2').storyboardVersion, 2);
    await waitFor(() => JSON.parse(fs.readFileSync(fileOf('sync-2'), 'utf8')).version === 2, 'the file to carry the store version');
  },

  async 'an edit of storyboard.json outside VS Code is picked up by the watcher (C-12)'() {
    const { fake } = await freshFake('sync-3');
    // Give the watcher its first look at the folder, then edit from outside.
    await new Promise((r) => setTimeout(r, 500));
    const raw = JSON.parse(fs.readFileSync(fileOf('sync-3'), 'utf8'));
    raw.scenes[2].narration = 'Changed by a script';
    fs.writeFileSync(fileOf('sync-3'), JSON.stringify(raw, null, 2));
    await waitFor(() => fake.jobs.get('sync-3').scenes[2].narration === 'Changed by a script', 'the watcher to hand the edit to the service', 20000);
    assert.strictEqual(fake.jobs.get('sync-3').storyboardVersion, 2);
  },

  async 'an editor restored while the service is still starting opens when it is ready (D-5)'() {
    const { api } = await activated();
    const fake = newFake();
    fake.root = jobsRoot();
    fake.addJob({ id: 'sync-4', title: 'Late start', status: 'storyboard_review' });
    writeMirror(fake, 'sync-4');
    let ready = false;
    const jobDir = fake.jobDir.bind(fake);
    fake.jobDir = (id) => {
      if (!ready) throw new Error("Director's Cut could not start: it is still starting");
      return jobDir(id);
    };
    api.setService(fake);
    const doc = await openEditor('sync-4');
    assert.ok(doc);
    await new Promise((r) => setTimeout(r, 500));
    await assert.rejects(() => api.dumpWebview('sync-4', 'storyboard'), /No open storyboard/, 'no form yet while the service is starting');
    ready = true;
    fake.emit({ jobId: '', kind: 'created' });
    await waitFor(async () => (await dumpText(api, 'sync-4')).includes('Scene 1'), 'the form to appear once the service runs', 20000);
  }
};
