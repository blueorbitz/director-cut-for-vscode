#!/usr/bin/env node
// Renders one sample scene of each kind (card, faux screen, recorded clip, camera move) and writes their stills to
// runtime/test/out/stills, so a person can look at them. No model is called.
//
//   node test/sample-stills.mjs          (FFmpeg on PATH, or DC_FFMPEG_DIR set)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { RUNTIME, attr, ensureBundle, hasFfmpeg, NO_FFMPEG } from "./helpers/env.mjs";
import { run } from "../check-scene.mjs";

if (!hasFfmpeg()) {
  console.error(NO_FFMPEG);
  process.exit(1);
}
ensureBundle();

const OUT = path.join(RUNTIME, "test", "out", "stills");
const EX = path.join(RUNTIME, "..", "skills", "scene-builder", "examples");
const props = (over = {}) => ({
  id: "sample", title: "Director's Cut", brand: { name: "Acme", color: "#2563eb" },
  fps: 30, width: 1920, height: 1080, audioSeconds: 0, padding: 0.6, durationInFrames: 240, audio: "",
  cues: [{ start: 0.3, end: 7.5, text: "This is how a sample scene looks." }], ...over,
});

/** A 1920x1080 clip with a moving test pattern and a frame counter, standing in for a Playwright recording. */
function clip(dir) {
  const file = path.join(dir, "clip.webm");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=25:duration=8", "-c:v", "libvpx", "-b:v", "2M", file]);
  return "clip.webm";
}

const samples = {
  card: { html: `<dc-scene-frame><dc-card-stage brand="$scene.brand"><dc-stat-card value="87%" label="Builds that pass first try" delta="+12 points" note="Across the last 30 days"></dc-stat-card></dc-card-stage></dc-scene-frame>`, frame: 75 },
  "faux-table": { html: fs.readFileSync(path.join(EX, "faux-table.html.txt"), "utf8"), js: fs.readFileSync(path.join(EX, "faux-table.js.txt"), "utf8"), frame: 190 },
  "faux-dashboard": { html: fs.readFileSync(path.join(EX, "faux-dashboard.html.txt"), "utf8"), js: fs.readFileSync(path.join(EX, "faux-dashboard.js.txt"), "utf8"), frame: 150 },
  record: {
    html: fs.readFileSync(path.join(EX, "record.html.txt"), "utf8"),
    js: fs.readFileSync(path.join(EX, "record.js.txt"), "utf8"),
    frame: 75,
    clip: true,
    props: { events: [{ t: 2, action: "click", box: [700, 400, 300, 120], center: [850, 460] }, { t: 4.5, action: "type", box: [600, 700, 700, 80], center: [950, 740], chars: 10 }] },
  },
  "camera-move": {
    html: `<dc-scene-frame captions="false"><div style="position:absolute;inset:0;background:#0f172a"><dc-camera moves='${attr([{ kind: "pushIn", at: [1300, 400], from: 0.5, to: 3.5, scale: 1.5 }])}'><div style="position:absolute;left:1100px;top:300px;width:400px;height:200px;border-radius:24px;background:linear-gradient(90deg,#2563eb,#22c55e);color:#fff;font-size:56px;display:flex;align-items:center;justify-content:center">Push in</div></dc-camera></div></dc-scene-frame>`,
    frame: 60,
  },
};

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const [name, s] of Object.entries(samples)) {
  const dir = path.join(OUT, `_${name}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "scene.html"), s.html);
  if (s.js) fs.writeFileSync(path.join(dir, "scene.js"), s.js);
  fs.writeFileSync(path.join(dir, "props.json"), JSON.stringify(props({ ...(s.props ?? {}), ...(s.clip ? { clip: clip(dir) } : {}) })));
  const res = await run(dir, { frame: s.frame });
  if (!res.ok) {
    console.error(name, JSON.stringify(res));
    process.exitCode = 1;
    continue;
  }
  const target = path.join(OUT, `${name}.png`);
  fs.copyFileSync(res.still, target);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(target);
}
