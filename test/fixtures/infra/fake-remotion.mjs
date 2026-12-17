// Mimics bundle-scene.mjs (node bundle-scene.mjs <dir>), preview.mjs and render.mjs (node x.mjs <input.json>).
import fs from "node:fs";
const say = (o) => console.log(JSON.stringify(o));
const arg = process.argv[2];
const mode = process.env.FAKE_MODE || "ok";
const isDir = fs.statSync(arg).isDirectory();
if (mode === "hang") {
  say({ type: "progress", percent: 1, stage: "bundling" });
  setInterval(() => {}, 1000);
} else if (isDir) {
  if (mode === "ok") {
    say({ ok: true, bundle: arg + "/scene.bundle.mjs", still: arg + "/still.png", durationInFrames: 90 });
  } else {
    say({ ok: false, stage: "typecheck", errors: [{ file: "Scene.tsx", line: 3, column: 7, message: "bad type" }] });
    process.exit(1);
  }
} else {
  const input = JSON.parse(fs.readFileSync(arg, "utf8"));
  if (mode === "ok") {
    say({ type: "progress", percent: 10, stage: "bundling" });
    say({ type: "progress", percent: 60, stage: "rendering" });
    const output = input.output;
    fs.mkdirSync(output.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
    fs.writeFileSync(output, "mp4 " + JSON.stringify({ scale: input.scale, crf: input.crf, scenes: input.scenes?.length }));
    say({ type: "done", output });
  } else {
    say({ type: "error", message: "render exploded" });
    process.exit(1);
  }
}
