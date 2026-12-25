// preview.mjs and render.mjs on real HyperFrames renders. Needs FFmpeg (see helpers/env.mjs); no model is called.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { NO_FFMPEG, RUNTIME, copyFixture, ensureBundle, frameHashes, hasFfmpeg, pixelAt } from "./helpers/env.mjs";
import { musicVolumeAt, musicVolumeExpression, render } from "../render.mjs";
import { preview } from "../preview.mjs";
import { narrationWindows } from "../src/ducking.ts";

ensureBundle();

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dc-render-"));
const probe = (file, entries) =>
  execFileSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "json", file], { encoding: "utf8" });
const tone = (file, seconds, freq) => execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${seconds}`, "-ac", "1", "-ar", "22050", file]);

/** A one-colour scene of `frames` frames with an optional voice, written to a temp folder. */
function colourScene(color, frames, { voice } = {}) {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "scene.html"), `<dc-scene-frame captions="false"><div style="position:absolute;inset:0;background:${color}"></div></dc-scene-frame>`);
  const props = { id: color, title: color, brand: { name: "A", color: "#000" }, fps: 30, width: 640, height: 360, audioSeconds: voice ? frames / 30 : 0, padding: 0, durationInFrames: frames, audio: voice ? "voice.wav" : "", cues: voice ? [{ start: 0, end: frames / 30, text: "talk" }] : [] };
  if (voice) tone(path.join(dir, "voice.wav"), frames / 30, 440);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(props));
  return { dir, props };
}

test("the music curve in ffmpeg terms matches musicVolumeAt", () => {
  const windows = [[1, 2], [3.5, 4]];
  const expr = musicVolumeExpression(windows);
  for (const t of [0, 0.75, 0.9, 1.5, 2.1, 2.5, 3.3, 4.2, 9]) {
    const js = expr.replace(/\bt\b/g, `(${t})`).replace(/max\(/g, "Math.max(").replace(/min\(/g, "Math.min(");
    assert.ok(Math.abs(eval(js) - musicVolumeAt(t, windows)) < 1e-9, `t=${t}`);
  }
  assert.equal(musicVolumeExpression([]), "0.25");
});

test("preview renders one scene full size with an MP3 track", async () => {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  const dir = copyFixture("good");
  const out = path.join(tmp(), "preview.mp4");
  const input = path.join(tmp(), "in.json");
  fs.writeFileSync(input, JSON.stringify({ sceneDir: dir, output: out }));
  await preview(input);
  const info = JSON.parse(probe(out, "stream=codec_type,codec_name,width,height:format=duration"));
  const v = info.streams.find((s) => s.codec_type === "video");
  const a = info.streams.find((s) => s.codec_type === "audio");
  assert.equal(v.width, 1280);
  assert.equal(v.height, 720);
  assert.equal(a.codec_name, "mp3");
  assert.ok(Math.abs(Number(info.format.duration) - 3) < 0.1, info.format.duration);
});

test("the final cut joins scenes in order, mixes the voice and the music, and is the same on a second run", async () => {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  const red = colourScene("#ff0000", 30, { voice: true });
  const blue = colourScene("#0000ff", 45);
  const music = path.join(tmp(), "music.wav");
  tone(music, 2, 220);
  const out1 = path.join(tmp(), "final.mp4");
  const out2 = path.join(tmp(), "final2.mp4");
  const manifest = (output) => ({
    output,
    fps: 30,
    width: 640,
    height: 360,
    scenes: [
      { id: "red", dir: red.dir, props: red.props },
      { id: "blue", dir: blue.dir, props: blue.props },
    ],
    music: { file: music, volume: 0.25, duckedVolume: 0.08 },
  });
  await render(manifest(out1));
  await render(manifest(out2));
  const info = JSON.parse(probe(out1, "stream=codec_type,codec_name:format=duration"));
  assert.ok(Math.abs(Number(info.format.duration) - 2.5) < 0.15, info.format.duration);
  assert.equal(info.streams.find((s) => s.codec_type === "audio").codec_name, "mp3");
  const [r] = pixelAt(out1, 0.5, 320, 180);
  const [, , b] = pixelAt(out1, 2.0, 320, 180);
  assert.ok(r > 200, `red scene first (${r})`);
  assert.ok(b > 200, `blue scene second (${b})`);
  assert.deepEqual(frameHashes(out1), frameHashes(out2));
  assert.deepEqual(narrationWindows([{ id: "red", props: red.props }]), [[0, 1]]);
});

test("a scene cache is written and reused", async () => {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  const red = colourScene("#ff0000", 15);
  const cache = path.join(tmp(), "red-v1.mp4");
  const scene = { id: "red", dir: red.dir, props: red.props, cache };
  await render({ output: path.join(tmp(), "a.mp4"), fps: 30, width: 640, height: 360, scenes: [scene] });
  assert.ok(fs.existsSync(cache));
  // The scene folder is gone; the cached file still makes the final cut.
  fs.rmSync(red.dir, { recursive: true, force: true });
  const out = path.join(tmp(), "b.mp4");
  await render({ output: out, fps: 30, width: 640, height: 360, scenes: [scene] });
  assert.ok(fs.statSync(out).size > 1000);
});

test("a recorded clip shows in the still and in the render at the right time", { timeout: 300000 }, async () => {
  assert.ok(hasFfmpeg(), NO_FFMPEG);
  const dir = tmp();
  // Red for the first second, blue after: a frame shows which second of the clip is on screen.
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=640x360:r=25:d=1", "-f", "lavfi", "-i", "color=c=blue:s=640x360:r=25:d=2", "-filter_complex", "[0][1]concat=n=2:v=1", "-c:v", "libvpx", "-b:v", "1M", path.join(dir, "clip.webm")]);
  fs.writeFileSync(path.join(dir, "scene.html"), `<dc-scene-frame captions="false"><dc-recorded-clip></dc-recorded-clip></dc-scene-frame>`);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify({ id: "r", title: "R", brand: { name: "A", color: "#000" }, fps: 30, width: 640, height: 360, audioSeconds: 0, padding: 0, durationInFrames: 75, audio: "", clip: "clip.webm", cues: [] }));
  const { run } = await import("../check-scene.mjs");
  const { readPng } = await import("./helpers/png.mjs");
  const early = await run(dir, { frame: 15 });
  assert.equal(early.ok, true, JSON.stringify(early));
  const png = readPng(early.still);
  const i = (180 * png.width + 320) * png.channels;
  assert.ok(png.data[i] > 200 && png.data[i + 2] < 60, `still at 0.5 s is red (${png.data.slice(i, i + 3).join(",")})`);
  const out = path.join(tmp(), "p.mp4");
  const input = path.join(tmp(), "in.json");
  fs.writeFileSync(input, JSON.stringify({ sceneDir: dir, output: out }));
  await preview(input);
  assert.ok(pixelAt(out, 0.5, 320, 180)[0] > 200, "red at 0.5 s");
  assert.ok(pixelAt(out, 2, 320, 180)[2] > 200, "blue at 2 s");
});

test("a scene that cannot be staged names the scene", async () => {
  await assert.rejects(
    render({ output: path.join(tmp(), "x.mp4"), fps: 30, width: 640, height: 360, scenes: [{ id: "s9", dir: tmp(), props: { fps: 30, width: 640, height: 360, durationInFrames: 30 } }] }),
    /Scene s9: scene.html not found/,
  );
});

test("SIGTERM stops the final cut quickly", async () => {
  const red = colourScene("#ff0000", 300);
  const manifestFile = path.join(tmp(), "m.json");
  fs.writeFileSync(manifestFile, JSON.stringify({ output: path.join(tmp(), "x.mp4"), fps: 30, width: 640, height: 360, scenes: [{ id: "r", dir: red.dir, props: red.props }] }));
  const child = spawn(process.execPath, [path.join(RUNTIME, "render.mjs"), manifestFile], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  await new Promise((r) => setTimeout(r, 2500));
  const t0 = Date.now();
  child.kill("SIGTERM");
  const code = await new Promise((r) => child.on("close", (c, sig) => r(c ?? sig)));
  assert.ok(Date.now() - t0 < 6000, "stops within 5 seconds");
  if (process.platform !== "win32") {
    assert.equal(code, 130);
    assert.match(out, /"code":"ABORTED"/);
  }
});
