import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { NO_FFMPEG, ensureBundle, hasFfmpeg, stillOf } from "./helpers/env.mjs";
import { lumaSpread, alphaAt, lumaAt } from "./helpers/png.mjs";

ensureBundle();

const EXAMPLES = new URL("../../skills/scene-builder/examples/", import.meta.url);
const PROPS = {
  id: "ex", title: "Example", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 300, audio: "", cues: [],
};

const read = (f) => fs.readFileSync(new URL(f, EXAMPLES), "utf8");

async function still(name, frame) {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  return (await stillOf(read(`${name}.html.txt`), PROPS, frame, read(`${name}.js.txt`))).png;
}

// pixels that differ clearly between two stills of the same size
function changed(a, b) {
  let n = 0;
  for (let y = 0; y < a.height; y += 2) for (let x = 0; x < a.width; x += 2) if (Math.abs(lumaAt(a, x, y) - lumaAt(b, x, y)) > 25) n++;
  return n;
}

for (const name of ["faux-table", "faux-form", "faux-dashboard"]) {
  test(`${name}: passes lint, paints every pixel, and changes between 0.7 s and 6.3 s`, { timeout: 600000 }, async () => {
    const early = await still(name, 21);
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
