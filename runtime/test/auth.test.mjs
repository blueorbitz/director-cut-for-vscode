import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUTH = path.join(ROOT, "auth.mjs");
const LOCAL_BROWSERS = path.join(ROOT, ".browsers");

let server, base, tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dc-auth-"));
  server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=abc123; Path=/" });
    res.end("<!doctype html><title>login</title><input type=password>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Start auth.mjs; resolves once it prints "ready". */
async function start(name, extraInput = {}) {
  const statePath = path.join(tmp, name, "nested", "state.json");
  const file = path.join(tmp, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ loginUrl: base + "/login", statePath, ...extraInput }));
  const env = { ...process.env, DC_AUTH_HEADLESS: "1" };
  if (!env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(LOCAL_BROWSERS)) env.PLAYWRIGHT_BROWSERS_PATH = LOCAL_BROWSERS;
  const child = spawn(process.execPath, [AUTH, file], { cwd: ROOT, env });
  const lines = [];
  let buf = "";
  let onReady;
  const ready = new Promise((r) => (onReady = r));
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      lines.push(line);
      if (line.type === "ready") onReady();
    }
  });
  const closed = new Promise((r) => child.on("close", (code) => r(code)));
  await Promise.race([ready, closed.then(() => assert.fail("exited before ready: " + JSON.stringify(lines)))]);
  return { child, lines, closed, statePath };
}

test("save writes the storage state and exits 0", async () => {
  const s = await start("save");
  s.child.stdin.write(JSON.stringify({ cmd: "save" }) + "\n");
  assert.equal(await s.closed, 0);
  assert.deepEqual(s.lines.map((l) => l.type), ["ready", "saved"]);
  assert.equal(s.lines[1].path, s.statePath);
  const state = JSON.parse(fs.readFileSync(s.statePath, "utf8"));
  assert.ok(Array.isArray(state.cookies));
  assert.ok(state.cookies.some((c) => c.name === "sid"));
  // the cookie value never appears on stdout
  assert.ok(!JSON.stringify(s.lines).includes("abc123"));
});

test("cancel does not write the state file and exits 3", async () => {
  const s = await start("cancel");
  s.child.stdin.write(JSON.stringify({ cmd: "cancel" }) + "\n");
  assert.equal(await s.closed, 3);
  assert.deepEqual(s.lines.map((l) => l.type), ["ready", "cancelled"]);
  assert.ok(!fs.existsSync(s.statePath));
});

test("closing stdin counts as cancel", async () => {
  const s = await start("eof");
  s.child.stdin.end();
  assert.equal(await s.closed, 3);
  assert.ok(!fs.existsSync(s.statePath));
});

test("bad input prints an error and exits 1", async () => {
  const file = path.join(tmp, "bad.json");
  fs.writeFileSync(file, JSON.stringify({ loginUrl: "file:///etc/passwd", statePath: path.join(tmp, "x.json") }));
  const child = spawn(process.execPath, [AUTH, file], { cwd: ROOT });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const code = await new Promise((r) => child.on("close", r));
  assert.equal(code, 1);
  assert.equal(JSON.parse(out.trim()).type, "error");
});
