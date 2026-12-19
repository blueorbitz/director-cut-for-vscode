import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../bundle-scene.mjs";
import { readPng, lumaSpread, alphaAt, lumaAt } from "./helpers/png.mjs";

const EXAMPLES = new URL("../../skills/scene-builder/examples/", import.meta.url);
const PROPS = {
  id: "ex", title: "Example", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 300, audio: "", cues: [],
};

async function still(name, frame) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-ex-"));
  fs.copyFileSync(new URL(`${name}.tsx.txt`, EXAMPLES), path.join(dir, "Scene.tsx"));
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(PROPS));
  const res = await run(dir, { still: true, frame });
  if (!res.ok && /browser|chrom/i.test(JSON.stringify(res))) return null;
  assert.equal(res.ok, true, JSON.stringify(res));
  return readPng(res.still);
}

// pixels that differ clearly between two stills of the same size
function changed(a, b) {
  let n = 0;
  for (let y = 0; y < a.height; y += 2) for (let x = 0; x < a.width; x += 2) if (Math.abs(lumaAt(a, x, y) - lumaAt(b, x, y)) > 25) n++;
  return n;
}

for (const name of ["faux-table", "faux-form", "faux-dashboard"]) {
  test(`${name}: type-checks, paints every pixel, and changes between 0.7 s and 6.3 s`, { timeout: 600000 }, async (t) => {
    const early = await still(name, 21);
    if (!early) return t.skip("Remotion browser missing");
    const late = await still(name, 190);
    assert.ok(lumaSpread(early) > 10 && lumaSpread(late) > 10, "blank frame");
    for (const png of [early, late]) for (const [x, y] of [[0, 0], [1919, 0], [0, 1079], [1919, 1079]]) assert.equal(alphaAt(png, x, y), 255);
    assert.ok(changed(early, late) > 5000, `only ${changed(early, late)} sampled pixels differ`);
    // The window fills most of the frame: its content is not squeezed into a corner.
    let leftEdge = -1;
    for (let x = 0; x < 960 && leftEdge < 0; x++) if (lumaAt(late, x, 540) < 250) leftEdge = x;
    assert.ok(leftEdge >= 0 && leftEdge < 200, `window left edge at ${leftEdge}`);
  });
}
