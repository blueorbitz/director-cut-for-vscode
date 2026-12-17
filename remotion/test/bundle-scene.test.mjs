import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../bundle-scene.mjs";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

function copy(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-scene-"));
  for (const f of fs.readdirSync(path.join(FIX, name))) {
    if (f === "Scene.tsx" || f === "props.json") fs.copyFileSync(path.join(FIX, name, f), path.join(dir, f));
  }
  return dir;
}

test("good scene type-checks and bundles", async () => {
  const dir = copy("good");
  const res = await run(dir, { still: false });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(fs.statSync(res.bundle).size > 1000);
  const src = fs.readFileSync(res.bundle, "utf8");
  assert.match(src, /export\s*\{[^}]*\bmount\b/);
});

test("broken scene reports a type error with a line", async () => {
  const res = await run(copy("bad"), { still: false });
  assert.equal(res.ok, false);
  assert.equal(res.stage, "typecheck");
  assert.ok(res.errors[0].line > 0);
  assert.match(res.errors[0].message, /not assignable/);
});

test("missing Scene.tsx is an input error", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-scene-"));
  const res = await run(dir, { still: false });
  assert.equal(res.stage, "input");
});

test("bad props.json is an input error", async () => {
  const dir = copy("good");
  fs.writeFileSync(path.join(dir, "props.json"), "{ nope");
  const res = await run(dir, { still: false });
  assert.equal(res.stage, "input");
});

test("props without fps are refused", async () => {
  const dir = copy("good");
  const p = JSON.parse(fs.readFileSync(path.join(dir, "props.json"), "utf8"));
  delete p.fps;
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(p));
  const res = await run(dir, { still: false });
  assert.equal(res.stage, "input");
  assert.match(res.errors[0].message, /fps/);
});

test("good scene renders a still", { timeout: 180000 }, async (t) => {
  const dir = copy("good");
  const res = await run(dir, { still: true });
  if (!res.ok && /browser|chrom/i.test(JSON.stringify(res))) return t.skip("Remotion browser missing");
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(fs.statSync(res.still).size > 1000);
});