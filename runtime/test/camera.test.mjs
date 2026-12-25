import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../bundle-scene.mjs";
import { readPng, lumaAt, alphaAt } from "./helpers/png.mjs";

const PROPS = {
  id: "cam", title: "Camera", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 150, audio: "", cues: [],
};

// A red square with a mask box over it, 10 px larger on every side. Both sit in the frame the way a clip and its mask do.
const SQUARE = `<div style={{ position: "absolute", left: 860, top: 440, width: 200, height: 200, background: "#ff0000" }} />`;
const MASK = `<MaskBox region={{ box: [850 / 1920, 430 / 1080, 220 / 1920, 220 / 1080], style: "box" }} />`;
const MOVES = `[{ kind: "pushIn", at: [960, 540], from: 0, to: 4, scale: 1.4 }]`;

const EV = `[{ t: 2, action: "click", box: [400, 300, 200, 100], center: [500, 350] }]`;

const scene = (body) => `import React from "react";
import { AbsoluteFill } from "remotion";
import { SceneFrame, Camera, MaskBox, ClickRipple, CursorTrail, StepBadge, type SceneProps } from "@dc/kit";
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

// Blue or a faded blue (an overlay at partial opacity on white): the blue channel clearly above the red one.
const isBlue = (png, i) => png.data[i + 2] > 200 && png.data[i + 2] - png.data[i] > 25;
function blueIn(png, [x0, y0, w, h]) {
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (isBlue(png, (y * png.width + x) * png.channels)) n++;
  return n;
}

test("a click ripple is centered on the click and only lives half a second", { timeout: 300000 }, async (t) => {
  const body = `<ClickRipple events={${EV}} />`;
  const at = await still(scene(body), 66); // 2.2 s
  if (!at) return t.skip("Remotion browser missing");
  assert.ok(blueIn(at, [400, 250, 200, 200]) > 100, "no ring around the click");
  assert.equal(blueIn(at, [0, 0, 300, 200]), 0, "ring drawn away from the click");
  const before = await still(scene(body), 30);
  const after = await still(scene(body), 90); // 3 s
  assert.equal(blueIn(before, [0, 0, 1920, 1080]), 0);
  assert.equal(blueIn(after, [0, 0, 1920, 1080]), 0);
});

test("a step badge on a click event shows from just before it for at least 1.5 s; pixel badges still work", { timeout: 300000 }, async (t) => {
  const body = `<StepBadge n={2} at="click:1" events={${EV}} />`;
  const during = await still(scene(body), 90); // 3 s, 1 s after the click
  if (!during) return t.skip("Remotion browser missing");
  assert.ok(blueIn(during, [372, 272, 56, 56]) > 1500, "badge not on the corner of the click box");
  const late = await still(scene(body), 135); // 4.5 s
  assert.equal(blueIn(late, [0, 0, 1920, 1080]), 0);
  const px = await still(scene(`<StepBadge n={1} x={100} y={100} from={0} to={5} />`), 60);
  assert.ok(blueIn(px, [100, 100, 56, 56]) > 1500, "pixel badge");
  assert.equal(alphaAt(px, 5, 5), 255);
});

test("a cursor trail shows only while the cursor glides between clicked elements", { timeout: 300000 }, async (t) => {
  const two = `[{ t: 1, action: "click", box: [100, 100, 100, 50], center: [150, 125] }, { t: 3, action: "click", box: [1500, 800, 100, 50], center: [1550, 825] }]`;
  const body = `<CursorTrail events={${two}} />`;
  const rest = await still(scene(body), 30); // 1 s: resting on the first click
  if (!rest) return t.skip("Remotion browser missing");
  assert.equal(blueIn(rest, [0, 0, 1920, 1080]), 0);
  const glide = await still(scene(body), 80); // 2.67 s: gliding
  assert.ok(blueIn(glide, [0, 0, 1920, 1080]) > 300, "no trail while gliding");
});

test("AutoCamera pushes in on a click with no moves written by hand", { timeout: 300000 }, async (t) => {
  // A 200 px red square centered on the click. At the hold of the planned push in (calm, 1.2) it covers 240 x 240 px.
  const square = `<div style={{ position: "absolute", left: 400, top: 250, width: 200, height: 200, background: "#ff0000" }} />`;
  const ev = `[{ t: 2, action: "click", box: [400, 250, 200, 200], center: [500, 350] }]`;
  const body = `<AutoCamera events={${ev}}>${square}</AutoCamera>`;
  const src = scene(body).replace("Camera, MaskBox", "Camera, AutoCamera, MaskBox");
  const hold = await still(src, 75); // 2.5 s, in the hold of 1.6 to 3.4
  if (!hold) return t.skip("Remotion browser missing");
  const red = countRed(hold);
  assert.ok(Math.abs(red - 240 * 240) < 1500, `red area ${red}`);
  const rest = await still(src, 0);
  assert.ok(Math.abs(countRed(rest) - 40000) < 200);
});

test("the record example in the skill type-checks and renders", { timeout: 300000 }, async (t) => {
  const code = fs.readFileSync(new URL("../../skills/scene-builder/examples/record.tsx.txt", import.meta.url), "utf8");
  assert.ok(code.split("\n").length < 120, "example is over 119 lines");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-rec-"));
  fs.writeFileSync(path.join(dir, "Scene.tsx"), code);
  // No clip file: the type check and the bundle are what this proves. A clip needs a real recording.
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify({ ...PROPS, clip: "" }));
  const res = await run(dir, { still: false });
  assert.equal(res.ok, true, JSON.stringify(res));
});

test("an existing record scene made only with Zoom, Callout and StepBadge at pixels still builds (R7.9)", { timeout: 300000 }, async () => {
  const old = `import React from "react";
import { SceneFrame, RecordedClip, Zoom, Callout, Highlight, StepBadge, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <Zoom focus={[960, 540]} scale={1.3} from={1} to={3}>
        <RecordedClip src={props.clip!} maskRegions={props.maskRegions}>
          <Highlight box={[100, 100, 200, 80]} from={1} to={3} />
          <StepBadge n={1} x={80} y={80} from={1} to={3} />
          <Callout text="Old style" x={400} y={200} from={1} to={3} />
        </RecordedClip>
      </Zoom>
    </SceneFrame>
  );
}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-old-"));
  fs.writeFileSync(path.join(dir, "Scene.tsx"), old);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify({ ...PROPS, clip: "" }));
  const res = await run(dir, { still: false });
  assert.equal(res.ok, true, JSON.stringify(res));
});
