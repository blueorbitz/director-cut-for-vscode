// Integration seams between the host, the service and the real webview app (dist/webview/index.js).
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { activated, waitFor, newFake } = require('./helpers.cjs');

const ws = () => process.env.DC_TEST_WORKSPACE;
const jobsRoot = () => path.join(ws(), '.director-cut', 'jobs');

let fake;
async function withFake() {
  const { ext, api } = await activated();
  if (!fake) {
    fake = newFake();
    fake.root = jobsRoot();
    fake.addJob({ id: 'seam-1', title: 'Seam demo', status: 'scenes_review', step: 'scenes' });
    api.setService(fake);
  }
  return { ext, api };
}

const panelTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => /directorscut\.jobPanel/.test(String(t.input && t.input.viewType)));

module.exports = {
  async "'finished', 'error' and 'warning' reach the open panel as toasts; 'removed' closes it"() {
    const { api } = await withFake();
    fake.addJob({ id: 'seam-del', title: 'To delete', status: 'scenes_review', step: 'scenes' });
    await vscode.commands.executeCommand('directorsCut.openJob', 'seam-del');
    await waitFor(() => api.panelMessages('seam-del').some((m) => m.t === 'state'), 'state for seam-del');
    fake.emit({ jobId: 'seam-del', kind: 'finished', message: 'The final cut is ready.' });
    fake.emit({ jobId: 'seam-del', kind: 'error', message: 'The final cut failed: boom' });
    fake.emit({ jobId: 'seam-del', kind: 'warning', message: 'Scene 1: The piper voice failed. This scene has captions only.' });
    await waitFor(() => {
      const toasts = api.panelMessages('seam-del').filter((m) => m.t === 'toast');
      return toasts.some((m) => m.level === 'info' && /ready/.test(m.text)) && toasts.some((m) => m.level === 'error' && /boom/.test(m.text)) && toasts.some((m) => m.level === 'warn' && /captions only/.test(m.text));
    }, 'finished, error and warning toasts');
    const before = panelTabs().length;
    await fake.deleteJob('seam-del');
    await waitFor(() => panelTabs().length === before - 1, 'the panel of the deleted job to close');
    assert.deepStrictEqual(api.panelMessages('seam-del'), []);
  },


  async 'the real webview app gets the job id and mode: panel shows the Brief form, then the Storyboard rows'() {
    const { ext, api } = await withFake();
    assert.ok(fs.existsSync(path.join(ext.extensionPath, 'dist', 'webview', 'index.js')), 'dist/webview/index.js is built');
    fake.addJob({ id: 'seam-web', title: 'Webview demo', status: 'draft', step: 'brief' });
    await vscode.commands.executeCommand('directorsCut.openJob', 'seam-web');
    const brief = await waitFor(async () => {
      const d = await api.dumpWebview('seam-web');
      return /What should the video show\?/.test(d.text) && /Save brief/.test(d.text) ? d : undefined;
    }, 'the Brief form in the real webview');
    assert.match(brief.html, /aria-label="Steps"/, 'the panel has the step bar');
    assert.doesNotMatch(brief.html, /missing from this install/, 'not the fallback page');

    fake.jobs.get('seam-web').status = 'storyboard_review';
    fake.jobs.get('seam-web').step = 'storyboard';
    await api.pushPanelState('seam-web');
    let lastText = '';
    const sb = await waitFor(async () => {
      const d = await api.dumpWebview('seam-web');
      lastText = `${d.text}\nHTML: ${d.html.slice(0, 1500)}\nErrors: ${d.errors.join('\n')}`;
      return (d.html.match(/class="scene-title"/g) || []).length === 3 ? d : undefined;
    }, 'three storyboard scene rows').catch((err) => {
      throw new Error(`${err.message}\nWebview text: ${lastText.slice(0, 800)}`);
    });
    assert.match(sb.html, /aria-label="Scene 3 title"/);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  },

  async 'the storyboard custom editor runs the real app in storyboard mode: rows, no step bar'() {
    const { api } = await withFake();
    fake.addJob({ id: 'seam-sb', title: 'Editor demo', status: 'storyboard_review', step: 'storyboard' });
    const file = path.join(jobsRoot(), 'seam-sb', 'storyboard.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const sb = { version: 1, by: 'crew', at: '2026-01-01T00:00:00.000Z', summary: 'First draft', scenes: fake.jobs.get('seam-sb').scenes };
    fs.writeFileSync(file, JSON.stringify(sb, null, 2) + '\n');
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(file), 'directorscut.storyboard');
    const d = await waitFor(async () => {
      const x = await api.dumpWebview('seam-sb', 'storyboard');
      return (x.html.match(/class="scene-title"/g) || []).length === 3 ? x : undefined;
    }, 'storyboard rows in the custom editor');
    assert.doesNotMatch(d.html, /aria-label="Steps"/, 'no step bar in storyboard mode');
    assert.doesNotMatch(d.html, /role="tablist"/, 'no Job/Chat tabs in storyboard mode');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  },

  async 'a form save in the storyboard editor keeps url, steps and notes in the document'() {
    const { api } = await withFake();
    const file = path.join(jobsRoot(), 'seam-merge', 'storyboard.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fake.addJob({ id: 'seam-merge', title: 'Merge demo', status: 'storyboard_review', step: 'storyboard' });
    const scenes = fake.jobs.get('seam-merge').scenes.map((s, i) => (i === 0 ? { ...s, url: 'http://localhost:3000/', steps: [{ action: 'click', selector: '#go' }], notes: 'demo account' } : s));
    fs.writeFileSync(file, JSON.stringify({ version: 1, by: 'crew', at: '2026-01-01T00:00:00.000Z', summary: 'x', scenes }, null, 2) + '\n');
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const posted = scenes.map((s) => ({ id: s.id, title: s.id === 's1' ? 'Renamed' : s.title, kind: s.kind, seconds: s.seconds, narration: s.narration }));
    await api.applyScenes(doc, posted);
    const saved = JSON.parse(doc.getText()).scenes[0];
    assert.strictEqual(saved.title, 'Renamed');
    assert.strictEqual(saved.url, 'http://localhost:3000/');
    assert.deepStrictEqual(saved.steps, [{ action: 'click', selector: '#go' }]);
    assert.strictEqual(saved.notes, 'demo account');
    await doc.save();
  },

  async 'selectVersion moves the URIs, compareVersions opens a diff, openSceneFile opens the selected Scene.tsx'() {
    const { api } = await withFake();
    fake.addJob({ id: 'seam-ver', title: 'Versions', status: 'scenes_review', step: 'scenes', sceneVersions: { s1: [1, 2] } });
    for (const v of [1, 2]) {
      const f = fake.sceneFile('seam-ver', 's1', v);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, `export const v = ${v};\n`);
    }
    await vscode.commands.executeCommand('directorsCut.openJob', 'seam-ver');
    await waitFor(() => api.panelMessages('seam-ver').some((m) => m.t === 'state'), 'state for seam-ver');
    assert.ok(await api.viewMessage('seam-ver', { t: 'selectVersion', sceneId: 's1', version: 1 }));
    const st = await waitFor(() => {
      const s = api.panelMessages('seam-ver').filter((m) => m.t === 'state').pop();
      return s && s.job.storyboard.scenes[0].selectedVersion === 1 ? s : undefined;
    }, 'state with selectedVersion 1');
    assert.match(st.job.storyboard.scenes[0].previewUri, /\/v1\/preview\.mp4$/);

    assert.ok(await api.viewMessage('seam-ver', { t: 'compareVersions', sceneId: 's1', a: 1, b: 2 }));
    const diff = await waitFor(() => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      return tab && tab.input instanceof vscode.TabInputTextDiff ? tab.input : undefined;
    }, 'a diff editor');
    assert.match(diff.original.fsPath, /[\\/]v1[\\/]Scene\.tsx$/);
    assert.match(diff.modified.fsPath, /[\\/]v2[\\/]Scene\.tsx$/);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');

    assert.ok(await api.viewMessage('seam-ver', { t: 'openSceneFile', sceneId: 's1' }));
    const ed = await waitFor(() => {
      const e = vscode.window.activeTextEditor;
      return e && /Scene\.tsx$/.test(e.document.uri.fsPath) ? e : undefined;
    }, 'the Scene.tsx editor');
    assert.match(ed.document.uri.fsPath, /[\\/]v1[\\/]Scene\.tsx$/, 'opens the selected version, not the latest');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  },

  async 'scene type errors appear in Problems on Scene.tsx and clear when fixed'() {
    await withFake();
    const file = path.join(jobsRoot(), 'seam-1', 'scenes', 's1', 'failed', 'Scene.tsx');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'export const Scene = () => null;\nconst y: number = "x";\n');
    fake.typeIssues.set('seam-1/s1', [{ file, line: 2, column: 7, message: "Type 'string' is not assignable to type 'number'." }]);
    fake.emit({ jobId: 'seam-1', kind: 'typeIssues', sceneId: 's1' });
    const uri = vscode.Uri.file(file);
    const d = await waitFor(() => {
      const x = vscode.languages.getDiagnostics(uri);
      return x.length ? x : undefined;
    }, 'scene type diagnostics');
    assert.match(d[0].message, /not assignable/);
    assert.strictEqual(d[0].range.start.line, 1);
    assert.strictEqual(d[0].range.start.character, 6);
    fake.typeIssues.set('seam-1/s1', []);
    fake.emit({ jobId: 'seam-1', kind: 'typeIssues', sceneId: 's1' });
    await waitFor(() => vscode.languages.getDiagnostics(uri).length === 0, 'scene diagnostics to clear');
  }
};
