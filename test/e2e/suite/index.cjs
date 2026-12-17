// Runs inside the extension host. Loads the test files named in DC_E2E_FILES (comma separated, without .test.cjs).
// A file exports { 'test name': fn } or { 'test name': [fn, timeoutMs] }. Results go to <ctl>/results.json.
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_TIMEOUT = 10 * 60_000;
const ctlDir = process.env.DC_E2E_CTL;
const note = (line) => {
  if (ctlDir) fs.appendFileSync(path.join(ctlDir, 'progress.log'), line + '\n');
};
const save = (results) => {
  if (ctlDir) fs.writeFileSync(path.join(ctlDir, 'results.json'), JSON.stringify(results, null, 2));
};

async function run() {
  const names = (process.env.DC_E2E_FILES || '').split(',').filter(Boolean);
  const results = [];
  let failed = 0;
  for (const name of names) {
    const tests = require(path.join(__dirname, `${name}.test.cjs`));
    for (const [title, entry] of Object.entries(tests)) {
      const [fn, timeout] = Array.isArray(entry) ? entry : [entry, DEFAULT_TIMEOUT];
      const t0 = Date.now();
      let timer;
      try {
        await Promise.race([fn(), new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(`test timed out after ${Math.round(timeout / 1000)} s`)), timeout)))]);
        results.push({ file: name, title, ok: true, seconds: Math.round((Date.now() - t0) / 100) / 10 });
        note(`PASS ${name} > ${title}`);
        save(results);
        console.log(`  PASS ${name} > ${title} (${Math.round((Date.now() - t0) / 1000)} s)`);
      } catch (err) {
        failed++;
        const msg = err && err.stack ? err.stack : String(err);
        results.push({ file: name, title, ok: false, seconds: Math.round((Date.now() - t0) / 100) / 10, error: msg.slice(0, 4000) });
        note(`FAIL ${name} > ${title}\n${msg.slice(0, 3000)}`);
        save(results);
        console.error(`  FAIL ${name} > ${title}\n    ${msg}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }
  save(results);
  console.log(`E2E: ${results.length - failed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`${failed} e2e test(s) failed`);
}

module.exports = { run };
