#!/usr/bin/env node
// Checks one scene and renders its still.
//
//   node check-scene.mjs <scene-dir> [--no-still] [--frame N]
//   node check-scene.mjs <scene-dir> --frames 15,45:j,90:j
//
// <scene-dir> holds scene.html, props.json and optionally scene.js (see lib/stage.mjs). Steps:
//   input  scene.html and props.json are there and props.json is valid
//   lint   the HyperFrames linter on the staged page; an error fails the step, a warning is returned in `warnings`
//   still  still.png of one frame (default: the middle one), drawn by HyperFrames
// Prints one JSON line:
//   {"ok": true, "still": "...", "durationInFrames": 123, "warnings": [{file, line, column, message}]}
//   {"ok": false, "stage": "input|lint|still|aborted", "errors": [{file, line, column, message}]}
// --frames renders those frames into <scene>/check for the layout checks: a PNG each, a JPEG at two thirds size for a
// frame marked ":j", and a probe of the page (text boxes, font sizes, live-detail marks; see src/kit/Probe.tsx):
//   {"ok": true, "frames": [{frame, png, jpg?, probe?}]}
// Exit 0 ok, 1 failed, 2 usage error, 130 aborted by SIGTERM or SIGINT.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { HYPERFRAMES_CLI, QUIET_ENV, RUNTIME, StageError, activeWork, removeActiveWork, stageScene } from "./lib/stage.mjs";

const issue = (file, message, line = 0, column = 0) => ({ file, line, column, message });
// The extension sets PLAYWRIGHT_BROWSERS_PATH; a dev checkout keeps its Chromium in runtime/.browsers.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(path.join(RUNTIME, ".browsers"))) process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(RUNTIME, ".browsers");
const controller = new AbortController();
const children = new Set();

// ---------------------------------------------------------------------- lint
/** Line (1-based) in `text` where `snippet` starts, or 0. */
function lineOf(text, snippet) {
  if (!snippet) return 0;
  const probe = String(snippet).split("\n")[0].trim().slice(0, 80);
  if (!probe) return 0;
  const i = text.indexOf(probe);
  if (i < 0) return 0;
  return text.slice(0, i).split("\n").length;
}

/**
 * Lints the staged page. Findings in index.html are moved to scene.html when they point into the scene markup; the
 * rest of the page is ours, so a finding there names the page.
 */
export async function lintStaged(staged, sceneDir) {
  const { lintHyperframeHtml } = await import("@hyperframes/lint");
  const one = await lintHyperframeHtml(staged.lintHtml, { filePath: path.join(staged.dir, "index.html") });
  const result = { results: [{ file: "index.html", result: one }] };
  const markup = fs.readFileSync(path.join(sceneDir, "scene.html"), "utf8").replace(/\r\n/g, "\n");
  const script = fs.existsSync(path.join(sceneDir, "scene.js")) ? fs.readFileSync(path.join(sceneDir, "scene.js"), "utf8") : "";
  const errors = [];
  const warnings = [];
  for (const entry of result.results ?? []) {
    for (const f of entry.result?.findings ?? []) {
      if (f.severity === "info") continue;
      let file = "scene.html";
      let line = lineOf(markup, f.snippet);
      if (!line && script && lineOf(script, f.snippet)) {
        file = "scene.js";
        line = lineOf(script, f.snippet);
      }
      if (!line && Number.isFinite(f.line) && f.line >= staged.markupLine) line = f.line - staged.markupLine + 1;
      const where = f.selector ? ` (${f.selector})` : "";
      const fix = f.fixHint ? ` Fix: ${f.fixHint}` : "";
      const item = issue(file, `${f.code}: ${f.message}${where}${fix}`, line);
      (f.severity === "error" ? errors : warnings).push(item);
    }
  }
  return { errors, warnings };
}

// --------------------------------------------------------------- snapshots
function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HYPERFRAMES_CLI, ...args], { env: { ...process.env, ...QUIET_ENV }, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      children.delete(child);
      if (controller.signal.aborted) return reject(new Error("aborted"));
      let json;
      const start = out.indexOf("{");
      try {
        json = JSON.parse(out.slice(start));
      } catch {
        /* not JSON */
      }
      if (code === 0 && json?.ok !== false) resolve(json);
      else reject(new Error(json?.error?.message || (err || out).trim().slice(-1500) || `hyperframes ${args[0]} exit ${code}`));
    });
  });
}

/** PNGs of these frames (numbers), drawn by HyperFrames. Returns paths in the same order. */
export async function snapshotFrames(staged, frames, outDir) {
  const fps = staged.props.fps;
  const times = frames.map((f) => Math.round((f / fps) * 10000) / 10000);
  const shotDir = fs.mkdtempSync(path.join(staged.dir, "snap-"));
  const res = await runCli(["snapshot", staged.dir, "--at", times.join(","), "--no-end", "--json", "-o", shotDir]);
  const shots = (res?.frames ?? []).map((f) => f.path);
  if (shots.length !== frames.length) throw new Error(`hyperframes snapshot gave ${shots.length} frames for ${frames.length} times`);
  fs.mkdirSync(outDir, { recursive: true });
  return shots.map((p, i) => {
    const target = path.join(outDir, `f${String(frames[i]).padStart(5, "0")}.png`);
    fs.copyFileSync(p, target);
    return target;
  });
}

/** A JPEG at two thirds size, for a critic that can see. Uses FFmpeg, which HyperFrames needs anyway. */
function toJpeg(png, jpg) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-v", "error", "-y", "-i", png, "-vf", "scale=trunc(iw*2/3/2)*2:-2", "-q:v", "4", jpg], { stdio: ["ignore", "ignore", "pipe"] });
    children.add(child);
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(new Error(`FFmpeg was not found (${e.message})`)));
    child.on("close", (code) => {
      children.delete(child);
      code === 0 ? resolve(jpg) : reject(new Error(`ffmpeg: ${err.trim().slice(-400)}`));
    });
  });
}

/** Probes of these frames: the staged page in Chromium, the scene drawn at each frame, DC.probe() read back. */
export async function probeFrames(staged, frames) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  controller.signal.addEventListener("abort", () => browser.close().catch(() => {}), { once: true });
  try {
    const page = await browser.newPage({ viewport: { width: staged.props.width | 0, height: staged.props.height | 0 } });
    const problems = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
    page.on("requestfailed", (r) => problems.push(`${r.url()}: ${r.failure()?.errorText}`));
    await page.goto(pathToFileURL(path.join(staged.dir, "index.html")).href, { waitUntil: "load" });
    await page.waitForFunction(() => typeof window.DC === "object" && !!(window.__timelines && window.__timelines.scene), null, { timeout: 15000 }).catch((e) => {
      if (process.env.DC_DEBUG) console.error(e);
      throw new Error(`the scene did not start: ${problems.join("; ") || "no timeline registered"}`);
    });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    const out = [];
    for (const f of frames) out.push(await page.evaluate((frame) => window.DC.probe(frame), f));
    return out;
  } finally {
    await browser.close().catch(() => {});
  }
}

// ----------------------------------------------------------------------- run
const clampFrame = (f, props) => Math.min(Math.max(0, Math.round(props.durationInFrames) - 1), Math.max(0, Math.floor(f)));

export async function run(sceneDir, { still = true, frame } = {}) {
  const dir = path.resolve(sceneDir);
  const fail = (stage, errors) => ({ ok: false, stage, errors });
  let staged;
  try {
    staged = stageScene(dir);
  } catch (err) {
    if (err instanceof StageError) return fail("input", [issue(err.file, err.message)]);
    throw err;
  }
  try {
    const { errors, warnings } = await lintStaged(staged, dir);
    if (errors.length) return fail("lint", errors);
    const result = { ok: true, durationInFrames: staged.props.durationInFrames, warnings };
    if (still) {
      const at = clampFrame(frame ?? staged.props.durationInFrames / 2, staged.props);
      try {
        const [png] = await snapshotFrames(staged, [at], path.join(staged.dir, "still"));
        const target = path.join(dir, "still.png");
        fs.copyFileSync(png, target);
        result.still = target;
      } catch (err) {
        if (controller.signal.aborted) throw err;
        return fail("still", [issue("", String(err.message || err).slice(0, 2000))]);
      }
    }
    return result;
  } finally {
    staged.cleanup();
  }
}

export async function runFrames(sceneDir, jobs) {
  const dir = path.resolve(sceneDir);
  let staged;
  try {
    staged = stageScene(dir);
  } catch (err) {
    if (err instanceof StageError) return { ok: false, stage: "input", errors: [issue(err.file, err.message)] };
    throw err;
  }
  try {
    const frames = jobs.map((j) => clampFrame(j.frame, staged.props));
    const outDir = path.join(dir, "check");
    const pngs = await snapshotFrames(staged, frames, outDir);
    let probes = [];
    try {
      probes = await probeFrames(staged, frames);
    } catch (err) {
      if (controller.signal.aborted) throw err;
      if (process.env.DC_DEBUG) console.error(err);
      probes = [];
    }
    const out = [];
    for (let i = 0; i < frames.length; i++) {
      const item = { frame: frames[i], png: pngs[i], ...(probes[i] ? { probe: probes[i] } : {}) };
      if (jobs[i].jpeg) item.jpg = await toJpeg(pngs[i], pngs[i].replace(/\.png$/, ".jpg"));
      out.push(item);
    }
    return { ok: true, frames: out };
  } catch (err) {
    if (controller.signal.aborted) throw err;
    return { ok: false, stage: "frames", errors: [issue("", String(err.message || err).slice(0, 1500))] };
  } finally {
    staged.cleanup();
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const dir = args.find((a, i) => !a.startsWith("--") && !["--frame", "--frames"].includes(args[i - 1]));
  if (!dir) {
    console.log(JSON.stringify({ ok: false, stage: "input", errors: [issue("", "usage: check-scene.mjs <scene-dir> [--no-still] [--frame N] [--frames 15,45:j]")] }));
    process.exit(2);
  }
  let aborted = false;
  let running = Promise.resolve();
  const onSignal = async () => {
    if (aborted) return;
    aborted = true;
    controller.abort();
    for (const c of children) c.kill();
    await Promise.race([running.catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    removeActiveWork();
    const line = { ok: false, stage: "aborted", errors: [issue("", "aborted")] };
    process.stdout.write(JSON.stringify(line) + "\n", () => process.exit(130));
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  const fi = args.indexOf("--frame");
  const fr = args.indexOf("--frames");
  if (fr >= 0) {
    const jobs = String(args[fr + 1] || "")
      .split(",")
      .filter(Boolean)
      .map((s) => ({ frame: Number(s.split(":")[0]), jpeg: s.endsWith(":j") }))
      .filter((j) => Number.isFinite(j.frame));
    running = runFrames(dir, jobs);
  } else running = run(dir, { still: !args.includes("--no-still"), frame: fi >= 0 ? Number(args[fi + 1]) : undefined });
  let res;
  try {
    res = await running;
  } catch (err) {
    res = { ok: false, stage: aborted ? "aborted" : "still", errors: [issue("", String(err?.message || err).slice(0, 1500))] };
  }
  if (!aborted) {
    if (activeWork.size) removeActiveWork();
    process.stdout.write(JSON.stringify(res) + "\n", () => process.exit(res.ok ? 0 : 1));
  }
}
