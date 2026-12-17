// Mimics remotion/auth.mjs: node auth.mjs <input.json>; stdin takes {"cmd":"save"} or {"cmd":"cancel"}.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
const say = (o) => console.log(JSON.stringify(o));
const input = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const mode = process.env.FAKE_MODE || "ok";
if (mode === "fail-start") {
  say({ type: "error", message: "browser could not start" });
  process.exit(1);
}
say({ type: "ready" });
if (mode === "closed") setTimeout(() => { say({ type: "cancelled" }); process.exit(3); }, 100);
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const cmd = JSON.parse(line).cmd;
  if (cmd === "save") {
    fs.mkdirSync(path.dirname(input.statePath), { recursive: true });
    fs.writeFileSync(input.statePath, "{}");
    say({ type: "saved", path: input.statePath });
    process.exit(0);
  }
  say({ type: "cancelled" });
  process.exit(3);
});
rl.on("close", () => { say({ type: "cancelled" }); process.exit(3); });
