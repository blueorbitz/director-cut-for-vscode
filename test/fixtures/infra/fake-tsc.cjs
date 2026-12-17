// Mimics tsc: node tsc -p <tsconfig> --noEmit --pretty false. Prints diagnostics chosen by FAKE_MODE.
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('-p') + 1], 'utf8'));
const scene = cfg.files[0];
const mode = process.env.FAKE_MODE || 'clean';
if (mode === 'clean') process.exit(0);
if (mode === 'errors') {
  console.log(`${scene}(3,7): error TS2322: Type 'string' is not assignable to type 'number'.`);
  console.log("  The expected type comes from property 'x'.");
  console.log(`${cfg.compilerOptions.paths['@dc/kit'][0]}(1,1): error TS9999: kit problem`);
  console.log(`${scene}(9,1): error TS2304: Cannot find name 'foo'.`);
  console.log('Found 3 errors.');
  process.exit(2);
}
if (mode === 'config') {
  console.log(JSON.stringify(cfg));
  process.exit(0);
}
console.error('tsc exploded');
process.exit(1);
