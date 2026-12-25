// Mimics check-scene.mjs (node check-scene.mjs <dir> [--no-still] [--frames ...]), preview.mjs and render.mjs
// (node x.mjs <input.json>). Behaviour chosen by FAKE_MODE: ok, lint, fail, hang.
import fs from "node:fs";
const say = (o) => console.log(JSON.stringify(o));
const arg = process.argv[2];
const mode = process.env.FAKE_MODE || "ok";
const isDir = fs.statSync(arg).isDirectory();
if (mode === "hang") {
  say({ type: "progress", percent: 1, stage: "preparing" });
  setInterval(() => {}, 1000);
} else if (isDir) {
  const noStill = process.argv.includes("--no-still");
  if (mode === "ok") {
    say({ ok: true, durationInFrames: 90, warnings: [], ...(noStill ? {} : { still: arg + "/still.png" }) });
  } else if (mode === "lint") {
    say({ ok: false, stage: "lint", errors: [{ file: "scene.html", line: 3, column: 0, message: "invalid_inline_script_syntax: bad Fix: fix it" }, { file: "", line: 0, column: 0, message: "missing_timeline_registry: no timeline" }] });
    process.exit(1);
  } else {
    say({ ok: false, stage: "still", errors: [{ file: "", line: 0, column: 0, message: "snapshot exploded" }] });
    process.exit(1);
  }
} else {
  const input = JSON.parse(fs.readFileSync(arg, "utf8"));
  if (mode === "ok") {
    say({ type: "progress", percent: 10, stage: "preparing" });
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
