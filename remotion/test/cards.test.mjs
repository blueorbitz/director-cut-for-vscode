import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../bundle-scene.mjs";
import { readPng, lumaSpread, darkPixels, alphaAt } from "./helpers/png.mjs";

const PROPS = {
  id: "card", title: "Card", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 120, audio: "", cues: [],
};

const LONG = "A very long line of text that keeps going well past any sensible limit so that the layout has to cut it with an ellipsis and keep it inside the safe margin of the frame";

const LAYOUTS = {
  title: `<TitleCard eyebrow="Acme Console" title="${LONG}" subtitle="${LONG}" />`,
  stat: `<StatCard value="87%" label="Builds that pass on the first try" delta="+12 points" note="${LONG}" />`,
  statSpark: `<StatCard value="1,284" label="Packages published" delta="+9%" note="Since January" />`,
  list: `<ListCard title="${LONG}" items={[{ icon: "check", text: "${LONG}" }, { icon: "bolt", text: "Fast" }, { icon: "lock", text: "Safe" }, { icon: "star", text: "Loved" }, { icon: "mail", text: "Simple" }]} />`,
  quote: `<QuoteCard quote="${LONG} ${LONG}" by="Ada Example" role="Head of Platform, Example Corp" />`,
};

function sceneSource(inner) {
  return `import React from "react";
import { SceneFrame, CardStage, TitleCard, StatCard, ListCard, QuoteCard, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props} captions={false}>
      <CardStage brand={props.brand}>
        ${inner}
      </CardStage>
    </SceneFrame>
  );
}
`;
}

async function still(inner, frame, source = sceneSource(inner)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-card-"));
  fs.writeFileSync(path.join(dir, "Scene.tsx"), source);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(PROPS));
  const res = await run(dir, { still: true, frame });
  if (!res.ok && /browser|chrom/i.test(JSON.stringify(res))) return { skip: true };
  assert.equal(res.ok, true, JSON.stringify(res));
  return { png: readPng(res.still), file: res.still };
}

for (const [name, inner] of Object.entries(LAYOUTS)) {
  test(`card layout ${name}: not blank, text stays inside the 96 px margin`, { timeout: 240000 }, async (t) => {
    const r = await still(inner, 70);
    if (r.skip) return t.skip("Remotion browser missing");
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

test("a card is empty at frame 0 and full at the hold", { timeout: 240000 }, async (t) => {
  const first = await still(LAYOUTS.title, 0);
  if (first.skip) return t.skip("Remotion browser missing");
  const hold = await still(LAYOUTS.title, 60);
  assert.ok(darkPixels(first.png, [0, 0, 1920, 1080], 120) < darkPixels(hold.png, [0, 0, 1920, 1080], 120) / 10, "text is visible before the enter finished");
  assert.ok(darkPixels(hold.png, [0, 0, 1920, 1080], 120) > 2000, "no text at the hold");
});

test("the example in the card skill type-checks and renders", { timeout: 240000 }, async (t) => {
  const md = fs.readFileSync(new URL("../../skills/scene-builder/CARD.md", import.meta.url), "utf8");
  const code = /```tsx\n([\s\S]*?)```/.exec(md)?.[1];
  assert.ok(code, "CARD.md has no tsx example");
  const r = await still("", 70, code);
  if (r.skip) return t.skip("Remotion browser missing");
  assert.ok(lumaSpread(r.png) > 8);
});

test("an existing card scene made with the plain Card still builds and renders", { timeout: 240000 }, async (t) => {
  const old = `import React from "react";
import { SceneFrame, Card, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (<SceneFrame scene={props}><Card title="Welcome" subtitle="Old style" brand={props.brand} /></SceneFrame>);
}`;
  const r = await still("", 60, old);
  if (r.skip) return t.skip("Remotion browser missing");
  assert.ok(lumaSpread(r.png) > 8);
});

test("a list of two or six items is a type error", { timeout: 240000 }, async () => {
  const two = `<ListCard title="T" items={[{ icon: "check", text: "a" }, { icon: "bolt", text: "b" }]} />`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-card-"));
  fs.writeFileSync(path.join(dir, "Scene.tsx"), sceneSource(two));
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(PROPS));
  const res = await run(dir, { still: false });
  assert.equal(res.ok, false);
  assert.equal(res.stage, "typecheck");
  const item = (n) => `{ icon: "check", text: "${n}" }`;
  const six = `<ListCard title="T" items={[${[1, 2, 3, 4, 5, 6].map(item).join(",")}]} />`;
  fs.writeFileSync(path.join(dir, "Scene.tsx"), sceneSource(six));
  const res6 = await run(dir, { still: false });
  assert.equal(res6.ok, false);
  assert.equal(res6.stage, "typecheck");
});
