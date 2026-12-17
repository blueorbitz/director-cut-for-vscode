// npm run test:e2e: the whole product in a real VS Code, with the real Remotion runtime, real Chromium, a real tiny web app
// and a scripted language model. Groups run one after the other, each in its own VS Code process.
//   DC_E2E_GROUPS=main,untrusted   run only these groups     DC_E2E_SHOTS=0   no screenshots
//   DC_E2E_RUNTIME=<folder>        the shared runtime (default <worktree>/.tmp-runtime/shared)
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { ensureSharedRuntime } from '../../scripts/e2e-install-runtime.mjs';
import { startFixtureApp } from './fixture-app/server.mjs';
import { cleanup, makeWorkspace, playwrightFrom, root, runSuite } from './lib/launch.mjs';

const GROUPS = {
  // The whole product once, then the variants that start from a finished or running build.
  main: { files: ['01_main'], theme: 'light' },
  build: { files: ['02_build_variants'], theme: 'dark' },
  login: { files: ['03_login'], theme: 'light', auth: true },
  safety: { files: ['04_safety'], theme: 'light' },
  editor: { files: ['05_editor'], theme: 'light' },
  untrusted: { files: ['06_untrusted'], theme: 'light', trusted: false },
  crash: { files: ['07_kill'], theme: 'light', twoPhase: true }
};

async function bundleExtension() {
  // The integration run builds dist/ with `npm run build`; the e2e run needs the same files.
  if (!existsSync(path.join(root, 'dist', 'extension.js')) || !existsSync(path.join(root, 'dist', 'webview', 'index.js'))) {
    throw new Error('dist/ is missing. Run `npm run build` first (npm run test:e2e does it).');
  }
}

async function main() {
  await bundleExtension();
  const runtimeFolder = await ensureSharedRuntime();
  const playwright = playwrightFrom(runtimeFolder);
  const wanted = (process.env.DC_E2E_GROUPS || Object.keys(GROUPS).join(',')).split(',').filter(Boolean);
  const report = [];
  const app = await startFixtureApp(0);
  console.log(`[e2e] fixture app ${app.url}, runtime ${runtimeFolder}`);
  let failed = 0;
  try {
    for (const name of wanted) {
      const g = GROUPS[name];
      if (!g) throw new Error(`unknown group ${name}`);
      const workspace = makeWorkspace({ fixtureUrl: app.url, runtimeFolder, authEnabled: !!g.auth });
      const userDataDir = mkdtempSync(path.join(tmpdir(), 'dc-e2e-user-'));
      const extensionsDir = mkdtempSync(path.join(tmpdir(), 'dc-e2e-ext-'));
      const lmLog = path.join(workspace, '..', `dc-e2e-lm-${name}-${Date.now()}.jsonl`);
      const phases = g.twoPhase ? ['phase1', 'phase2'] : [''];
      console.log(`\n[e2e] group ${name}: ${g.files.join(', ')}`);
      for (const phase of phases) {
        const res = await runSuite({
          playwright,
          workspace,
          userDataDir,
          extensionsDir,
          files: g.files,
          theme: g.theme,
          trusted: g.trusted !== false,
          label: `${name}${phase ? ' ' + phase : ''}`,
          env: { DC_E2E_FIXTURE: app.url, DC_LM_LOG: lmLog, DC_E2E_PHASE: phase, DC_E2E_RUNTIME: runtimeFolder, DC_E2E_AUTH: g.auth ? '1' : '' }
        });
        let results = [];
        try {
          results = JSON.parse(readFileSync(path.join(res.ctl, 'results.json'), 'utf8'));
        } catch {
          // the host died before it wrote results (the kill test does this on purpose)
        }
        report.push({ group: name, phase, code: res.code, ms: res.ms, results });
        if (res.code !== 0 && !(g.twoPhase && phase === 'phase1')) failed++;
        console.log(`[e2e] group ${name} ${phase}: exit ${res.code} in ${Math.round(res.ms / 1000)} s`);
        if (res.code !== 0) console.log(`[e2e] VS Code log kept at ${path.join(res.ctl, 'vscode.log')}`);
        else cleanup(res.ctl);
      }
      if (report.filter((r) => r.group === name).every((r) => r.code === 0 || (g.twoPhase && r.phase === 'phase1'))) cleanup(workspace, userDataDir, extensionsDir);
      else console.log(`[e2e] workspace kept at ${workspace}`);
    }
  } finally {
    await app.close();
  }
  const out = path.join(root, '.tmp-runtime', 'e2e-report.json');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2));
  for (const r of report) for (const t of r.results) console.log(`  ${t.ok ? 'PASS' : 'FAIL'} ${r.group}/${t.file} > ${t.title} (${t.seconds} s)`);
  console.log(`[e2e] report ${out}`);
  if (failed > 0) process.exit(1);
}

await main();
void esbuild;
void fileURLToPath;
