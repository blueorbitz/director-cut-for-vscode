// Shared setup of the runtime tests: the scene bundle is built, FFmpeg is found, and fixtures are copied to a temp folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const RUNTIME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FIX = path.join(RUNTIME, "test", "fixtures");

// DC_FFMPEG_DIR puts a folder with ffmpeg and ffprobe first on PATH (a machine where FFmpeg is not installed system wide).
if (process.env.DC_FFMPEG_DIR) process.env.PATH = `${process.env.DC_FFMPEG_DIR}${path.delimiter}${process.env.PATH}`;
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(path.join(RUNTIME, ".browsers"))) process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(RUNTIME, ".browsers");

/** True when ffmpeg runs. Render tests need it; without it they fail with this reason, so a missing FFmpeg is never silent. */
export function hasFfmpeg() {
  return spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
}
export const NO_FFMPEG = "FFmpeg is not on PATH. Install it, or set DC_FFMPEG_DIR to a folder holding ffmpeg and ffprobe.";

/** Builds runtime/dist from the extension checkout when it is missing. */
export function ensureBundle() {
  if (fs.existsSync(path.join(RUNTIME, "dist", "dc-kit.js"))) return;
  execFileSync(process.execPath, [path.join(RUNTIME, "..", "scripts", "build-runtime.mjs")], { stdio: "inherit" });
}

/** Copies a fixture scene to a new temp folder and returns it. */
export function copyFixture(name, { replace } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-scene-"));
  for (const f of fs.readdirSync(path.join(FIX, name))) {
    const src = path.join(FIX, name, f);
    if (!fs.statSync(src).isFile() || f === "still.png") continue;
    let body = fs.readFileSync(src);
    if (replace && f === "scene.html") body = Buffer.from(replace(body.toString("utf8")));
    fs.writeFileSync(path.join(dir, f), body);
  }
  return dir;
}

/** Frames of a video as md5 hashes, one per frame (ffmpeg framemd5). */
export function frameHashes(file) {
  const out = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v", "-f", "framemd5", "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
  return out.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(",").pop().trim());
}

/** RGB of one pixel of a frame at `t` seconds. */
export function pixelAt(file, t, x, y) {
  const buf = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-f", "rawvideo", "-"]);
  return [...buf.subarray(0, 3)];
}

/** JSON for an HTML attribute written in single quotes. */
export const attr = (v) => JSON.stringify(v).replace(/'/g, "&#39;");

/**
 * Writes a scene (markup, props, optional scene.js) to a temp folder and renders the still of `frame` with check-scene.
 * Returns { png, file } (png from helpers/png.mjs).
 */
export async function stillOf(markup, props, frame, js) {
  const { run } = await import("../../check-scene.mjs");
  const { readPng } = await import("./png.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-still-"));
  fs.writeFileSync(path.join(dir, "scene.html"), markup);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(props));
  if (js) fs.writeFileSync(path.join(dir, "scene.js"), js);
  const res = await run(dir, { still: true, frame });
  if (!res.ok) throw new Error(JSON.stringify(res));
  return { png: readPng(res.still), file: res.still, dir };
}
