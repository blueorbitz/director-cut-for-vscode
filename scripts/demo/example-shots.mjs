// Renders stills of a skill example scene, to look at it (scene-polish T3.6, T3.8). No model call.
//
//   node scripts/demo/example-shots.mjs faux-table 20 90 190 [--out docs/shots/faux]
//
// The first argument is an example in skills/scene-builder/examples (faux-table: faux-table.html.txt and .js.txt). The rest are
// frame numbers at 30 fps. FFmpeg must be on PATH.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../runtime/check-scene.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const oi = args.indexOf("--out");
const out = path.resolve(oi >= 0 ? (args.splice(oi, 2)[1] ?? "") : path.join(ROOT, "docs", "shots", "faux"));
const [name, ...frames] = args;
if (!name || frames.length === 0) throw new Error("usage: example-shots.mjs <example> <frame>...");
fs.mkdirSync(out, { recursive: true });

const props = {
  id: "ex", title: "Example", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6,
  durationInFrames: 300, audio: "", cues: [],
};
for (const f of frames) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-ex-"));
  const ex = path.join(ROOT, "skills", "scene-builder", "examples", name);
  fs.copyFileSync(`${ex}.html.txt`, path.join(dir, "scene.html"));
  if (fs.existsSync(`${ex}.js.txt`)) fs.copyFileSync(`${ex}.js.txt`, path.join(dir, "scene.js"));
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(props));
  const res = await run(dir, { still: true, frame: Number(f) });
  if (!res.ok) {
    console.error(JSON.stringify(res, null, 1));
    process.exit(1);
  }
  const target = path.join(out, `${name}-f${f}.png`);
  fs.copyFileSync(res.still, target);
  console.log(target);
  fs.rmSync(dir, { recursive: true, force: true });
}
