#!/usr/bin/env node
// Record one scene of a web app with Playwright.
//
//   node capture.mjs <input.json>
//
// See README.md for the input shape, stdout lines and exit codes.
// Only Node built-ins and `playwright` are used.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EXIT_ERROR = 1;
const EXIT_LOGIN_REQUIRED = 42;
const EXIT_ABORTED = 130;

const LOGIN_PATH = /login|signin|sign-in|auth/i;
const SECRET_NAME = /pass(word)?|secret|token|api[_-]?key/i;

const SETTLE_MS = 500;
const MOVE_MS = 450;
const MOVE_STEPS = 15;
const TYPE_DELAY_MS = 60;
const SCROLL_CHUNK_PX = 120;
const SCROLL_CHUNK_MS = 30;
const DEFAULT_SCROLL_PX = 600;

const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");

/** Flush stdout, then exit. */
function exit(code) {
  process.stdout.write("", () => process.exit(code));
}

class CaptureError extends Error {
  constructor(code, message, exitCode = EXIT_ERROR) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}

// ------------------------------------------------------------ in-page code
/** Runs in every document (init script) and again after each navigation. */
function maskScript({ selectors, style }) {
  const ID = "dc-mask-style";
  const css =
    style === "box"
      ? "background:#000 !important;color:transparent !important;text-shadow:none !important;" +
        "caret-color:transparent !important;border-color:#000 !important;" +
        "box-shadow:none !important"
      : "filter:blur(8px) !important";
  const apply = () => {
    const root = document.head || document.documentElement;
    if (!root) return false;
    let el = document.getElementById(ID);
    if (!el) {
      el = document.createElement("style");
      el.id = ID;
      el.setAttribute("data-dc-mask", style);
      root.appendChild(el);
      // One rule per selector, so an invalid selector cannot break the rest and
      // cannot close the rule early.
      for (const s of selectors) {
        try {
          el.sheet.insertRule(`${s}{${css}}`, el.sheet.cssRules.length);
        } catch {
          /* invalid selector: skip */
        }
      }
    }
    return true;
  };
  if (!apply()) {
    const obs = new MutationObserver(() => {
      if (apply()) obs.disconnect();
    });
    obs.observe(document, { childList: true, subtree: true });
  }
}

const CURSOR_SCRIPT = () => {
  if (window.__dcCursor) return;
  window.__dcCursor = true;
  let c = null;
  const get = () => {
    if (c && c.isConnected) return c;
    c = document.createElement("div");
    c.setAttribute("data-director-cut", "cursor");
    c.style.cssText =
      "position:fixed;left:-50px;top:-50px;width:20px;height:20px;margin:-10px 0 0 -10px;" +
      "border-radius:50%;background:rgba(255,255,255,.9);border:2px solid rgba(0,0,0,.75);" +
      "box-shadow:0 0 8px rgba(0,0,0,.45);z-index:2147483647;pointer-events:none;transition:transform .08s";
    (document.body || document.documentElement).appendChild(c);
    return c;
  };
  document.addEventListener("mousemove", (e) => {
    const el = get();
    el.style.left = e.clientX + "px";
    el.style.top = e.clientY + "px";
  }, true);
  document.addEventListener("mousedown", () => { get().style.transform = "scale(.7)"; }, true);
  document.addEventListener("mouseup", () => { get().style.transform = "scale(1)"; }, true);
};

const FIELD_ATTRS = (el) => ({
  type: (el.getAttribute("type") || "").toLowerCase(),
  name: el.getAttribute("name") || "",
  id: el.id || "",
  ariaLabel: el.getAttribute("aria-label") || "",
  autocomplete: (el.getAttribute("autocomplete") || "").toLowerCase(),
});

export function isSecretField(attrs, selector = "") {
  if (attrs) {
    if (attrs.type === "password") return true;
    if (/password/.test(attrs.autocomplete)) return true;
    if (SECRET_NAME.test(attrs.name) || SECRET_NAME.test(attrs.id) || SECRET_NAME.test(attrs.ariaLabel)) return true;
  }
  return /type\s*=\s*['"]?password/i.test(selector);
}

// ---------------------------------------------------------------- helpers
function readInput(file) {
  if (!file) throw new CaptureError("BAD_INPUT", "usage: capture.mjs <input.json>");
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new CaptureError("BAD_INPUT", `cannot read input JSON: ${err.message}`);
  }
  if (!raw || typeof raw !== "object") throw new CaptureError("BAD_INPUT", "input must be a JSON object");
  if (!raw.url || typeof raw.url !== "string") throw new CaptureError("BAD_INPUT", "input.url is required");
  if (!raw.outDir || typeof raw.outDir !== "string") throw new CaptureError("BAD_INPUT", "input.outDir is required");
  const vp = raw.viewport || { width: 1920, height: 1080 };
  if (!(vp.width > 0) || !(vp.height > 0)) throw new CaptureError("BAD_INPUT", "viewport needs positive width and height");
  const steps = raw.steps === undefined ? [] : raw.steps;
  if (!Array.isArray(steps)) throw new CaptureError("BAD_INPUT", "input.steps must be an array");
  const maskStyle = raw.maskStyle === "box" ? "box" : "blur";
  if (raw.maskStyle !== undefined && !["blur", "box"].includes(raw.maskStyle)) {
    throw new CaptureError("BAD_INPUT", "maskStyle must be 'blur' or 'box'");
  }
  return {
    url: raw.url,
    steps,
    viewport: { width: Math.round(vp.width), height: Math.round(vp.height) },
    authState: raw.authState || undefined,
    outDir: path.resolve(raw.outDir),
    masks: Array.isArray(raw.masks) ? raw.masks.filter((m) => typeof m === "string" && m.trim()) : [],
    maskStyle,
    headless: raw.headless !== false,
    stepTimeoutMs: Number.isFinite(raw.stepTimeoutMs) ? raw.stepTimeoutMs : 15000,
    defaultWaitMs: Number.isFinite(raw.defaultWaitMs) ? raw.defaultWaitMs : 800,
  };
}

function resolveUrl(base, target) {
  let u;
  try {
    u = new URL(target ? String(target) : base, base);
  } catch {
    throw new CaptureError("BAD_STEP", `invalid URL: ${target}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new CaptureError("BAD_STEP", `goto needs an http(s) URL, got ${u.protocol}`);
  }
  return u.href;
}

const pathOf = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
};

/** Message safe to print: Playwright call logs can echo values; keep the first line only. */
const brief = (err) => String(err?.message || err).split("\n")[0].slice(0, 500);

// -------------------------------------------------------------------- run
export async function capture(input, { onProgress = () => {}, isAborted = () => false, onBrowser = () => {} } = {}) {
  const { chromium } = await import("playwright");
  const { outDir } = input;
  fs.mkdirSync(outDir, { recursive: true });
  const tmpVideo = path.join(outDir, ".video-tmp");
  fs.rmSync(tmpVideo, { recursive: true, force: true });
  fs.mkdirSync(tmpVideo, { recursive: true });

  if (input.authState && !fs.existsSync(input.authState)) {
    throw new CaptureError("AUTH_STATE_MISSING", "authState file does not exist");
  }
  if (!["http:", "https:"].includes(new URL(resolveUrl(input.url, input.url)).protocol)) {
    throw new CaptureError("BAD_INPUT", "url must be http(s)");
  }

  onProgress(2, "launching browser");
  const browser = await chromium.launch({ headless: input.headless });
  onBrowser(browser);
  const events = [];
  let t0 = Date.now();
  const now = () => Math.round((Date.now() - t0)) / 1000;
  const log = (action, extra = {}) => events.push({ t: now(), action, selector: extra.selector ?? null, bbox: extra.bbox ?? null, ...extra.rest });
  const eventsFile = path.join(outDir, "events.json");
  const writeEvents = () => fs.writeFileSync(eventsFile, JSON.stringify({ version: 1, viewport: input.viewport, events }, null, 2));
  let context;
  try {
    const ctxOptions = {
      viewport: input.viewport,
      recordVideo: { dir: tmpVideo, size: input.viewport },
      acceptDownloads: false,
    };
    if (input.authState) ctxOptions.storageState = input.authState;
    context = await browser.newContext(ctxOptions);
    context.setDefaultTimeout(input.stepTimeoutMs);
    // Masks go in before any page script runs, so they are on from the first frame.
    const selectors = ["input[type=password]", "[data-secret]", ...input.masks];
    await context.addInitScript(maskScript, { selectors, style: input.maskStyle });
    await context.addInitScript(CURSOR_SCRIPT);
    const page = await context.newPage();
    page.on("popup", (p) => p.close().catch(() => {}));
    t0 = Date.now();

    const reapplyMasks = async () => {
      try {
        await page.evaluate(maskScript, { selectors, style: input.maskStyle });
      } catch {
        /* page navigating */
      }
    };

    let cursor = [Math.floor(input.viewport.width / 2), Math.floor(input.viewport.height / 2)];
    const moveTo = async (x, y) => {
      const [x0, y0] = cursor;
      for (let i = 1; i <= MOVE_STEPS; i++) {
        const p = i / MOVE_STEPS;
        const e = p * p * (3 - 2 * p);
        await page.mouse.move(Math.round(x0 + (x - x0) * e), Math.round(y0 + (y - y0) * e));
        await page.waitForTimeout(MOVE_MS / MOVE_STEPS);
      }
      cursor = [Math.round(x), Math.round(y)];
    };
    const bboxOf = async (loc) => {
      const b = await loc.boundingBox();
      return b ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } : null;
    };
    const locate = async (selector) => {
      if (!selector) throw new CaptureError("BAD_STEP", "step needs a selector");
      const loc = page.locator(selector).first();
      await loc.waitFor({ state: "visible", timeout: input.stepTimeoutMs });
      await loc.scrollIntoViewIfNeeded({ timeout: input.stepTimeoutMs });
      return loc;
    };
    const visiblePassword = async () => {
      try {
        return await page.locator("input[type=password]").first().isVisible();
      } catch {
        return false;
      }
    };
    /** `before` is the URL the step started from or targeted; a deliberate visit to a login page is not a redirect. */
    const checkLogin = async (stepAction, target, from) => {
      const p = pathOf(page.url());
      if (!LOGIN_PATH.test(p)) return;
      if (LOGIN_PATH.test(pathOf(target || from || ""))) return;
      if (input.authState || (await visiblePassword())) {
        throw new CaptureError(
          "LOGIN_REQUIRED",
          `the page redirected to a login page (${p}) after ${stepAction}; sign in again`,
          EXIT_LOGIN_REQUIRED,
        );
      }
    };

    const doGoto = async (target) => {
      const url = resolveUrl(input.url, target);
      const from = page.url();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: input.stepTimeoutMs });
      await page.waitForLoadState("networkidle", { timeout: Math.min(input.stepTimeoutMs, 5000) }).catch(() => {});
      await reapplyMasks();
      log("goto", { rest: { url: page.url() } });
      await checkLogin("goto", url, from);
      await page.waitForTimeout(SETTLE_MS);
    };

    const steps = input.steps.length && input.steps[0]?.action === "goto" ? input.steps : [{ action: "goto", url: input.url }, ...input.steps];
    await page.mouse.move(...cursor);
    for (let i = 0; i < steps.length; i++) {
      if (isAborted()) throw new CaptureError("ABORTED", "aborted", EXIT_ABORTED);
      const step = steps[i] || {};
      onProgress(5 + Math.floor((i / steps.length) * 85), `step ${i + 1}/${steps.length}: ${step.action}`);
      try {
        switch (step.action) {
          case "goto":
            await doGoto(step.url || step.text);
            break;
          case "click": {
            const loc = await locate(step.selector);
            const bbox = await bboxOf(loc);
            if (!bbox) throw new CaptureError("STEP_FAILED", `element has no box: ${step.selector}`);
            const from = page.url();
            await moveTo(bbox.x + bbox.width / 2, bbox.y + bbox.height / 2);
            log("click", { selector: step.selector, bbox });
            await page.mouse.click(cursor[0], cursor[1]);
            // A click may start a navigation: give it a moment, then settle.
            await page.waitForURL((u) => u.href !== from, { timeout: 1500, waitUntil: "domcontentloaded" }).catch(() => {});
            if (page.url() !== from) {
              await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
              await reapplyMasks();
            }
            await checkLogin("click", null, from);
            await page.waitForTimeout(SETTLE_MS / 2);
            break;
          }
          case "type": {
            const loc = await locate(step.selector);
            const attrs = await loc.evaluate(FIELD_ATTRS).catch(() => null);
            if (isSecretField(attrs, step.selector)) {
              log("refused", { selector: step.selector, bbox: await bboxOf(loc), rest: { reason: "secret field" } });
              throw new CaptureError(
                "SECRET_FIELD_REFUSED",
                `refusing to type into a password or secret field (${step.selector}); sign in with the Sign In command instead`,
              );
            }
            const bbox = await bboxOf(loc);
            if (bbox) {
              await moveTo(bbox.x + bbox.width / 2, bbox.y + bbox.height / 2);
              await page.mouse.click(cursor[0], cursor[1]);
            }
            const text = String(step.text ?? "");
            log("type", { selector: step.selector, bbox, rest: { chars: text.length } });
            await loc.pressSequentially(text, { delay: TYPE_DELAY_MS });
            break;
          }
          case "scroll": {
            if (step.selector) {
              const loc = page.locator(step.selector).first();
              await loc.waitFor({ state: "attached", timeout: input.stepTimeoutMs });
              await loc.scrollIntoViewIfNeeded({ timeout: input.stepTimeoutMs });
              log("scroll", { selector: step.selector, bbox: await bboxOf(loc) });
              await page.waitForTimeout(SETTLE_MS);
            } else {
              const dy = Number.isFinite(step.y) ? step.y : DEFAULT_SCROLL_PX;
              const n = Math.max(1, Math.round(Math.abs(dy) / SCROLL_CHUNK_PX));
              log("scroll", { rest: { y: dy } });
              for (let k = 0; k < n; k++) {
                await page.mouse.wheel(0, dy / n);
                await page.waitForTimeout(SCROLL_CHUNK_MS);
              }
              await page.waitForTimeout(SETTLE_MS / 2);
            }
            break;
          }
          case "wait": {
            if (step.selector) {
              await page.locator(step.selector).first().waitFor({ state: "visible", timeout: Number.isFinite(step.ms) ? step.ms : input.stepTimeoutMs });
              log("wait", { selector: step.selector });
            } else {
              const ms = Number.isFinite(step.ms) && step.ms >= 0 ? step.ms : input.defaultWaitMs;
              log("wait", { rest: { ms } });
              await page.waitForTimeout(ms);
            }
            break;
          }
          default:
            throw new CaptureError("BAD_STEP", `unknown step action: ${step.action}`);
        }
      } catch (err) {
        if (err instanceof CaptureError) throw err;
        throw new CaptureError("STEP_FAILED", `step ${i + 1} (${step.action}) failed: ${brief(err)}`);
      }
    }

    onProgress(92, "saving still");
    await page.waitForTimeout(300);
    const still = path.join(outDir, "still.png");
    await page.screenshot({ path: still });
    log("end");
    const video = page.video();
    onProgress(95, "saving clip");
    await context.close();
    context = null;
    const clip = path.join(outDir, "clip.webm");
    fs.rmSync(clip, { force: true });
    fs.renameSync(await video.path(), clip);
    writeEvents();
    onProgress(100, "done");
    return { clip, still, events: eventsFile };
  } catch (err) {
    try {
      writeEvents();
    } catch {
      /* best effort */
    }
    throw err;
  } finally {
    try {
      if (context) await context.close();
    } catch {
      /* ignore */
    }
    await browser.close().catch(() => {});
    fs.rmSync(tmpVideo, { recursive: true, force: true });
  }
}

// -------------------------------------------------------------------- CLI
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  let aborted = false;
  let browser = null;
  const onSignal = async () => {
    aborted = true;
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    say({ type: "error", code: "ABORTED", message: "aborted" });
    exit(EXIT_ABORTED);
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  try {
    const input = readInput(process.argv[2]);
    const out = await capture(input, {
      onProgress: (percent, stage) => say({ type: "progress", percent, stage }),
      isAborted: () => aborted,
      onBrowser: (b) => { browser = b; },
    });
    say({ type: "done", ...out });
    exit(0);
  } catch (err) {
    if (aborted) {
      /* signal handler is exiting */
    } else if (err instanceof CaptureError) {
      say({ type: "error", code: err.code, message: err.message });
      exit(err.exitCode);
    } else {
      say({ type: "error", code: "CAPTURE_FAILED", message: brief(err) });
      exit(EXIT_ERROR);
    }
  }
}
