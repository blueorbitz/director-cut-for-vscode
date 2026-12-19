// Spike S1 (scene-polish): does an event time `t` in events.json match the same time in the clip,
// and does the contain mapping put a bbox on the right pixels?
//
//   node scripts/spikes/clip-events.mjs
//
// Records a page whose body turns red at a click (and draws a green box at the button), then reads the clip with the
// bundled ffmpeg and prints: click time from events.json, first red frame time in the clip, and the clip size.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "remotion");
const CAPTURE = path.join(ROOT, "capture.mjs");
const FFMPEG = path.join(ROOT, "node_modules", "@remotion", "compositor-win32-x64-msvc", "ffmpeg.exe");
const FFPROBE = path.join(ROOT, "node_modules", "@remotion", "compositor-win32-x64-msvc", "ffprobe.exe");
const VP = { width: 640, height: 360 };

const PAGE = `<!doctype html><body style="margin:0;background:#fff"><button id="go" style="position:absolute;left:400px;top:200px;width:120px;height:50px">Go</button>
<script>document.getElementById('go').addEventListener('click',()=>{document.body.style.background='#f00'})</script></body>`;

const server = http.createServer((_, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(PAGE);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dc-s1-"));
const outDir = path.join(tmp, "out");
const input = path.join(tmp, "in.json");
fs.writeFileSync(
  input,
  JSON.stringify({ url: base, viewport: VP, outDir, steps: [{ action: "goto", url: base }, { action: "wait", ms: 1200 }, { action: "click", selector: "#go" }, { action: "wait", ms: 1200 }] }),
);
await new Promise((resolve) => {
  const env = { ...process.env };
  if (!env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(path.join(ROOT, ".browsers"))) env.PLAYWRIGHT_BROWSERS_PATH = path.join(ROOT, ".browsers");
  const c = spawn(process.execPath, [CAPTURE, input], { cwd: ROOT, env, stdio: ["ignore", "inherit", "inherit"] });
  c.on("close", resolve);
});
server.close();

const events = JSON.parse(fs.readFileSync(path.join(outDir, "events.json"), "utf8"));
const click = events.events.find((e) => e.action === "click");
const clip = path.join(outDir, "clip.webm");

const probe = spawnSync(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate:format=duration", "-of", "json", clip], { encoding: "utf8" });
const info = JSON.parse(probe.stdout);
const FPS = 25;
// One 1x1 RGB pixel per frame, averaged over the whole frame: the red flip shows as R high, G low.
const framesDir = path.join(tmp, "frames");
fs.mkdirSync(framesDir);
const raw = spawnSync(FFMPEG, ["-v", "error", "-i", clip, "-vf", "scale=1:1:flags=area,format=rgb24", "-r", String(FPS), "-f", "image2", path.join(framesDir, "f%05d.png")], { encoding: "utf8" });
if (raw.status !== 0) console.log("ffmpeg said:", raw.stderr.slice(0, 400));
// A 1x1 rgb24 PNG: the single IDAT inflates to filter byte + R, G, B.
const pixelOf = (file) => {
  const b = fs.readFileSync(file);
  let o = 8;
  while (o < b.length) {
    const len = b.readUInt32BE(o);
    if (b.toString("ascii", o + 4, o + 8) === "IDAT") {
      const px = zlib.inflateSync(b.subarray(o + 8, o + 8 + len));
      return [px[1], px[2], px[3]];
    }
    o += 12 + len;
  }
  return [0, 0, 0];
};
const files = fs.readdirSync(framesDir).sort();
const buf = Buffer.alloc(files.length * 3);
files.forEach((f, i) => Buffer.from(pixelOf(path.join(framesDir, f))).copy(buf, i * 3));
let firstRed = -1;
for (let i = 0; i + 2 < buf.length; i += 3) {
  if (buf[i] > 200 && buf[i + 1] < 90) {
    firstRed = i / 3 / FPS;
    break;
  }
}if (process.env.S1_DEBUG) {
  const rows = [];
  for (let i = 0; i + 2 < buf.length; i += 15) rows.push(`${(i / 3 / FPS).toFixed(2)}s rgb(${buf[i]},${buf[i + 1]},${buf[i + 2]})`);
  console.log(rows.join("\n"));
}
const out = {
  clipSize: info.streams[0] && { width: info.streams[0].width, height: info.streams[0].height },
  clipSeconds: Number(info.format.duration),
  viewport: events.viewport,
  clickEventT: click.t,
  clickBbox: click.bbox,
  firstRedFrameSeconds: firstRed,
  offsetSeconds: firstRed - click.t,
};
console.log(JSON.stringify(out, null, 2));
fs.rmSync(tmp, { recursive: true, force: true });
