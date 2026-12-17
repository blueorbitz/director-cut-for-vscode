const assert = require('node:assert');
const vscode = require('vscode');

const EXT_ID = 'pakwai.director-cut';

/** Activates the extension and returns its Test-mode API. */
async function activated() {
  const ext = vscode.extensions.getExtension(EXT_ID);
  assert.ok(ext, `extension ${EXT_ID} not found`);
  const exports = ext.isActive ? ext.exports : await ext.activate();
  assert.ok(exports && exports.test, 'activate() returned no test API (is the extension running in Test mode?)');
  return { ext, api: exports.test };
}

async function waitFor(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out after ${ms} ms waiting for ${what}. Last value: ${last && last.stack ? last.stack : JSON.stringify(last)}`);
}

function newFake() {
  const { FakeJobService } = require(process.env.DC_TEST_FAKE_SERVICE);
  return new FakeJobService();
}

async function fakeModel(id) {
  const models = await vscode.lm.selectChatModels({ vendor: 'dc-fake' });
  const m = models.find((x) => x.id === id);
  assert.ok(m, `fake model ${id} not visible. Visible: ${models.map((x) => x.id).join(', ')}`);
  return m;
}

module.exports = { activated, waitFor, newFake, fakeModel, EXT_ID };
