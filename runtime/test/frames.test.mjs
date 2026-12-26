import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { NO_FFMPEG, RUNTIME, ensureBundle, hasFfmpeg } from "./helpers/env.mjs";

ensureBundle();

const EXAMPLES = path.join(RUNTIME, "..", "skills", "scene-builder", "examples");
const PROPS = {
  id: "ex", title: "Example", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 270, audio: "", cues: [],
};

test("--frames renders PNGs, a JPEG on request, and a probe with the text, the window and the live marks", { timeout: 600000 }, () => {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-frames-"));
  fs.copyFileSync(path.join(EXAMPLES, "faux-table.html.txt"), path.join(dir, "scene.html"));
  fs.copyFileSync(path.join(EXAMPLES, "faux-table.js.txt"), path.join(dir, "scene.js"));
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(PROPS));
  const res = spawnSync(process.execPath, [path.join(RUNTIME, "check-scene.mjs"), dir, "--frames", "15,100:j,190"], { encoding: "utf8", cwd: RUNTIME, env: { ...process.env } });
  const line = res.stdout.trim().split("\n").pop() ?? "";
  const out = JSON.parse(line);
  assert.equal(out.ok, true, line);
  assert.deepEqual(out.frames.map((f) => f.frame), [15, 100, 190]);
  for (const f of out.frames) assert.ok(fs.statSync(f.png).size > 1000, "png " + f.frame);
  assert.ok(out.frames[1].jpg && fs.statSync(out.frames[1].jpg).size > 1000, "jpeg on the frame that asked");
  assert.equal(out.frames[0].jpg, undefined);
  const [early, mid, late] = out.frames.map((f) => f.probe);
  assert.ok(early && mid && late, "a probe for every frame");
  assert.deepEqual(early.size, { w: 1920, h: 1080 });
  // 0.5 s: the skeleton shows and the caret is on screen, no rows yet
  assert.ok(early.marks.skeleton > 0, "skeleton at 0.5 s");
  assert.ok(early.texts.some((x) => x.t === "Projects"), "sidebar text");
  assert.ok(!early.texts.some((x) => x.t === "billing-service"), "no rows while loading");
  // 6.3 s: the toast is up, the rows are in, the cursor is known
  assert.ok(late.marks.toast > 0, "toast at 6.3 s");
  assert.ok(late.texts.some((x) => x.t === "billing-service"), "the filtered row");
  assert.ok(late.cursor && late.cursor.x > 0, "cursor");
  // the window fills 86% of the width and the sizes are in frame pixels (19px at scale 1.29 is 24.5)
  assert.ok(Math.abs(late.window.w - 1651) < 4, `window ${late.window.w}`);
  assert.ok(late.texts.some((x) => Math.abs(x.fs - 24.5) < 0.3), "text size in frame pixels");
  assert.ok(mid.texts.length > 5);
});
