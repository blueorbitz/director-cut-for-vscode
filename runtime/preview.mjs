#!/usr/bin/env node
// Preview mp4 of one scene for the review panel and the large view. Default: full size.
//
//   node preview.mjs <input.json>
//
// input.json: { "sceneDir": "/abs/scene", "output": "/abs/preview.mp4", "scale": 1, "crf": 20,
//               "assets": { "audio": "/abs/voice.wav", "clip": "/abs/clip.webm" } }
// sceneDir holds scene.html and props.json (see lib/stage.mjs). The voice and clip props.json names (relative to sceneDir,
// or absolute) are used when they exist; `assets` wins over them.
//
// Same stdout lines and exit codes as render.mjs:
//   {"type":"progress","percent":42,"stage":"preparing|rendering|done"}
//   {"type":"done","output":"..."}   {"type":"error","message":"..."}
// Exit 0 ok, 1 error, 130 aborted by SIGTERM or SIGINT.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeActiveWork, stageScene } from "./lib/stage.mjs";
import { children, renderStaged } from "./lib/render-scene.mjs";

const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const exit = (code) => process.stdout.write("", () => process.exit(code));

function readInput(file) {
  const input = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!input.sceneDir || !input.output) throw new Error("usage: preview.mjs <input.json> with sceneDir and output");
  return {
    sceneDir: path.resolve(input.sceneDir),
    output: path.resolve(input.output),
    scale: Number.isFinite(input.scale) && input.scale > 0 && input.scale <= 1 ? input.scale : 1,
    crf: Number.isFinite(input.crf) ? input.crf : undefined,
    assets: input.assets || {},
  };
}

export async function preview(file, { signal } = {}) {
  const { sceneDir, output, scale, crf, assets } = readInput(file);
  say({ type: "progress", percent: 0, stage: "preparing" });
  const staged = stageScene(sceneDir, { extra: assets });
  try {
    let last = -1;
    await renderStaged(staged, output, {
      signal,
      scale,
      crf,
      quality: scale < 1 ? "draft" : "standard",
      onProgress: (f) => {
        const pct = Math.min(99, Math.floor(f * 100));
        if (pct !== last) {
          last = pct;
          say({ type: "progress", percent: pct, stage: "rendering" });
        }
      },
    });
    say({ type: "progress", percent: 100, stage: "done" });
    say({ type: "done", output });
  } finally {
    staged.cleanup();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  let aborted = false;
  let running = Promise.resolve();
  const onSignal = async () => {
    if (aborted) return;
    aborted = true;
    controller.abort();
    for (const c of children) c.kill();
    await Promise.race([running.catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    removeActiveWork();
    say({ type: "error", code: "ABORTED", message: "aborted" });
    exit(130);
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  try {
    const file = process.argv[2];
    if (!file) throw new Error("usage: preview.mjs <input.json>");
    running = preview(file, { signal: controller.signal });
    await running;
    exit(0);
  } catch (err) {
    if (!aborted) {
      say({ type: "error", message: String(err?.message || err).slice(0, 4000) });
      exit(1);
    }
  }
}
