#!/usr/bin/env node
// Downloads the Chrome that HyperFrames renders with, if it is not there yet, and prints where it is:
//   {"type":"done","browser":"hyperframes","path":"..."}   or   {"type":"error","message":"..."}
// Capture (capture.mjs, auth.mjs) keeps its own Playwright Chromium; this does not touch it.
import { spawn } from "node:child_process";
import { HYPERFRAMES_CLI, QUIET_ENV } from "./lib/stage.mjs";

const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");

function cli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HYPERFRAMES_CLI, ...args], { env: { ...process.env, ...QUIET_ENV }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error((err || out).trim().slice(-1500) || `exit ${code}`))));
  });
}

try {
  await cli(["browser", "ensure"]);
  const file = (await cli(["browser", "path"])).split(/\r?\n/).pop();
  say({ type: "done", browser: "hyperframes", path: file });
  process.exitCode = 0;
} catch (err) {
  say({ type: "error", message: String(err?.message || err) });
  process.exitCode = 1;
}
