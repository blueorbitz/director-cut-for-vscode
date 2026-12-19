import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../bundle-scene.mjs";
import { readPng, lumaAt, alphaAt } from "./helpers/png.mjs";

const PROPS = {
  id: "live", title: "Live", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 150, audio: "", cues: [],
};

// Skeleton until 1 s, then three rows that stagger in, text typed from 1.5 s with a caret, a toast from 2.5 s to 4.5 s,
// a button that is pressed at 2 s.
const SCENE = `import React from "react";
import { AbsoluteFill } from "remotion";
import { SceneFrame, Skeleton, Stagger, TextCaret, ToastIn, useLoaded, usePress, useTyped, typingEnd, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  const { loading } = useLoaded(1);
  const typed = useTyped("billing", 1.5);
  const press = usePress(2);
  return (
    <SceneFrame scene={props} captions={false}>
      <AbsoluteFill style={{ background: "#ffffff", color: "#000000", fontSize: 48, padding: 120 }}>
        <div style={{ height: 80 }}>{typed}<TextCaret typingUntil={typingEnd(1.5, 16, 7)} /></div>
        <div data-testid="rows" style={{ width: 1200 }}>
          {loading ? <Skeleton rows={3} rowHeight={40} /> : (
            <Stagger from={1}>
              <div style={{ height: 70, fontWeight: 700 }}>checkout-web</div>
              <div style={{ height: 70, fontWeight: 700 }}>billing-service</div>
              <div style={{ height: 70, fontWeight: 700 }}>notifications</div>
            </Stagger>
          )}
        </div>
        <div style={{ position: "absolute", left: 120, top: 700, width: 300, height: 90, background: "#2563eb", transform: "scale(" + (1 - 0.1 * press) + ")" }} />
      </AbsoluteFill>
      <ToastIn from={2.5} to={4.5}>Saved</ToastIn>
    </SceneFrame>
  );
}
`;

async function still(frame) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-live-"));
  fs.writeFileSync(path.join(dir, "Scene.tsx"), SCENE);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(PROPS));
  const res = await run(dir, { still: true, frame });
  if (!res.ok && /browser|chrom/i.test(JSON.stringify(res))) return null;
  assert.equal(res.ok, true, JSON.stringify(res));
  return readPng(res.still);
}

const dark = (png, [x0, y0, w, h], max = 60) => {
  let n = 0;
  for (let y = y0; y < Math.min(png.height, y0 + h); y++) for (let x = x0; x < Math.min(png.width, x0 + w); x++) if (lumaAt(png, x, y) < max && alphaAt(png, x, y) === 255) n++;
  return n;
};
const grey = (png, [x0, y0, w, h]) => {
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const l = lumaAt(png, x, y);
    if (l > 150 && l < 245) n++;
  }
  return n;
};

test("loading shows a skeleton and no text; later the rows, the typed text and the toast are there", { timeout: 400000 }, async (t) => {
  const early = await still(15); // 0.5 s
  if (!early) return t.skip("Remotion browser missing");
  assert.ok(grey(early, [120, 200, 1200, 260]) > 8000, "no skeleton while loading");
  assert.equal(dark(early, [120, 200, 1200, 260]), 0, "text before the data is there");
  assert.equal(dark(early, [135, 100, 600, 80]), 0, "typed text before typing starts (the caret itself is at x 120)");
  const late = await still(105); // 3.5 s
  assert.equal(grey(late, [120, 200, 1200, 260]) < 8000, true, "skeleton still showing");
  assert.ok(dark(late, [120, 200, 1200, 260]) > 1500, "no rows after loading");
  assert.ok(dark(late, [120, 100, 600, 80]) > 300, "no typed text");
  // the toast is a large dark block in the bottom right
  assert.ok(dark(late, [1300, 800, 520, 200], 40) > 8000, "no toast at 3.5 s");
  assert.equal(dark(early, [1300, 800, 520, 200], 40), 0, "toast too early");
});

test("a button shrinks while it is pressed and is back to full size after", { timeout: 400000 }, async (t) => {
  const blue = (png) => {
    let n = 0;
    for (let y = 600; y < 900; y++) for (let x = 100; x < 450; x++) {
      const i = (y * png.width + x) * png.channels;
      if (png.data[i + 2] > 200 && png.data[i] < 80) n++;
    }
    return n;
  };
  const before = await still(30); // 1 s
  if (!before) return t.skip("Remotion browser missing");
  const pressed = await still(66); // 2.2 s: 6 frames after the press started at frame 60, the deepest point
  const after = await still(90);
  assert.ok(Math.abs(blue(before) - 300 * 90) < 400, `before ${blue(before)}`);
  assert.ok(blue(pressed) < blue(before) * 0.9, `pressed ${blue(pressed)}`);
  assert.ok(Math.abs(blue(after) - blue(before)) < 400);
});
