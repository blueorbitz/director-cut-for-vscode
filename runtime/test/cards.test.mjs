import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NO_FFMPEG, attr, ensureBundle, hasFfmpeg, stillOf } from "./helpers/env.mjs";
import { lumaSpread, darkPixels, alphaAt } from "./helpers/png.mjs";

ensureBundle();

const PROPS = {
  id: "card", title: "Card", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 120, audio: "", cues: [],
};

const LONG = "A very long line of text that keeps going well past any sensible limit so that the layout has to cut it with an ellipsis and keep it inside the safe margin of the frame";

const LAYOUTS = {
  title: `<dc-title-card eyebrow="Acme Console" title="${LONG}" subtitle="${LONG}"></dc-title-card>`,
  stat: `<dc-stat-card value="87%" label="Builds that pass on the first try" delta="+12 points" note="${LONG}"></dc-stat-card>`,
  statSpark: `<dc-stat-card value="1,284" label="Packages published" delta="+9%" note="Since January"></dc-stat-card>`,
  list: `<dc-list-card title="${LONG}" items='${attr([{ icon: "check", text: LONG }, { icon: "bolt", text: "Fast" }, { icon: "lock", text: "Safe" }, { icon: "star", text: "Loved" }, { icon: "mail", text: "Simple" }])}'></dc-list-card>`,
  quote: `<dc-quote-card quote="${LONG} ${LONG}" by="Ada Example" role="Head of Platform, Example Corp"></dc-quote-card>`,
};

const sceneOf = (inner) => `<dc-scene-frame captions="false">
  <dc-card-stage brand="$scene.brand">
    ${inner}
  </dc-card-stage>
</dc-scene-frame>`;

async function still(inner, frame, markup = sceneOf(inner)) {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  return stillOf(markup, PROPS, frame);
}

for (const [name, inner] of Object.entries(LAYOUTS)) {
  test(`card layout ${name}: not blank, text stays inside the 96 px margin`, { timeout: 240000 }, async () => {
    const r = await still(inner, 70);
    const { png } = r;
    assert.equal(png.width, 1920);
    assert.ok(lumaSpread(png) > 8, "the frame is blank");
    for (const [x, y] of [[0, 0], [png.width - 1, 0], [0, png.height - 1], [png.width - 1, png.height - 1], [960, 20]]) assert.equal(alphaAt(png, x, y), 255, "the stage must paint every pixel (an mp4 has no alpha)");
    const M = 96;
    // Dark text pixels never sit in the margin band (the stage background and the ghost frame are light).
    for (const rect of [[0, 0, png.width, M - 8], [0, png.height - M + 8, png.width, M], [0, 0, M - 8, png.height], [png.width - M + 8, 0, M, png.height]]) {
      assert.equal(darkPixels(png, rect), 0, `text in the margin band ${rect.join(",")}`);
    }
    if (process.env.DC_SAVE_SHOTS) {
      fs.mkdirSync(process.env.DC_SAVE_SHOTS, { recursive: true });
      fs.copyFileSync(r.file, path.join(process.env.DC_SAVE_SHOTS, `card-${name}.png`));
    }
  });
}

test("a card is empty at frame 0 and full at the hold", { timeout: 240000 }, async () => {
  const first = await still(LAYOUTS.title, 0);
  const hold = await still(LAYOUTS.title, 60);
  assert.ok(darkPixels(first.png, [0, 0, 1920, 1080], 120) < darkPixels(hold.png, [0, 0, 1920, 1080], 120) / 10, "text is visible before the enter finished");
  assert.ok(darkPixels(hold.png, [0, 0, 1920, 1080], 120) > 2000, "no text at the hold");
});

test("the example in the card skill renders", { timeout: 240000 }, async () => {
  const md = fs.readFileSync(new URL("../../skills/scene-builder/CARD.md", import.meta.url), "utf8");
  const markup = /```html\n([\s\S]*?)```/.exec(md)?.[1];
  assert.ok(markup, "CARD.md has no html example");
  const r = await still("", 70, markup);
  assert.ok(lumaSpread(r.png) > 8);
});

test("a scene made with the plain dc-card still renders", { timeout: 240000 }, async () => {
  const r = await still("", 60, `<dc-scene-frame><dc-card title="Welcome" subtitle="Old style" brand="$scene.brand"></dc-card></dc-scene-frame>`);
  assert.ok(lumaSpread(r.png) > 8);
});
