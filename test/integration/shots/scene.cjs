// Screenshot scene, run as extensionTestsPath by test/integration/shots/run.mjs. Puts the UI into each state,
// writes <dir>/stage-<name>, then waits for <dir>/ack-<name> from the Playwright driver before moving on.
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { activated, newFake } = require('../suite/helpers.cjs');

const dir = process.env.DC_SHOT_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function stage(name) {
  await sleep(1500);
  fs.writeFileSync(path.join(dir, `stage-${name}`), '');
  const ack = path.join(dir, `ack-${name}`);
  for (let i = 0; i < 600 && !fs.existsSync(ack); i++) await sleep(100);
}

async function run() {
  const { api } = await activated();
  const ws = process.env.DC_TEST_WORKSPACE;
  const fake = newFake();
  fake.root = path.join(ws, '.director-cut', 'jobs');
  fake.addJob({ id: 'checkout', title: 'Checkout flow demo', status: 'scenes_review', storyboardVersion: 3 });
  fake.addJob({ id: 'onboarding', title: 'Onboarding tour', status: 'building', interrupted: true });
  fake.addJob({ id: 'release', title: 'Release 2.0 highlights', status: 'done' });
  const sbFile = path.join(fake.root, 'checkout', 'storyboard.json');
  fs.mkdirSync(path.dirname(sbFile), { recursive: true });
  fs.writeFileSync(sbFile, JSON.stringify({ version: 3, by: 'crew', at: '2026-01-01T00:00:00.000Z', summary: 'Tighter intro', scenes: fake.jobs.get('checkout').scenes }, null, 2) + '\n');
  api.setService(fake);

  await vscode.commands.executeCommand('workbench.view.extension.directorscut');
  await api.revealJob('checkout');
  await stage('tree');

  await vscode.commands.executeCommand('directorsCut.openJob', 'checkout');
  await stage('panel');

  await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(sbFile), 'directorscut.storyboard');
  await stage('storyboard');
}

module.exports = { run };
