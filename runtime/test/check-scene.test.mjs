import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { RUNTIME, NO_FFMPEG, copyFixture, ensureBundle, hasFfmpeg } from "./helpers/env.mjs";
import { run, runFrames } from "../check-scene.mjs";

ensureBundle();

test("a good scene passes lint and gets a still", async () => {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  const dir = copyFixture("good");
  const stages = () => (fs.existsSync(path.join(RUNTIME, "tmp")) ? fs.readdirSync(path.join(RUNTIME, "tmp")).filter((f) => f.startsWith("stage-")).length : 0);
  const before = stages();
  const res = await run(dir);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.durationInFrames, 90);
  assert.deepEqual(res.warnings, []);
  assert.ok(fs.statSync(res.still).size > 5000);
  assert.equal(stages(), before, "the temp folder is removed");
});

test("a lint error fails with the line in scene.html", async () => {
  const res = await run(copyFixture("bad"), { still: false });
  assert.equal(res.ok, false);
  assert.equal(res.stage, "lint");
  assert.equal(res.errors[0].file, "scene.html");
  assert.equal(res.errors[0].line, 3);
  assert.match(res.errors[0].message, /invalid_inline_script_syntax/);
});

test("a CSS transition in the scene is a warning, not an error", async () => {
  const dir = copyFixture("good", { replace: (s) => s.replace("<dc-card ", '<div style="transition: opacity 1s">x</div>\n  <dc-card ') });
  const res = await run(dir, { still: false });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.warnings[0].line, 2);
  assert.match(res.warnings[0].message, /css_transition_used/);
});

test("a missing scene.html or a bad props.json is an input error", async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "dc-scene-"));
  assert.equal((await run(empty)).stage, "input");
  const dir = copyFixture("good");
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify({ fps: 30, width: 0, height: 720, durationInFrames: 9 }));
  const res = await run(dir);
  assert.equal(res.stage, "input");
  assert.match(res.errors[0].message, /width/);
});

test("--frames gives a PNG, a JPEG and a probe of the text on the page", async () => {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  const dir = copyFixture("good");
  const res = await runFrames(dir, [{ frame: 15 }, { frame: 45, jpeg: true }]);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.frames.length, 2);
  assert.ok(fs.existsSync(res.frames[0].png));
  assert.ok(fs.existsSync(res.frames[1].jpg));
  const texts = res.frames[1].probe.texts.map((t) => t.t);
  assert.ok(texts.includes("Hello there"), texts.join("|"));
  assert.ok(res.frames[1].probe.texts.every((t) => t.fs > 0));
});

test("SIGTERM stops a check with exit 130 and the aborted line", async () => {
  const dir = copyFixture("good");
  const child = spawn(process.execPath, [path.join(RUNTIME, "check-scene.mjs"), dir], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  await new Promise((r) => setTimeout(r, 1500));
  const t0 = Date.now();
  child.kill("SIGTERM");
  const code = await new Promise((r) => child.on("close", (c, sig) => r(c ?? sig)));
  assert.ok(Date.now() - t0 < 6000, "stops within 5 seconds");
  // On Windows kill() ends the process without running handlers; the extension kills the tree there (README).
  if (process.platform !== "win32") {
    assert.equal(code, 130);
    assert.match(out, /"stage":"aborted"/);
  }
});
