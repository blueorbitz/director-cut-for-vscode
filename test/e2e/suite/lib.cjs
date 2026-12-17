// Helpers for the end-to-end tests. They run inside the extension host and drive the product like a user:
// VS Code commands, the real quick pick (keys sent by the launcher through Playwright) and the webview messages.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { activated, waitFor } = require('../../integration/suite/helpers.cjs');

const ws = () => process.env.DC_TEST_WORKSPACE;
const jobsRoot = () => path.join(ws(), '.director-cut', 'jobs');
const fixtureUrl = () => process.env.DC_E2E_FIXTURE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A line in <ctl>/progress.log; the launcher prints it as it comes, so a stuck step is easy to see. */
function log(msg) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
  console.log(line);
  if (process.env.DC_E2E_CTL) fs.appendFileSync(path.join(process.env.DC_E2E_CTL, 'progress.log'), line + '\n');
}

let ctlSeq = 0;
/** Asks the launcher (outside VS Code) to do something real: a screenshot, keys in the quick pick, a click. */
async function ctl(req, ms = 60000) {
  const dir = process.env.DC_E2E_CTL;
  if (!dir) return { ok: false, skipped: true };
  const n = `${Date.now()}-${++ctlSeq}`;
  fs.writeFileSync(path.join(dir, `req-${n}.json.tmp`), JSON.stringify(req));
  fs.renameSync(path.join(dir, `req-${n}.json.tmp`), path.join(dir, `req-${n}.json`));
  const ack = path.join(dir, `ack-${n}.json`);
  log(`launcher: ${req.op} ${req.name || req.text || req.selector || ''}`);
  const res = await waitFor(() => (fs.existsSync(ack) ? JSON.parse(fs.readFileSync(ack, 'utf8')) : undefined), `launcher answer to ${req.op}`, ms);
  if (!res.ok) throw new Error(`launcher could not ${req.op}: ${res.error}`);
  return res;
}

/** A real screenshot of the VS Code window (skipped when DC_E2E_SHOTS=0). */
async function shot(name, settleMs) {
  if (process.env.DC_E2E_SHOTS === '0') return;
  const theme = vscode.workspace.getConfiguration('workbench').get('colorTheme');
  const tag = /Light/i.test(theme) ? 'light' : /High Contrast/i.test(theme) ? 'hc' : 'dark';
  await ctl({ op: 'shot', name: `${name}.${tag}`, settleMs });
}

async function setTheme(kind) {
  const names = { light: 'Default Light Modern', dark: 'Default Dark Modern', hc: 'Default High Contrast' };
  await vscode.workspace.getConfiguration('workbench').update('colorTheme', names[kind], vscode.ConfigurationTarget.Global);
  await waitFor(() => vscode.workspace.getConfiguration('workbench').get('colorTheme') === names[kind], `theme ${kind}`);
}

/** Selects the scripted crew (or another fake model) as the model of the product. */
async function useModel(id = 'script') {
  const { api } = await activated();
  const client = api.models();
  const m = await waitFor(async () => (await client.list()).find((x) => x.vendor === 'dc-fake' && x.id === id), `model ${id}`, 30000);
  await api.modelState.set(m);
  return m;
}

const stateFile = (jobId) => path.join(jobsRoot(), jobId, 'state.json');
const readState = (jobId) => JSON.parse(fs.readFileSync(stateFile(jobId), 'utf8'));
const jobIds = () => (fs.existsSync(jobsRoot()) ? fs.readdirSync(jobsRoot()).filter((d) => fs.existsSync(stateFile(d))) : []);
const sceneRoot = (jobId, sceneId) => path.join(jobsRoot(), jobId, 'scenes', sceneId);
const versionDir = (jobId, sceneId, v) => path.join(sceneRoot(jobId, sceneId), `v${v}`);
const outDir = (jobId) => path.join(jobsRoot(), jobId, 'out');

function tryState(jobId) {
  try {
    return readState(jobId);
  } catch {
    return undefined;
  }
}

async function waitState(jobId, pred, what, ms = 120000) {
  let last = '';
  return waitFor(() => {
    const s = tryState(jobId);
    const now = s ? `status ${s.status}; ` + Object.entries(s.scenes).map(([k, v]) => `${k}:${v.status}${v.error ? ' (' + v.error + ')' : ''}`).join(' ') : '';
    if (now && now !== last) log((last = now));
    return s && pred(s) ? s : undefined;
  }, `${what} (job ${jobId})`, ms).catch((err) => {
    const s = tryState(jobId);
    throw new Error(`${err.message}\nState now: ${s ? JSON.stringify({ status: s.status, error: s.error, scenes: s.scenes }) : 'unreadable'}`);
  });
}

/**
 * Creates a job the way a user does: the command "Make Demo of This Folder", the real quick pick "Full form", then the Brief
 * form (saveBrief) and Start (startUnderstanding). `variant` is a marker in the brief that the scripted director reads.
 */
async function createJob({ variant = 'main', title = 'Show the fixture shop', start = true, modelId = 'script' } = {}) {
  const { api } = await activated();
  await useModel(modelId);
  log(`createJob ${variant}: model ${modelId}`);
  const before = new Set(jobIds());
  const done = vscode.commands.executeCommand('directorsCut.newVideoFromProject');
  await ctl({ op: 'quickpick', title: 'New video', text: 'Full form' });
  await ctl({ op: 'quickpick', title: 'New video: title', text: title, clear: true });
  await done;
  log('createJob: command finished');
  const jobId = await waitFor(() => jobIds().find((j) => !before.has(j)), 'the new job folder');
  await waitFor(async () => (await api.dumpWebview(jobId)).text.includes('What should the video show?'), 'the Brief form in the panel', 30000);
  log(`createJob: job ${jobId}, brief form shown`);
  const brief = readState(jobId).brief;
  brief.text = `${title}. Show the cart and the checkout. #variant:${variant}`;
  assert.ok(await api.viewMessage(jobId, { t: 'saveBrief', brief }), 'saveBrief was accepted');
  if (start) assert.ok(await api.viewMessage(jobId, { t: 'startUnderstanding' }), 'startUnderstanding was accepted');
  return jobId;
}

/** Brings a job to storyboard_review and confirms it. Returns the state once it is building. */
async function confirmJob(jobId) {
  const { api } = await activated();
  await waitState(jobId, (s) => s.status === 'storyboard_review', 'the storyboard to appear', 180000);
  assert.ok(await api.viewMessage(jobId, { t: 'confirm' }), 'confirm was accepted');
  return waitState(jobId, (s) => ['building', 'scenes_review'].includes(s.status), 'the build to start');
}

const sceneIds = (s) => Object.keys(s.scenes);
const allIn = (s, status) => sceneIds(s).length > 0 && sceneIds(s).every((id) => s.scenes[id].status === status || (status === 'ready' && s.scenes[id].status === 'accepted'));

function lmLog() {
  const f = process.env.DC_LM_LOG;
  if (!f || !fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Lists every file under a folder (absolute paths). */
function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

module.exports = { log, assert, fs, path, vscode, activated, waitFor, sleep, ws, jobsRoot, fixtureUrl, ctl, shot, setTheme, useModel, readState, tryState, jobIds, sceneRoot, versionDir, outDir, waitState, createJob, confirmJob, sceneIds, allIn, lmLog, walk };
