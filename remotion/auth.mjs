#!/usr/bin/env node
// Interactive sign-in. Opens a headed browser on a login page, waits for the
// extension to say "save", then stores the session as a Playwright storageState file.
//
//   node auth.mjs <input.json>        input: { loginUrl, statePath, viewport? }
//
// stdout, one JSON object per line: {"type":"ready"}, then {"type":"saved","path":...},
// {"type":"cancelled"} or {"type":"error","message":...}.
// stdin, one JSON object per line: {"cmd":"save"} or {"cmd":"cancel"}.
// Exit codes: 0 saved, 1 error, 3 cancelled (or browser closed by the user), 130 aborted.
// The state file is never read or printed here.
// DC_AUTH_HEADLESS=1 runs the browser headless. It exists for tests only.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";

const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const exit = (code) => process.stdout.write("", () => process.exit(code));

function readInput(file) {
  if (!file) throw new Error("usage: auth.mjs <input.json>");
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`cannot read input JSON: ${err.message}`);
  }
  if (!raw?.loginUrl || typeof raw.loginUrl !== "string") throw new Error("input.loginUrl is required");
  if (!raw.statePath || typeof raw.statePath !== "string") throw new Error("input.statePath is required");
  const u = new URL(raw.loginUrl);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("loginUrl must be http(s)");
  const vp = raw.viewport || { width: 1280, height: 800 };
  return { loginUrl: u.href, statePath: path.resolve(raw.statePath), viewport: { width: vp.width, height: vp.height } };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  let browser = null;
  let finished = false;
  const finish = async (line, code) => {
    if (finished) return;
    finished = true;
    if (line) say(line);
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    exit(code);
  };
  const onSignal = () => {
    // closing the browser first would race with the "disconnected" handler
    finish({ type: "error", code: "ABORTED", message: "aborted" }, 130);
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);

  try {
    const input = readInput(process.argv[2]);
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: process.env.DC_AUTH_HEADLESS === "1" });
    const context = await browser.newContext({ viewport: input.viewport });
    const page = await context.newPage();
    browser.on("disconnected", () => finish({ type: "cancelled" }, 3));
    await page.goto(input.loginUrl, { waitUntil: "domcontentloaded" });
    say({ type: "ready" });

    const rl = readline.createInterface({ input: process.stdin });
    rl.on("line", async (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg?.cmd === "save") {
        try {
          fs.mkdirSync(path.dirname(input.statePath), { recursive: true });
          await context.storageState({ path: input.statePath });
          await finish({ type: "saved", path: input.statePath }, 0);
        } catch (err) {
          await finish({ type: "error", message: String(err?.message || err).split("\n")[0].slice(0, 500) }, 1);
        }
      } else if (msg?.cmd === "cancel") {
        await finish({ type: "cancelled" }, 3);
      }
    });
    rl.on("close", () => finish({ type: "cancelled" }, 3));
  } catch (err) {
    await finish({ type: "error", message: String(err?.message || err).split("\n")[0].slice(0, 500) }, 1);
  }
}
