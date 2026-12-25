#!/usr/bin/env node
// Render the final cut.
//
//   node render.mjs <manifest.json>
//
// manifest.json:
//   { "output": "out/final.mp4", "fps": 30, "width": 1920, "height": 1080,
//     "scenes": [ { "id": "s1", "file": "<abs>/Scene.tsx", "props": {...SceneProps},
//                   "assets": { "audio": "<abs voice.wav>", "clip": "<abs clip.mp4>" } } ],
//     "music": { "file": "<abs>", "volume": 0.25, "duckedVolume": 0.08 } }
//
// SIGTERM or SIGINT stops the render, removes temp files and exits 130.
//
// Prints one JSON object per line:
//   {"type":"progress","percent":42,"stage":"rendering"}
//   {"type":"done","output":"..."}   or   {"type":"error","message":"..."}
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALIASES } from "./bundle-scene.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NODE_MODULES = path.join(HERE, "node_modules");
const slash = (p) => p.split(path.sep).join("/");
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const exit = (code) => process.stdout.write("", () => process.exit(code));
/** Temp dirs of renders in flight, so an abort can remove them even mid-bundle. */
const activeWork = new Set();

/** Copy a file into the public dir under a unique name and return its "__static/..." reference. */
function stage(publicDir, file, name) {
  const ext = path.extname(file);
  const target = `${name}${ext}`;
  fs.copyFileSync(file, path.join(publicDir, target));
  return `__static/${target}`;
}

export function buildEntry(manifest, publicDir) {
  const scenes = manifest.scenes.map((s, i) => {
    const props = { ...s.props };
    if (s.assets?.audio) props.audio = stage(publicDir, s.assets.audio, `${i}-voice`);
    if (s.assets?.clip) props.clip = stage(publicDir, s.assets.clip, `${i}-clip`);
    return { id: s.id, file: s.file, props };
  });
  let music;
  if (manifest.music?.file) {
    music = {
      src: stage(publicDir, manifest.music.file, "music"),
      volume: manifest.music.volume,
      duckedVolume: manifest.music.duckedVolume,
    };
  }
  const total = scenes.reduce((n, s) => n + s.props.durationInFrames, 0);
  const imports = scenes.map((s, i) => `import S${i} from ${JSON.stringify(slash(s.file))};`).join("\n");
  const source = `import React from "react";
import { Composition, registerRoot } from "remotion";
import { Final } from ${JSON.stringify(slash(path.join(HERE, "src", "Final.tsx")))};
${imports}
const components = [${scenes.map((_, i) => `S${i}`).join(", ")}];
const data = ${JSON.stringify({ scenes: scenes.map(({ id, props }) => ({ id, props })), music })};
const View = () => React.createElement(Final, { scenes: data.scenes, components, music: data.music });
const Root = () => React.createElement(Composition, {
  id: "final", component: View, durationInFrames: ${total}, fps: ${manifest.fps},
  width: ${manifest.width}, height: ${manifest.height},
});
registerRoot(Root);
`;
  return { source, total };
}

export async function render(manifest, { cancelSignal } = {}) {
  const { bundle } = await import("@remotion/bundler");
  const { renderMedia, selectComposition } = await import("@remotion/renderer");
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "dc-final-"));
  const publicDir = path.join(work, "public");
  fs.mkdirSync(publicDir);
  activeWork.add(work);
  try {
    if (!manifest.scenes?.length) throw new Error("no scenes to render");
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
    fs.mkdirSync(path.dirname(path.resolve(manifest.output)), { recursive: true });
    let last = -1;
    await renderMedia({
      composition: comp,
      serveUrl,
      ...(cancelSignal ? { cancelSignal } : {}),
      codec: "h264",
      // MP3, not AAC: the Final cut tab plays this file in a VS Code webview, which cannot play AAC.
      audioCodec: "mp3",
      outputLocation: path.resolve(manifest.output),
      onProgress: ({ progress }) => {
        const pct = Math.min(99, Math.floor(progress * 100));
        if (pct !== last) {
          last = pct;
          say({ type: "progress", percent: pct, stage: "rendering" });
        }
      },
    });
    say({ type: "progress", percent: 100, stage: "done" });
    say({ type: "done", output: path.resolve(manifest.output) });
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
    // Give Remotion a moment to close its browser; a bundling step cannot be interrupted.
    await Promise.race([running.catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    for (const dir of activeWork) fs.rmSync(dir, { recursive: true, force: true });
    say({ type: "error", code: "ABORTED", message: "aborted" });
    exit(130);
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  try {
    const file = process.argv[2];
    if (!file) throw new Error("usage: render.mjs <manifest.json>");
    running = render(JSON.parse(fs.readFileSync(file, "utf8")), { cancelSignal });
    await running;
    exit(0);
  } catch (err) {
    if (!aborted) {
      say({ type: "error", message: String(err?.message || err).slice(0, 4000) });
      exit(1);
    }
  }
}