#!/usr/bin/env node
// Preview mp4 of one scene for the review panel and the large view. Default: full size, CRF 20.
//
//   node preview.mjs <input.json>
//
// input.json: { "sceneDir": "/abs/scene", "output": "/abs/preview.mp4", "scale": 0.5, "crf": 36,
//               "assets": { "audio": "/abs/voice.wav", "clip": "/abs/clip.mp4" } }
// sceneDir holds Scene.tsx and props.json (same contract as bundle-scene.mjs). When props.json names a file in
// `audio` or `clip` (relative to sceneDir, or absolute) that exists, it is staged like render.mjs does with `assets`.
//
// Same stdout lines and exit codes as render.mjs:
//   {"type":"progress","percent":42,"stage":"bundling|rendering|done"}
//   {"type":"done","output":"..."}   {"type":"error","message":"..."}
// Exit 0 ok, 1 error, 130 aborted by SIGTERM or SIGINT.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALIASES, sceneAssets } from "./bundle-scene.mjs";
import { buildEntry } from "./render.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NODE_MODULES = path.join(HERE, "node_modules");
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const exit = (code) => process.stdout.write("", () => process.exit(code));
const activeWork = new Set();

function readInput(file) {
  const input = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!input.sceneDir || !input.output) throw new Error("usage: preview.mjs <input.json> with sceneDir and output");
  const sceneDir = path.resolve(input.sceneDir);
  const sceneFile = path.join(sceneDir, "Scene.tsx");
  if (!fs.existsSync(sceneFile)) throw new Error("Scene.tsx not found in " + sceneDir);
  const props = JSON.parse(fs.readFileSync(path.join(sceneDir, "props.json"), "utf8"));
  for (const k of ["fps", "width", "height", "durationInFrames"]) {
    if (!Number.isFinite(props[k]) || props[k] <= 0) throw new Error(`props.json: '${k}' must be a positive number`);
  }
  // props.json names voice.wav and clip.webm relative to the scene folder (absolute paths work too).
  const found = sceneAssets(sceneDir, props);
  const assets = { ...found.assets, ...(input.assets || {}) };
  for (const k of Object.keys(found.assets)) props[k] = found.props[k];
  return {
    output: path.resolve(input.output),
    scale: Number.isFinite(input.scale) ? input.scale : 0.5,
    crf: Number.isFinite(input.crf) ? input.crf : 36,
    manifest: { output: path.resolve(input.output), fps: props.fps, width: props.width, height: props.height, scenes: [{ id: props.id || "scene", file: sceneFile, props, assets }] },
  };
}

export async function preview(file, { cancelSignal } = {}) {
  const { output, scale, crf, manifest } = readInput(file);
  const { bundle } = await import("@remotion/bundler");
  const { renderMedia, selectComposition } = await import("@remotion/renderer");
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "dc-preview-"));
  const publicDir = path.join(work, "public");
  fs.mkdirSync(publicDir);
  activeWork.add(work);
  try {
    const { source } = buildEntry(manifest, publicDir);
    const entry = path.join(work, "index.tsx");
    fs.writeFileSync(entry, source);
    say({ type: "progress", percent: 0, stage: "bundling" });
    const serveUrl = await bundle({
      entryPoint: entry,
      publicDir,
      webpackOverride: (config) => ({
        ...config,
        resolve: {
          ...config.resolve,
          alias: { ...(config.resolve?.alias || {}), ...ALIASES },
          modules: [...(config.resolve?.modules || ["node_modules"]), NODE_MODULES],
        },
        resolveLoader: { ...(config.resolveLoader || {}), modules: ["node_modules", NODE_MODULES] },
      }),
    });
    const comp = await selectComposition({ serveUrl, id: "final", ...(cancelSignal ? { cancelSignal } : {}) });
    fs.mkdirSync(path.dirname(output), { recursive: true });
    let last = -1;
    await renderMedia({
      composition: comp,
      serveUrl,
      ...(cancelSignal ? { cancelSignal } : {}),
      codec: "h264",
      // MP3, not AAC: VS Code webviews cannot play AAC, so an AAC preview is silent in the panel.
      audioCodec: "mp3",
      crf,
      scale,
      outputLocation: output,
      onProgress: ({ progress }) => {
        const pct = Math.min(99, Math.floor(progress * 100));
        if (pct !== last) {
          last = pct;
          say({ type: "progress", percent: pct, stage: "rendering" });
        }
      },
    });
    say({ type: "progress", percent: 100, stage: "done" });
    say({ type: "done", output });
  } finally {
    activeWork.delete(work);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { makeCancelSignal } = await import("@remotion/renderer");
  const { cancelSignal, cancel } = makeCancelSignal();
  let aborted = false;
  let running = Promise.resolve();
  const onSignal = async () => {
    if (aborted) return;
    aborted = true;
    cancel();
    await Promise.race([running.catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    for (const dir of activeWork) fs.rmSync(dir, { recursive: true, force: true });
    say({ type: "error", code: "ABORTED", message: "aborted" });
    exit(130);
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  try {
    const file = process.argv[2];
    if (!file) throw new Error("usage: preview.mjs <input.json>");
    running = preview(file, { cancelSignal });
    await running;
    exit(0);
  } catch (err) {
    if (!aborted) {
      say({ type: "error", message: String(err?.message || err).slice(0, 4000) });
      exit(1);
    }
  }
}
