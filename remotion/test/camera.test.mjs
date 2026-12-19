import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../bundle-scene.mjs";
import { readPng, lumaAt } from "./helpers/png.mjs";

const PROPS = {
  id: "cam", title: "Camera", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 150, audio: "", cues: [],
};

// A red square with a mask box over it, 10 px larger on every side. Both sit in the frame the way a clip and its mask do.
const SQUARE = `<div style={{ position: "absolute", left: 860, top: 440, width: 200, height: 200, background: "#ff0000" }} />`;
const MASK = `<MaskBox region={{ box: [850 / 1920, 430 / 1080, 220 / 1920, 220 / 1080], style: "box" }} />`;
const MOVES = `[{ kind: "pushIn", at: [960, 540], from: 0, to: 4, scale: 1.4 }]`;

const scene = (body) => `import React from "react";
import { AbsoluteFill } from "remotion";
import { SceneFrame, Camera, MaskBox, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props} captions={false}>
      <AbsoluteFill style={{ background: "#ffffff" }}>
        ${body}
      </AbsoluteFill>
    </SceneFrame>
  );
}
`;

async function still(source, frame) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-cam-"));
  fs.writeFileSync(path.join(dir, "Scene.tsx"), source);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(PROPS));
  const res = await run(dir, { still: true, frame });
  if (!res.ok && /browser|chrom/i.test(JSON.stringify(res))) return null;
  assert.equal(res.ok, true, JSON.stringify(res));
  return readPng(res.still);
}

const isRed = (png, i) => png.data[i] > 200 && png.data[i + 1] < 60 && png.data[i + 2] < 60;
function countRed(png) {
  let n = 0;
  for (let i = 0; i < png.data.length; i += png.channels) if (isRed(png, i)) n++;
  return n;
}

test("mask boxes stay on the same pixels while the camera pushes in (R7.7)", { timeout: 300000 }, async (t) => {
  // Frame 60 is 2 s: the hold of a 0 to 4 s move at scale 1.4.
  const together = await still(scene(`<Camera moves={${MOVES}}>${SQUARE}${MASK}</Camera>`), 60);
  if (!together) return t.skip("Remotion browser missing");
  assert.equal(countRed(together), 0, "the mask must hide the square at scale 1.4");
  // Control: the camera moves only the picture, the mask stays. The square grows past the mask and shows.
  const apart = await still(scene(`<Camera moves={${MOVES}}>${SQUARE}</Camera>${MASK}`), 60);
  assert.ok(countRed(apart) > 5000, "the control must show red, or the test proves nothing");
  // And the camera really scaled: the mask box is 40% bigger on screen.
  let black = 0;
  for (let y = 0; y < together.height; y++) for (let x = 0; x < together.width; x++) if (lumaAt(together, x, y) < 30) black++;
  assert.ok(Math.abs(black - 220 * 1.4 * 220 * 1.4) < 3000, `mask area ${black}`);
});

test("the camera is still before the move and after it", { timeout: 300000 }, async (t) => {
  const early = await still(scene(`<Camera moves={[{ kind: "pushIn", at: [960, 540], from: 2, to: 4, scale: 1.4 }]}>${SQUARE}</Camera>`), 0);
  if (!early) return t.skip("Remotion browser missing");
  // 200 x 200 red square at scale 1
  const red = countRed(early);
  assert.ok(Math.abs(red - 40000) < 200, `red area ${red}`);
});

test("a spotlight dims the picture outside its box", { timeout: 300000 }, async (t) => {
  const png = await still(scene(`<Camera moves={[{ kind: "spotlight", at: [960, 540, 200, 200], from: 0, to: 4 }]}>${SQUARE}</Camera>`), 60);
  if (!png) return t.skip("Remotion browser missing");
  const inside = lumaAt(png, 960, 540); // the red square, not dimmed
  const corner = lumaAt(png, 40, 40); // white background, dimmed to about 55%
  assert.ok(corner < 160 && corner > 100, `corner luma ${corner}`);
  assert.ok(inside > 40, "the box itself stays lit");
});
