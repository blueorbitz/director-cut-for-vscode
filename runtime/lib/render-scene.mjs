// Renders one staged scene to an MP4 with the HyperFrames producer, then makes its audio track MP3 (VS Code webviews
// cannot play AAC, so an AAC video is silent in the panel) and always present (a silent scene gets silence, so scenes
// join with a stream copy). Shared by preview.mjs and render.mjs.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

/** Warnings and errors only, on stderr: the extension keeps the stderr tail of a failed run, and info lines would fill it. */
const QUIET_LOGGER = {
  error: (m, meta) => console.error(m, meta ? JSON.stringify(meta).slice(0, 600) : ""),
  warn: (m, meta) => console.error(m, meta ? JSON.stringify(meta).slice(0, 600) : ""),
  info: () => {},
  debug: () => {},
  isLevelEnabled: (l) => l === "error" || l === "warn",
};

/** Child processes in flight (ffmpeg), so an abort can stop them. */
export const children = new Set();

export function ffmpeg(args, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("aborted"));
    const child = spawn("ffmpeg", ["-v", "error", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    children.add(child);
    const onAbort = () => child.kill();
    signal?.addEventListener("abort", onAbort, { once: true });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(new Error(`FFmpeg was not found. Install FFmpeg or set directorCut.ffmpegPath (${e.message}).`)));
    child.on("close", (code) => {
      children.delete(child);
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) return reject(new Error("aborted"));
      code === 0 ? resolve() : reject(new Error(`ffmpeg: ${err.trim().slice(-800)}`));
    });
  });
}

function hasAudio(file) {
  return new Promise((resolve) => {
    const child = spawn("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => resolve(false));
    child.on("close", () => resolve(out.trim().length > 0));
  });
}

/**
 * Renders `staged.dir` (see stage.mjs) into `output`. `onProgress(fraction)` gets 0..1. `scale` below 1 shrinks the video
 * after the render; `crf` sets the quality of that step and of the audio fix-up's video copy (copy keeps it).
 */
export async function renderStaged(staged, output, { signal, onProgress, quality = "standard", scale = 1, crf } = {}) {
  const { createRenderJob, executeRenderJob } = await import("@hyperframes/producer");
  const raw = path.join(staged.dir, "raw.mp4");
  const job = createRenderJob({ fps: staged.props.fps, quality, format: "mp4", logger: QUIET_LOGGER, ...(Number.isFinite(crf) && scale === 1 ? { crf } : {}) });
  await executeRenderJob(
    job,
    staged.dir,
    raw,
    (j) => {
      const p = Number(j?.progress);
      if (Number.isFinite(p)) onProgress?.(Math.max(0, Math.min(1, p / 100)));
    },
    signal,
  );
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const audio = await hasAudio(raw);
  const seconds = String(staged.props.durationInFrames / staged.props.fps);
  const args = ["-i", raw];
  if (!audio) args.push("-f", "lavfi", "-t", seconds, "-i", "anullsrc=r=44100:cl=stereo");
  args.push("-map", "0:v:0", "-map", audio ? "0:a:0" : "1:a:0");
  if (scale !== 1) args.push("-vf", `scale=trunc(iw*${scale}/2)*2:-2`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", String(Number.isFinite(crf) ? crf : 28), "-preset", "veryfast");
  else args.push("-c:v", "copy");
  args.push("-c:a", "libmp3lame", "-b:a", "160k", "-ar", "44100", "-ac", "2", "-t", seconds, "-movflags", "+faststart", output);
  await ffmpeg(args, signal);
  return output;
}
