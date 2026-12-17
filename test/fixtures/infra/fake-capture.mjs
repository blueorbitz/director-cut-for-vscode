// Mimics remotion/capture.mjs: node capture.mjs <input.json>. Behaviour chosen by FAKE_MODE.
import fs from "node:fs";
import path from "node:path";
const say = (o) => console.log(JSON.stringify(o));
const input = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const mode = process.env.FAKE_MODE || "ok";
if (mode === "hang") {
  say({ type: "progress", percent: 1, stage: "started" });
  setInterval(() => {}, 1000);
} else if (mode === "login") {
  say({ type: "error", code: "LOGIN_REQUIRED", message: "redirected to /login" });
  process.exit(42);
} else if (mode === "refused") {
  say({ type: "error", code: "SECRET_FIELD_REFUSED", message: "refused to type into #password" });
  process.exit(1);
} else if (mode === "crash") {
  console.error("TypeError: boom at capture.mjs:10");
  process.exit(1);
} else {
  say({ type: "progress", percent: 50, stage: "step 1/2: goto" });
  fs.mkdirSync(input.outDir, { recursive: true });
  const clip = path.join(input.outDir, "clip.webm");
  const still = path.join(input.outDir, "still.png");
  const events = path.join(input.outDir, "events.json");
  fs.writeFileSync(clip, "c");
  fs.writeFileSync(still, "s");
  fs.writeFileSync(events, JSON.stringify({ input, cwd: process.cwd(), browsers: process.env.PLAYWRIGHT_BROWSERS_PATH }));
  say({ type: "done", clip, still, events });
}
