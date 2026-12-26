// Launcher helpers for the end-to-end run: workspace, VS Code through Playwright _electron, and the control channel
// the tests running inside the extension host use to ask for real screenshots and real key presses.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const fakeLm = path.join(root, 'test', 'integration', 'fixtures', 'fake-lm');
export const screensDir = path.join(root, 'test', 'e2e', 'screens');

export const THEMES = { light: 'Default Light Modern', dark: 'Default Dark Modern', hc: 'Default High Contrast' };

/** A fresh project folder with a git repo, a director-cut.yaml that points at the shared runtime and the fixture app. */
export function makeWorkspace({ fixtureUrl, runtimeFolder, authEnabled = false }) {
  const ws = mkdtempSync(path.join(tmpdir(), 'dc-e2e-ws-'));
  mkdirSync(path.join(ws, 'src'));
  writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'fixture-shop', version: '1.0.0', description: 'A tiny shop with a cart, a checkout and a login.', scripts: { start: 'node server.js' } }, null, 2));
  writeFileSync(path.join(ws, 'README.md'), '# Fixture Shop\n\nA tiny shop. Pages: / (home), /cart, /checkout, /login and /dashboard (needs a login).\n\n## Features\n- Add an item to the cart\n- Check out\n- A protected dashboard\n');
  writeFileSync(path.join(ws, 'src', 'index.js'), "// the shop lives in test/e2e/fixture-app\nmodule.exports = {};\n");
  const yaml = [
    'folder: .director-cut',
    'defaults:',
    '  lengthSeconds: 30',
    '  look: real',
    'run:',
    '  mode: url',
    `  url: ${fixtureUrl}`,
    'auth:',
    `  enabled: ${authEnabled ? 'true' : 'false'}`,
    ...(authEnabled ? [`  site: ${fixtureUrl}/login`] : []),
    'voice:',
    '  provider: none',
    'runtime:',
    `  folder: ${JSON.stringify(runtimeFolder)}`,
    ''
  ].join('\n');
  writeFileSync(path.join(ws, 'director-cut.yaml'), yaml);
  const git = (...a) => execFileSync('git', a, { cwd: ws, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 'e2e@example.com');
  git('config', 'user.name', 'e2e');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture project');
  return ws;
}

export async function vscodeExecutable() {
  if (process.env.DC_VSCODE_PATH) return process.env.DC_VSCODE_PATH;
  return downloadAndUnzipVSCode({ version: 'stable', cachePath: path.join(root, '.vscode-test') });
}

/** Playwright from the shared runtime (the product's own Playwright, so no extra dependency). */
export function playwrightFrom(runtimeFolder) {
  return createRequire(path.join(runtimeFolder, 'package.json'))('playwright');
}

export function writeUserSettings(userDataDir, settings) {
  const dir = path.join(userDataDir, 'User');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings, null, 2));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts VS Code with the extension under development and runs the test suite inside it (--extensionTestsPath).
 * Resolves with { code, log }. While it runs, serves the control channel in `ctl`.
 */
export async function runSuite({ playwright, workspace, userDataDir, extensionsDir, files, env = {}, trusted = false, theme = 'light', label, timeoutMs = Number(process.env.DC_E2E_GROUP_TIMEOUT_MS || 40 * 60_000), extraArgs = [] }) {
  const ctl = mkdtempSync(path.join(tmpdir(), 'dc-e2e-ctl-'));
  writeUserSettings(userDataDir, {
    'workbench.colorTheme': THEMES[theme],
    'workbench.startupEditor': 'none',
    'workbench.tips.enabled': false,
    'workbench.welcomePage.walkthroughs.openOnInstall': false,
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
    'window.restoreWindows': 'none',
    'window.zoomLevel': 0,
    'chat.commandCenter.enabled': false,
    'security.workspace.trust.enabled': !trusted ? true : false,
    'security.workspace.trust.startupPrompt': 'never',
    'security.workspace.trust.banner': 'never',
    'git.openRepositoryInParentFolders': 'never',
    'git.autorefresh': false
  });
  const exe = await vscodeExecutable();
  const args = [
    workspace,
    '--extensionDevelopmentPath=' + root,
    '--extensionDevelopmentPath=' + fakeLm,
    '--extensionTestsPath=' + path.join(root, 'test', 'e2e', 'suite', 'index.cjs'),
    '--disable-extensions',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-gpu-sandbox',
    `--user-data-dir=${userDataDir}`,
    `--extensions-dir=${extensionsDir}`,
    ...(trusted ? ['--disable-workspace-trust'] : []),
    ...extraArgs
  ];
  const testEnv = { ...process.env, DC_TEST: '1', DC_E2E_CTL: ctl, DC_E2E_FILES: files.join(','), DC_TEST_WORKSPACE: workspace, ...env };
  delete testEnv.ELECTRON_RUN_AS_NODE;
  const app = await playwright._electron.launch({ executablePath: exe, args, env: testEnv, timeout: 120_000 });
  const proc = app.process();
  let exited = false;
  let exitCode = null;
  proc.once('exit', (c) => {
    exited = true;
    exitCode = c;
  });
  // VS Code's own output is noisy (agent host, GPU). Keep it in a file; DC_E2E_VERBOSE=1 prints it too.
  const hostLog = path.join(ctl, 'vscode.log');
  const keep = (d) => {
    try {
      writeFileSync(hostLog, d, { flag: 'a' });
    } catch {
      // ignore
    }
    if (process.env.DC_E2E_VERBOSE === '1') process.stdout.write(d);
  };
  proc.stdout?.on('data', keep);
  proc.stderr?.on('data', keep);
  let win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded').catch(() => undefined);
  const setSize = async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setSize(1440, 900))).catch(() => undefined);
  };
  await setSize();

  const currentWindow = () => app.windows().find((w) => !w.isClosed()) ?? win;
  const handled = new Set();
  const serve = async () => {
    for (const f of existsSync(ctl) ? readdirSync(ctl) : []) {
      // req-*.json.tmp is a request still being written (the suite writes it atomically): wait for its rename.
      if (!f.startsWith('req-') || !f.endsWith('.json') || handled.has(f)) continue;
      handled.add(f);
      const req = JSON.parse(readFileSync(path.join(ctl, f), 'utf8'));
      const ack = path.join(ctl, f.replace('req-', 'ack-'));
      try {
        win = currentWindow();
        if (req.op === 'shot') {
          mkdirSync(screensDir, { recursive: true });
          await setSize();
          await sleep(req.settleMs ?? 600);
          const file = path.join(screensDir, `${req.name}.png`);
          await win.screenshot({ path: file });
          writeFileSync(ack, JSON.stringify({ ok: true, file }));
        } else if (req.op === 'quickpick') {
          const box = win.locator('.quick-input-widget');
          await box.waitFor({ state: 'visible', timeout: req.timeoutMs ?? 30_000 });
          // Waits for the box to show the wanted title (a quick pick that follows another one replaces it in place).
          if (req.title) await win.locator('.quick-input-widget .quick-input-title', { hasText: req.title }).waitFor({ state: 'visible', timeout: req.timeoutMs ?? 30_000 });
          if (req.text) {
            if (req.clear) await win.keyboard.press('Control+A');
            await win.keyboard.type(req.text, { delay: 20 });
          }
          await sleep(300);
          await win.keyboard.press('Enter');
          writeFileSync(ack, JSON.stringify({ ok: true }));
        } else if (req.op === 'click') {
          await win.locator(req.selector).first().click({ timeout: req.timeoutMs ?? 30_000 });
          writeFileSync(ack, JSON.stringify({ ok: true }));
        } else {
          writeFileSync(ack, JSON.stringify({ ok: false, error: `unknown op ${req.op}` }));
        }
      } catch (err) {
        writeFileSync(ack, JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err).slice(0, 500) }));
      }
    }
  };
  let printed = 0;
  const progress = () => {
    const f = path.join(ctl, 'progress.log');
    if (!existsSync(f)) return;
    const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
    for (const l of lines.slice(printed)) console.log(`[e2e:${label}] ${l}`);
    printed = lines.length;
  };
  const t0 = Date.now();
  while (!exited && Date.now() - t0 < timeoutMs) {
    await serve();
    progress();
    await sleep(150);
  }
  progress();
  if (!exited) {
    console.error(`[e2e] ${label}: timed out after ${Math.round(timeoutMs / 1000)} s, closing VS Code`);
    await app.close().catch(() => undefined);
    exitCode = 124;
  } else {
    await app.close().catch(() => undefined);
  }
  return { code: exitCode ?? 1, ms: Date.now() - t0, ctl };
}

export function cleanup(...dirs) {
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}

export { cpSync };
