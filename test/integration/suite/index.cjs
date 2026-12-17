// Minimal runner: loads every *.test.cjs in this folder. No mocha; plain assert.
// Each test file exports an object { name: async fn }.
const fs = require('node:fs');
const path = require('node:path');

async function run() {
  const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.cjs'))
    // DC_INT_ONLY=04_seams runs only the files whose name contains it.
    .filter((f) => !process.env.DC_INT_ONLY || f.includes(process.env.DC_INT_ONLY))
    .sort();
  let failed = 0;
  let passed = 0;
  for (const file of files) {
    const tests = require(path.join(__dirname, file));
    for (const [name, fn] of Object.entries(tests)) {
      try {
        // A test that waits on a dialog would hang the run. Fail it instead.
        let timer;
        await Promise.race([fn(), new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('test timed out after 60 s')), 60000)))]).finally(() => clearTimeout(timer));
        passed++;
        console.log(`  PASS ${file} > ${name}`);
      } catch (err) {
        failed++;
        console.error(`  FAIL ${file} > ${name}\n    ${err && err.stack ? err.stack : err}`);
      }
    }
  }
  console.log(`Integration: ${passed} passed, ${failed} failed`);
  if (failed > 0) throw new Error(`${failed} integration test(s) failed`);
}

module.exports = { run };
