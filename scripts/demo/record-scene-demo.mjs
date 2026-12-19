// Makes two preview videos of the same recorded clip, to compare the camera by eye (scene-polish T2.8). No model call.
//
//   node scripts/demo/record-scene-demo.mjs [outDir]      (default docs/shots/record)
//
// 1. records a small local page with remotion/capture.mjs (clicks and typing), 1920x1080
// 2. builds scene A with <AutoCamera> and overlays, scene B the old way with one <Zoom>
// 3. renders both as full size preview MP4s with remotion/preview.mjs
// Needs the runtime (node_modules) and the Playwright browser, see scripts/spikes/RESULT.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const REMOTION = path.join(ROOT, "remotion");
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, "docs", "shots", "record"));
fs.mkdirSync(OUT, { recursive: true });

const PAGE = `<!doctype html><meta charset="utf-8"><title>Acme Console</title>
<style>
*{box-sizing:border-box}body{margin:0;font:22px system-ui,Segoe UI,sans-serif;background:#f4f5f7;color:#1f2937;display:flex;height:100vh}
nav{width:300px;background:#111827;color:#cbd5e1;padding:32px 24px}nav b{display:block;color:#fff;font-size:28px;margin-bottom:32px}
nav a{display:block;padding:14px 16px;border-radius:10px;margin-bottom:6px}nav a.on{background:#1f2937;color:#fff}
main{flex:1;padding:40px 56px}h1{margin:0 0 24px;font-size:40px}
.bar{display:flex;gap:16px;margin-bottom:28px}input{flex:1;font:inherit;padding:16px 20px;border:2px solid #d1d5db;border-radius:12px}
button{font:inherit;font-weight:600;background:#2563eb;color:#fff;border:0;border-radius:12px;padding:16px 28px}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px #0002}
th,td{text-align:left;padding:20px 24px;border-bottom:1px solid #eef0f3}th{color:#6b7280;font-weight:600}
tr.row{cursor:pointer}tr.sel td{background:#eaf1ff}.pill{padding:4px 14px;border-radius:99px;background:#dcfce7;color:#166534;font-size:18px}
#detail{margin-top:28px;background:#fff;border-radius:16px;padding:28px 32px;box-shadow:0 1px 3px #0002;display:none}
#toast{position:fixed;right:48px;bottom:48px;background:#111827;color:#fff;padding:20px 28px;border-radius:14px;display:none}
</style>
<nav><b>Acme</b><a>Overview</a><a class="on">Projects</a><a>Billing</a><a>Settings</a></nav>
<main><h1>Projects</h1>
<div class="bar"><input id="search" placeholder="Search projects"><button id="new">New project</button></div>
<table><tr><th>Name</th><th>Owner</th><th>Status</th></tr>
<tr class="row" id="row-1"><td>billing-service</td><td>Platform</td><td><span class="pill">Healthy</span></td></tr>
<tr class="row" id="row-2"><td>checkout-web</td><td>Growth</td><td><span class="pill">Healthy</span></td></tr>
<tr class="row" id="row-3"><td>search-indexer</td><td>Data</td><td><span class="pill">Healthy</span></td></tr>
<tr class="row" id="row-4"><td>notifications</td><td>Platform</td><td><span class="pill">Healthy</span></td></tr></table>
<div id="detail"><b>checkout-web</b><p>Last deploy 12 minutes ago by the Growth team. 3 environments, all green.</p></div>
<div id="toast">Project created</div></main>
<script>
document.querySelectorAll('.row').forEach(r=>r.onclick=()=>{document.querySelectorAll('.row').forEach(x=>x.classList.remove('sel'));r.classList.add('sel');document.getElementById('detail').style.display='block'});
document.getElementById('new').onclick=()=>{const t=document.getElementById('toast');t.style.display='block'};
</script>`;

const server = http.createServer((_, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(PAGE);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;
const work = fs.mkdtempSync(path.join(os.tmpdir(), "dc-demo-"));
const captureDir = path.join(work, "capture");

const runNode = (script, args) =>
  new Promise((resolve) => {
    const env = { ...process.env };
    if (!env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(path.join(REMOTION, ".browsers"))) env.PLAYWRIGHT_BROWSERS_PATH = path.join(REMOTION, ".browsers");
    const c = spawn(process.execPath, [script, ...args], { cwd: REMOTION, env, stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("close", (code) => resolve({ code, out }));
  });

const input = path.join(work, "capture.json");
fs.writeFileSync(
  input,
  JSON.stringify({
    url: base,
    viewport: { width: 1920, height: 1080 },
    outDir: captureDir,
    steps: [
      { action: "goto", url: base },
      { action: "wait", ms: 1200 },
      { action: "click", selector: "#row-2" },
      { action: "wait", ms: 2000 },
      { action: "click", selector: "#search" },
      { action: "type", selector: "#search", text: "billing" },
      { action: "wait", ms: 1800 },
      { action: "click", selector: "#new" },
      { action: "wait", ms: 2200 },
    ],
  }),
);
const cap = await runNode(path.join(REMOTION, "capture.mjs"), [input]);
server.close();
if (cap.code !== 0) {
  console.error("capture failed:\n" + cap.out.slice(-800));
  process.exit(1);
}

// events.json -> frame pixels with the same code the extension uses
const bundled = await build({ entryPoints: [path.join(ROOT, "src", "core", "clipEvents.ts")], bundle: true, format: "esm", write: false, platform: "node" });
const { normalizeEvents } = await import("data:text/javascript;base64," + Buffer.from(bundled.outputFiles[0].text).toString("base64"));
const events = normalizeEvents(JSON.parse(fs.readFileSync(path.join(captureDir, "events.json"), "utf8")), { width: 1920, height: 1080 });
console.log(`${events.length} events: ${events.map((e) => `${e.t.toFixed(1)}s ${e.action}`).join(", ")}`);

const lastT = events.reduce((m, e) => Math.max(m, e.t), 0);
const seconds = Math.ceil(lastT + 3);
const props = {
  id: "demo", title: "Record demo", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: seconds * 30, audio: "", cues: [], clip: "clip.webm", maskRegions: [], events,
};

const SCENE_A = fs.readFileSync(path.join(ROOT, "skills", "scene-builder", "examples", "record.tsx.txt"), "utf8");
const SCENE_B = `import React from "react";
import { SceneFrame, RecordedClip, Zoom, Callout, type SceneProps } from "@dc/kit";
export default function Scene(props: SceneProps) {
  return (
    <SceneFrame scene={props}>
      <Zoom focus={[960, 540]} scale={1.3} from={2} to={5}>
        <RecordedClip src={props.clip!} maskRegions={props.maskRegions}>
          <Callout text="Pick the project" x={400} y={220} from={1.5} to={4} />
        </RecordedClip>
      </Zoom>
    </SceneFrame>
  );
}
`;
for (const [name, code] of [["autocamera", SCENE_A], ["old-zoom", SCENE_B]]) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "Scene.tsx"), code);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(props));
  fs.copyFileSync(path.join(captureDir, "clip.webm"), path.join(dir, "clip.webm"));
  const out = path.join(OUT, `record-${name}.mp4`);
  const inp = path.join(work, `${name}.json`);
  fs.writeFileSync(inp, JSON.stringify({ sceneDir: dir, output: out }));
  const r = await runNode(path.join(REMOTION, "preview.mjs"), [inp]);
  console.log(name, r.code === 0 ? `ok ${(fs.statSync(out).size / 1e6).toFixed(1)} MB -> ${out}` : "failed\n" + r.out.slice(-600));
}
fs.rmSync(work, { recursive: true, force: true });
