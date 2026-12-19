// Spike S3 (scene-polish): cost of N renderStill calls on one bundle.
//
//   node scripts/spikes/frames-cost.mjs [scene-fixture-dir]
//
// Bundles once, then renders 1, 4 and 6 stills from the same serveUrl and prints the wall time of each batch.
// The default fixture is remotion/test/fixtures/good.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "remotion");
const NM = path.join(ROOT, "node_modules");
const imp = (p) => import(pathToFileURL(path.join(NM, p)).href);
const { bundle } = await imp("@remotion/bundler/dist/index.js");
const { renderStill, selectComposition } = await imp("@remotion/renderer/dist/index.js");
const { ALIASES } = await import(pathToFileURL(path.join(ROOT, "bundle-scene.mjs")).href);
const slash = (p) => p.split(path.sep).join("/");

const dir = path.resolve(process.argv[2] ?? path.join(ROOT, "test", "fixtures", "good"));
const props = JSON.parse(fs.readFileSync(path.join(dir, "props.json"), "utf8"));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "dc-s3-"));
const entry = path.join(work, "index.tsx");
fs.writeFileSync(
  entry,
  `import React from "react";
import { Composition, registerRoot } from "remotion";
import Scene from ${JSON.stringify(slash(path.join(dir, "Scene.tsx")))};
registerRoot(() => React.createElement(Composition, { id: "scene", component: Scene, durationInFrames: ${props.durationInFrames}, fps: ${props.fps}, width: ${props.width}, height: ${props.height}, defaultProps: ${JSON.stringify(props)} }));
`,
);
let t = Date.now();
const lap = () => {
  const d = (Date.now() - t) / 1000;
  t = Date.now();
  return Number(d.toFixed(2));
};
const serveUrl = await bundle({
  entryPoint: entry,
  webpackOverride: (c) => ({
    ...c,
    resolve: { ...c.resolve, alias: { ...(c.resolve?.alias || {}), ...ALIASES }, modules: [...(c.resolve?.modules || ["node_modules"]), NM] },
    resolveLoader: { ...(c.resolveLoader || {}), modules: ["node_modules", NM] },
  }),
});
const bundleSeconds = lap();
const comp = await selectComposition({ serveUrl, id: "scene", inputProps: props });
const selectSeconds = lap();
const times = {};
for (const n of [1, 4, 6]) {
  lap();
  for (let i = 0; i < n; i++) {
    const frame = Math.min(comp.durationInFrames - 1, Math.floor((comp.durationInFrames * (i + 1)) / (n + 1)));
    await renderStill({ composition: comp, serveUrl, output: path.join(work, `s${n}-${i}.png`), frame, inputProps: props });
  }
  times[`${n} stills`] = lap();
}
console.log(JSON.stringify({ fixture: path.basename(dir), frames: comp.durationInFrames, bundleSeconds, selectSeconds, times }, null, 2));
fs.rmSync(work, { recursive: true, force: true });
