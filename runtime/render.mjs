#!/usr/bin/env node
// Render the final cut.
//
//   node render.mjs <manifest.json>
//
// manifest.json:
//   { "output": "out/final.mp4", "fps": 30, "width": 1920, "height": 1080,
//     "scenes": [ { "id": "s1", "dir": "<abs scene folder>", "props": {...SceneProps},
//                   "assets": { "audio": "<abs voice.wav>", "clip": "<abs clip.webm>" },
//                   "cache": "<abs file.mp4>" } ],
//     "music": { "file": "<abs>", "volume": 0.25, "duckedVolume": 0.08 } }
//
// Each scene folder holds scene.html (see lib/stage.mjs). `props` replaces its props.json for this render. Scenes are
// rendered one by one with HyperFrames (voice and captions are part of each scene) and joined with a stream copy; the
// music is mixed under the joined audio and lowered under speech (src/ducking.ts). A scene with `cache` reuses that file
// when it exists and writes it after a render, so a second final cut only renders the scenes that changed.
//
// SIGTERM or SIGINT stops the render, removes temp files and exits 130.
//
// Prints one JSON object per line:
//   {"type":"progress","percent":42,"stage":"preparing|rendering|done"}
//   {"type":"done","output":"..."}   or   {"type":"error","message":"..."}
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TMP, activeWork, removeActiveWork, stageScene } from "./lib/stage.mjs";
import { children, ffmpeg, renderStaged } from "./lib/render-scene.mjs";
import { musicVolumeAt, narrationWindows } from "./src/ducking.ts";

const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const exit = (code) => process.stdout.write("", () => process.exit(code));

export class SceneRenderError extends Error {}

/**
 * The ffmpeg `volume` expression of the music: base volume, ducked under each narration window with a linear ramp of
 * `ramp` seconds either side. Same curve as musicVolumeAt in src/ducking.ts.
 */
export function musicVolumeExpression(windows, base = 0.25, ducked = 0.08, ramp = 0.3) {
  if (!windows.length) return String(base);
  const dist = windows.map(([a, b]) => `max(max(0,${a.toFixed(3)}-t),t-${b.toFixed(3)})`);
  let d = dist[0];
  for (let i = 1; i < dist.length; i++) d = `min(${d},${dist[i]})`;
  return `${ducked}+(${base}-${ducked})*min(1,(${d})/${ramp})`;
}

async function renderOne(scene, index, count, signal) {
  if (scene.cache && fs.existsSync(scene.cache)) return { file: scene.cache, cached: true };
  if (!scene.dir) throw new SceneRenderError(`Scene ${scene.id}: no scene folder in the manifest.`);
  let staged;
  try {
    staged = stageScene(scene.dir, { extra: scene.assets || {}, props: scene.props });
  } catch (err) {
    throw new SceneRenderError(`Scene ${scene.id}: ${err.message}`);
  }
  try {
    const out = scene.cache || path.join(path.dirname(staged.dir), `${path.basename(staged.dir)}.mp4`);
    if (!scene.cache) activeWork.add(out);
    let last = -1;
    await renderStaged(staged, out, {
      signal,
      onProgress: (f) => {
        const pct = Math.min(99, Math.floor(((index + f) / count) * 95));
        if (pct !== last) {
          last = pct;
          say({ type: "progress", percent: pct, stage: "rendering" });
        }
      },
    }).catch((err) => {
      if (signal?.aborted) throw err;
      fs.rmSync(out, { force: true });
      throw new SceneRenderError(`Scene ${scene.id} failed to render: ${String(err?.message || err).slice(0, 1500)}`);
    });
    return { file: out, cached: false };
  } finally {
    staged.cleanup();
  }
}

export async function render(manifest, { signal } = {}) {
  if (!manifest.scenes?.length) throw new Error("no scenes to render");
  const output = path.resolve(manifest.output);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.mkdirSync(TMP, { recursive: true });
  const work = fs.mkdtempSync(path.join(TMP, "final-"));
  activeWork.add(work);
  try {
    say({ type: "progress", percent: 0, stage: "preparing" });
    const parts = [];
    for (let i = 0; i < manifest.scenes.length; i++) {
      const s = manifest.scenes[i];
      parts.push((await renderOne(s, i, manifest.scenes.length, signal)).file);
    }
    say({ type: "progress", percent: 96, stage: "rendering" });
    const list = path.join(work, "scenes.txt");
    fs.writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n") + "\n");
    const joined = manifest.music?.file ? path.join(work, "joined.mp4") : output;
    await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", joined], signal);
    if (manifest.music?.file) {
      const scenes = manifest.scenes.map((s) => ({ id: s.id, props: s.props }));
      const total = scenes.reduce((n, s) => n + s.props.durationInFrames / s.props.fps, 0);
      const expr = musicVolumeExpression(narrationWindows(scenes), manifest.music.volume ?? 0.25, manifest.music.duckedVolume ?? 0.08);
      const script = path.join(work, "mix.txt");
      fs.writeFileSync(
        script,
        `[1:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${total.toFixed(3)},volume='${expr}':eval=frame[m];` +
          `[0:a][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`,
      );
      await ffmpeg(
        ["-i", joined, "-stream_loop", "-1", "-i", path.resolve(manifest.music.file), "-filter_complex_script", script, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "libmp3lame", "-b:a", "192k", "-movflags", "+faststart", "-t", total.toFixed(3), output],
        signal,
      );
    }
    say({ type: "progress", percent: 100, stage: "done" });
    say({ type: "done", output });
  } finally {
    activeWork.delete(work);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// The same function as src/ducking.ts, kept here as a check for the tests.
export { musicVolumeAt };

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
    if (!file) throw new Error("usage: render.mjs <manifest.json>");
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    running = render(manifest, { signal: controller.signal });
    await running;
    exit(0);
  } catch (err) {
    if (!aborted) {
      say({ type: "error", message: String(err?.message || err).slice(0, 4000) });
      exit(1);
    }
  }
}
