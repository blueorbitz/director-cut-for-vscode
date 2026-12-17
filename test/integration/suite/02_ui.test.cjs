const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { activated, waitFor, newFake, fakeModel } = require('./helpers.cjs');

const ws = () => process.env.DC_TEST_WORKSPACE;
const jobsRoot = () => path.join(ws(), '.director-cut', 'jobs');
const storyboardFile = () => path.join(jobsRoot(), 'job-1', 'storyboard.json');

let fake;
async function withFake() {
  const { ext, api } = await activated();
  if (!fake) {
    fake = newFake();
    fake.root = jobsRoot();
    fake.addJob({ id: 'job-1', title: 'Checkout demo', status: 'storyboard_review' });
    const sb = {
      version: 1,
      by: 'crew',
      at: '2026-01-01T00:00:00.000Z',
      summary: 'First draft',
      scenes: fake.jobs.get('job-1').scenes
    };
    fs.mkdirSync(path.dirname(storyboardFile()), { recursive: true });
    fs.writeFileSync(storyboardFile(), JSON.stringify(sb, null, 2) + '\n');
    api.setService(fake);
  }
  return { ext, api };
}

module.exports = {
  async 'all contributed commands are registered'() {
    const { ext } = await activated();
    const declared = ext.packageJSON.contributes.commands.map((c) => c.command);
    assert.ok(declared.length >= 25, `only ${declared.length} commands declared`);
    const all = new Set(await vscode.commands.getCommands(true));
    const missing = declared.filter((c) => !all.has(c));
    assert.deepStrictEqual(missing, []);
  },

  async 'jobs tree shows a job created through the fake service'() {
    const { api } = await withFake();
    const created = await fake.createJob({ title: 'Created live', brief: fake.jobs.get('job-1').brief });
    const roots = await waitFor(async () => {
      const r = await api.treeRoots();
      return r.some((n) => n.jobId === created) ? r : undefined;
    }, 'tree roots');
    const job = roots.find((n) => n.jobId === 'job-1');
    assert.strictEqual(job.label, 'Checkout demo');
    assert.strictEqual(job.description, 'Storyboard ready');
    const steps = await api.treeChildren(job);
    assert.deepStrictEqual(steps.map((s) => s.label), ['Storyboard', 'Scenes', 'Output', 'History']);
    const scenes = await api.treeChildren(steps[1]);
    assert.strictEqual(scenes.length, 3);
    // Leave one open job, so chat resolves it without asking.
    fake.jobs.delete(created);
    fake.emit({ jobId: created, kind: 'removed' });
  },

  async 'tree refreshes on service events and flags interrupted jobs'() {
    const { api } = await withFake();
    fake.jobs.get('job-1').interrupted = true;
    fake.emit({ jobId: 'job-1', kind: 'state' });
    const node = (await api.treeRoots()).find((n) => n.jobId === 'job-1');
    assert.strictEqual(node.icon, 'warning');
    assert.match(node.contextValue, /canResume/);
    fake.jobs.get('job-1').interrupted = false;
  },

  async 'job panel opens and receives a state message'() {
    const { api } = await withFake();
    await vscode.commands.executeCommand('directorsCut.openJob', 'job-1');
    const tab = await waitFor(
      () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => /directorscut\.jobPanel/.test(String(t.input && t.input.viewType))),
      'job panel tab'
    );
    assert.ok(tab);
    // The placeholder page posts {t:'ready'}; the host answers with state and chat.
    const msgs = await waitFor(() => {
      const m = api.panelMessages('job-1');
      return m.some((x) => x.t === 'state') ? m : undefined;
    }, 'a state message');
    const state = msgs.find((x) => x.t === 'state');
    assert.strictEqual(state.job.id, 'job-1');
    assert.strictEqual(state.job.title, 'Checkout demo');
    assert.ok(fake.callsOf('getJobView').length > 0);
  },

  async 'a service event pushes new state to the open panel'() {
    const { api } = await withFake();
    const before = api.panelMessages('job-1').filter((m) => m.t === 'state').length;
    fake.jobs.get('job-1').title = 'Renamed';
    fake.emit({ jobId: 'job-1', kind: 'state', message: 'Renamed it' });
    await waitFor(() => api.panelMessages('job-1').filter((m) => m.t === 'state').length > before, 'another state message');
    assert.ok(api.panelMessages('job-1').some((m) => m.t === 'announce' && m.text === 'Renamed it'));
  },

  async 'storyboard editor opens, an edit marks the document dirty, and undo reverts it'() {
    const { api } = await withFake();
    const uri = vscode.Uri.file(storyboardFile());
    await vscode.commands.executeCommand('vscode.openWith', uri, 'directorscut.storyboard');
    const doc = await waitFor(() => vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath), 'storyboard document');
    const original = doc.getText();
    assert.strictEqual(doc.isDirty, false);
    const scenes = JSON.parse(original).scenes;
    scenes[0].title = 'Edited title';
    await api.applyScenes(doc, scenes);
    assert.strictEqual(doc.isDirty, true);
    assert.match(doc.getText(), /Edited title/);
    // Undo while the storyboard editor is the active editor, as Ctrl+Z would.
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    await vscode.commands.executeCommand('undo');
    await waitFor(() => doc.getText() === original, 'undo to restore the text', 5000);
    assert.strictEqual(doc.isDirty, false);
  },

  async 'an invalid storyboard shows diagnostics'() {
    await withFake();
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(storyboardFile()));
    const original = doc.getText();
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), original.replace('"seconds": 10', '"seconds": "ten"'));
    await vscode.workspace.applyEdit(edit);
    const d = await waitFor(() => {
      const x = vscode.languages.getDiagnostics(doc.uri);
      return x.length ? x : undefined;
    }, 'storyboard diagnostics');
    assert.match(d[0].message, /seconds/);
    await vscode.commands.executeCommand('undo');
    await waitFor(() => vscode.languages.getDiagnostics(doc.uri).length === 0, 'diagnostics to clear');
  },

  async '@director participant is contributed and the chat open command does not throw'() {
    const { ext } = await activated();
    const p = ext.packageJSON.contributes.chatParticipants.find((x) => x.id === 'directorscut.director');
    assert.ok(p);
    assert.deepStrictEqual(p.commands.map((c) => c.name), ['new', 'edit', 'feedback', 'status', 'help']);
    await vscode.commands.executeCommand('workbench.action.chat.open', { query: '@director /status' });
  },

  async '@director /status answers from the job and only offers buttons that open things'() {
    const { api } = await withFake();
    const model = await fakeModel('tools');
    const md = [];
    const buttons = [];
    const stream = { markdown: (v) => md.push(String(v.value || v)), progress: () => {}, button: (b) => buttons.push(b) };
    const token = new vscode.CancellationTokenSource().token;
    fake.calls.length = 0;
    await api.chatHandler({ command: 'status', prompt: '', model, references: [] }, {}, stream, token);
    assert.match(md.join(''), /Checkout demo|Renamed/);
    assert.ok(buttons.length > 0);
    for (const b of buttons) {
      assert.match(b.command, /^directorsCut\.(openJob|resume|newVideo)$/, `unexpected button ${b.command}`);
    }
    const gates = ['confirmStoryboard', 'acceptScene', 'makeFinalCut', 'pause', 'cancel', 'allowThirdParty', 'startBuilding'];
    assert.deepStrictEqual(fake.calls.filter((c) => gates.includes(c.method)), []);
    assert.strictEqual(api.modelState.current.id, 'tools', 'request.model is remembered');
  },

  async '@director free text goes to chatSend with the picked model and streams the reply'() {
    const { api } = await withFake();
    const model = await fakeModel('tools');
    const md = [];
    const stream = { markdown: (v) => md.push(String(v.value || v)), progress: () => {}, button: () => {} };
    fake.calls.length = 0;
    await api.chatHandler({ command: undefined, prompt: 'make scene 2 shorter', model, references: [] }, {}, stream, new vscode.CancellationTokenSource().token);
    const sent = fake.callsOf('chatSend');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].args[1], 'make scene 2 shorter');
    assert.strictEqual(sent[0].args[2].id, 'tools');
    assert.match(md.join(''), /Hello from the fake crew/);
  }
};
