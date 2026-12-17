// Minimal runner: loads every *.test.cjs in this folder. No mocha; plain assert.
// Each test file exports an object { name: async fn }.
const fs = require('node:fs');
const path = require('node:path');

async function run() {
  const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.cjs')).sort();
  let failed = 0;
  let passed = 0;
  for (const file of files) {
    const tests = require(path.join(__dirname, file));
    for (const [name, fn] of Object.entries(tests)) {
      try {
        await fn();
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
