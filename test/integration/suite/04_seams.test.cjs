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

module.exports = {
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
