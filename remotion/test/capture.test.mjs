import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const CAPTURE = path.join(ROOT, "capture.mjs");
// Chromium lives inside the worktree when PLAYWRIGHT_BROWSERS_PATH is not set.
const LOCAL_BROWSERS = path.join(ROOT, ".browsers");

const PAGES = {
  "/": `<!doctype html><title>home</title><body style="font:20px sans-serif">
    <h1>Home</h1><button id="go" onclick="document.title='clicked'">Go</button>
    <a id="next" href="/form">Form</a><a id="secret-page" href="/protected">Protected</a></body>`,
  "/form": `<!doctype html><title>form</title><body style="font:20px sans-serif">
    <input id="name" name="name" type="text">
    <input id="pw" name="pw" type="password">
    <input id="api" name="apiKey" type="text">
    <span data-secret id="sec">s3cret</span>
    <script>setTimeout(() => {
      const pw = document.getElementById('pw');
      fetch('/report', { method: 'POST', body: JSON.stringify({
        hasStyle: !!document.querySelector('style[data-dc-mask]'),
        pwFilter: getComputedStyle(pw).filter,
        secBg: getComputedStyle(document.getElementById('sec')).backgroundColor,
        pwValue: pw.value, apiValue: document.getElementById('api').value,
        nameFilter: getComputedStyle(document.getElementById('name')).filter,
      }) });
    }, 300);</script></body>`,
  "/login": `<!doctype html><title>login</title><body><h1>Sign in</h1><input type="password" name="pw"></body>`,
};

let server;
let base;
let reports = [];
let tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dc-capture-"));
  server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (req.method === "POST" && url.pathname === "/report") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        reports.push(JSON.parse(body));
        res.end("ok");
      });
      return;
    }
    if (url.pathname === "/protected") {
      res.writeHead(302, { location: "/login?next=/protected" });
      return res.end();
    }
    const html = PAGES[url.pathname];
    if (!html) {
      res.writeHead(404);
      return res.end("nope");
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Run capture.mjs and return { code, lines, outDir }. */
function runCapture(name, input) {
  const outDir = path.join(tmp, name);
  const file = path.join(tmp, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ url: base + "/", viewport: { width: 640, height: 360 }, ...input, outDir }));
  const env = { ...process.env };
  if (!env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(LOCAL_BROWSERS)) env.PLAYWRIGHT_BROWSERS_PATH = LOCAL_BROWSERS;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CAPTURE, file], { cwd: ROOT, env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += ""));
    child.on("close", (code) => {
      const lines = out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
      resolve({ code, lines, outDir });
    });
  });
}

const last = (lines) => lines[lines.length - 1];

test("records clip, still and events for a goto + click flow", async () => {
  const { code, lines, outDir } = await runCapture("flow", {
    steps: [
      { action: "goto", url: base + "/" },
      { action: "click", selector: "#go" },
      { action: "wait", ms: 200 },
      { action: "scroll", y: 100 },
    ],
  });
  assert.equal(code, 0, JSON.stringify(lines));
  const done = last(lines);
  assert.equal(done.type, "done");
  assert.ok(lines.some((l) => l.type === "progress"));
  for (const f of ["clip.webm", "still.png", "events.json"]) {
    assert.ok(fs.statSync(path.join(outDir, f)).size > 0, f);
  }
  assert.equal(done.clip, path.join(outDir, "clip.webm"));
  const { events } = JSON.parse(fs.readFileSync(path.join(outDir, "events.json"), "utf8"));
  const click = events.find((e) => e.action === "click");
  assert.equal(click.selector, "#go");
  assert.ok(click.bbox.width > 0 && typeof click.t === "number");
  assert.ok(events.some((e) => e.action === "goto"));
  // the still is a PNG
  assert.equal(fs.readFileSync(path.join(outDir, "still.png")).subarray(1, 4).toString(), "PNG");
  assert.ok(!fs.existsSync(path.join(outDir, ".video-tmp")));
});

test("refuses to type into a password input and types nothing", async () => {
  reports = [];
  const { code, lines } = await runCapture("pw", {
    steps: [
      { action: "goto", url: base + "/form" },
      { action: "type", selector: "#pw", text: "hunter2" },
    ],
  });
  assert.notEqual(code, 0);
  const err = last(lines);
  assert.equal(err.type, "error");
  assert.equal(err.code, "SECRET_FIELD_REFUSED");
  assert.match(err.message, /refus/i);
  assert.ok(!JSON.stringify(lines).includes("hunter2"));
});

test("refuses a field whose name looks like an api key, still types in a plain field", async () => {
  const bad = await runCapture("apikey", {
    steps: [{ action: "goto", url: base + "/form" }, { action: "type", selector: "#api", text: "sk-123" }],
  });
  assert.notEqual(bad.code, 0);
  assert.equal(last(bad.lines).code, "SECRET_FIELD_REFUSED");
  const ok = await runCapture("plain", {
    steps: [{ action: "goto", url: base + "/form" }, { action: "type", selector: "#name", text: "Ada" }],
  });
  assert.equal(ok.code, 0, JSON.stringify(ok.lines));
});

for (const style of ["blur", "box"]) {
  test(`masks are applied in the DOM (${style}) and nothing was typed`, async () => {
    reports = [];
    const { code, lines } = await runCapture(`mask-${style}`, {
      maskStyle: style,
      masks: ["#name"],
      steps: [{ action: "goto", url: base + "/form" }, { action: "wait", ms: 800 }],
    });
    assert.equal(code, 0, JSON.stringify(lines));
    assert.ok(reports.length >= 1, "page reported its state");
    const r = reports[reports.length - 1];
    assert.equal(r.hasStyle, true);
    assert.equal(r.pwValue, "");
    assert.equal(r.apiValue, "");
    if (style === "blur") {
      assert.match(r.pwFilter, /blur/);
      assert.match(r.nameFilter, /blur/);
    } else {
      assert.equal(r.secBg, "rgb(0, 0, 0)");
    }
  });
}

test("exit code 42 LOGIN_REQUIRED when redirected to /login with authState", async () => {
  const state = path.join(tmp, "state.json");
  fs.writeFileSync(state, JSON.stringify({ cookies: [], origins: [] }));
  const { code, lines } = await runCapture("login", {
    authState: state,
    steps: [{ action: "goto", url: base + "/" }, { action: "click", selector: "#secret-page" }],
  });
  assert.equal(code, 42);
  const err = last(lines);
  assert.equal(err.type, "error");
  assert.equal(err.code, "LOGIN_REQUIRED");
  assert.ok(!JSON.stringify(lines).includes("cookies"));
});

test("exit code 42 on a redirect to /login via goto", async () => {
  const state = path.join(tmp, "state2.json");
  fs.writeFileSync(state, JSON.stringify({ cookies: [], origins: [] }));
  const { code, lines } = await runCapture("login-goto", {
    authState: state,
    steps: [{ action: "goto", url: base + "/protected" }],
  });
  assert.equal(code, 42);
  assert.equal(last(lines).code, "LOGIN_REQUIRED");
});

test("deliberately visiting the login page is not a redirect", async () => {
  const { code, lines } = await runCapture("login-direct", { steps: [{ action: "goto", url: base + "/login" }] });
  assert.equal(code, 0, JSON.stringify(lines));
});

test("bad input gives an error line and exit code 1", async () => {
  const file = path.join(tmp, "bad.json");
  fs.writeFileSync(file, "{}");
  const out = await new Promise((resolve) => {
    const c = spawn(process.execPath, [CAPTURE, file], { cwd: ROOT });
    let s = "";
    c.stdout.on("data", (d) => (s += d));
    c.on("close", (code) => resolve({ code, s }));
  });
  assert.equal(out.code, 1);
  assert.equal(JSON.parse(out.s.trim()).type, "error");
});

test("SIGTERM aborts with exit 130", { skip: process.platform === "win32" ? "Windows has no catchable SIGTERM" : false }, async () => {
  const file = path.join(tmp, "term.json");
  fs.writeFileSync(file, JSON.stringify({ url: base + "/", outDir: path.join(tmp, "term"), viewport: { width: 640, height: 360 }, steps: [{ action: "wait", ms: 20000 }] }));
  const env = { ...process.env };
  if (!env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync(LOCAL_BROWSERS)) env.PLAYWRIGHT_BROWSERS_PATH = LOCAL_BROWSERS;
  const child = spawn(process.execPath, [CAPTURE, file], { cwd: ROOT, env });
  await new Promise((r) => child.stdout.on("data", (d) => String(d).includes("step 1/") && r()));
  await new Promise((r) => setTimeout(r, 1000));
  child.kill("SIGTERM");
  const code = await new Promise((r) => child.on("close", r));
  assert.equal(code, 130);
});
