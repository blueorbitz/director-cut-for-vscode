import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RENDER = path.join(ROOT, "render.mjs");
const GOOD = path.join(ROOT, "test", "fixtures", "good");

function run(manifest) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-render-"));
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, JSON.stringify(manifest));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RENDER, file], { cwd: ROOT });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("close", (code) => {
      fs.rmSync(dir, { recursive: true, force: true }), resolve({ code, lines: out.split("\n").filter(Boolean).map((l) => JSON.parse(l)) });
    });
  });
}

test("an empty storyboard gives an error line and exit 1", async () => {
  const { code, lines } = await run({ output: path.join(os.tmpdir(), "x.mp4"), fps: 30, width: 1280, height: 720, scenes: [] });
  assert.equal(code, 1);
  assert.equal(lines.at(-1).type, "error");
});

test("renders a one-scene storyboard to an mp4 with progress lines", async () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dc-final-out-")), "final.mp4");
  const props = JSON.parse(fs.readFileSync(path.join(GOOD, "props.json"), "utf8"));
  const { code, lines } = await run({
    output: out, fps: 30, width: 1280, height: 720,
    scenes: [{ id: "intro", file: path.join(GOOD, "Scene.tsx"), props }],
  });
  assert.equal(code, 0, JSON.stringify(lines.slice(-3)));
  assert.ok(lines.some((l) => l.type === "progress" && l.stage === "rendering"));
  assert.equal(lines.at(-1).type, "done");
  assert.ok(fs.statSync(out).size > 1000);
});

test("SIGTERM stops a render and exits 130", { skip: process.platform === "win32" ? "Windows has no catchable SIGTERM" : false }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-render-term-"));
  const props = JSON.parse(fs.readFileSync(path.join(GOOD, "props.json"), "utf8"));
  const file = path.join(dir, "m.json");
  fs.writeFileSync(file, JSON.stringify({ output: path.join(dir, "f.mp4"), fps: 30, width: 1280, height: 720, scenes: [{ id: "a", file: path.join(GOOD, "Scene.tsx"), props }] }));
  const child = spawn(process.execPath, [RENDER, file], { cwd: ROOT });
  await new Promise((r) => child.stdout.on("data", () => r()));
  child.kill("SIGTERM");
  assert.equal(await new Promise((r) => child.on("close", r)), 130);
});
