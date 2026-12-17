// Shared helpers for the Playwright specs: serve the harness, launch Chromium, open fixtures.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { startServer } from '../../scripts/webview-serve.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const outDir = path.join(root, 'test', 'webview', '.out');
export const screensDir = path.join(root, 'test', 'webview', 'screens');
export const THEMES = ['dark', 'light', 'hc'];

if (!process.env.PLAYWRIGHT_BROWSERS_PATH) process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.browsers');

const { FIXTURES, FIXTURE_NAMES } = await import(pathToFileURL(path.join(outDir, 'fixtures.mjs')).href);
const { parseViewMessage } = await import(pathToFileURL(path.join(outDir, 'protocol.mjs')).href);
export { FIXTURES, FIXTURE_NAMES, parseViewMessage };

const STILL = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#0e1116"/><rect x="100" y="60" width="440" height="240" rx="8" fill="#ffffff"/><rect x="100" y="60" width="440" height="34" rx="8" fill="#0052cc"/><text x="116" y="83" font-family="Segoe UI, sans-serif" font-size="16" fill="#ffffff">Checkout - Pay</text><rect x="120" y="120" width="120" height="90" rx="6" fill="#f1f2f4"/><rect x="260" y="120" width="120" height="90" rx="6" fill="#f1f2f4"/><rect x="400" y="120" width="120" height="90" rx="6" fill="#f1f2f4"/></svg>`;
const VTT = `WEBVTT\n\n00:00.000 --> 00:01.000\nNow the customer pays with a card.\n\n00:01.000 --> 00:02.000\nOne form, no redirect.\n`;

async function writeMedia(browser) {
  const dir = path.join(outDir, 'media');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'still.svg'), STILL);
  writeFileSync(path.join(dir, 'captions.vtt'), VTT);
  if (existsSync(path.join(dir, 'preview.webm'))) return;
  // Chromium cannot play H.264, so make a real 2 second WebM with MediaRecorder.
  const page = await browser.newPage();
  const b64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(15);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    const t0 = performance.now();
    await new Promise((resolve) => {
      const draw = () => {
        const t = (performance.now() - t0) / 1000;
        ctx.fillStyle = '#0e1116';
        ctx.fillRect(0, 0, 640, 360);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(100, 60, 440, 240);
        ctx.fillStyle = '#0052cc';
        ctx.fillRect(100, 60, 440, 34);
        ctx.fillStyle = '#222';
        ctx.fillRect(120 + (t % 2) * 150, 140, 40, 40);
        if (t < 2) requestAnimationFrame(draw);
        else resolve();
      };
      draw();
    });
    rec.stop();
    await done;
    const buf = await new Blob(chunks, { type: 'video/webm' }).arrayBuffer();
    let s = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  });
  await page.close();
  writeFileSync(path.join(dir, 'preview.webm'), Buffer.from(b64, 'base64'));
}

export async function startHarness() {
  const { server, url } = await startServer(0);
  const browser = await chromium.launch();
  await writeMedia(browser);
  return {
    url,
    browser,
    async close() {
      await browser.close();
      await new Promise((r) => server.close(r));
    }
  };
}

/**
 * Opens a fixture in the harness. Returns the page with `errors` (console errors and page errors)
 * and `posted()` helpers attached.
 */
export async function openFixture(h, name, o = {}) {
  const { theme = 'dark', width = 800, height = 900, tab, fresh = true, step } = o;
  const fx = FIXTURES[name];
  const context = await h.browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto(`${h.url}/webview/harness/index.html?theme=${theme}${fresh ? '&fresh=1' : ''}`);
  await page.waitForFunction(() => window.__harness && window.__harness.posted().some((m) => m.t === 'ready'));
  const job = step ? { ...fx.job, step } : fx.job;
  await page.evaluate(
    ({ job, chat, model }) => {
      window.__harness.push({ t: 'state', job, ...(model ? { model } : {}) });
      if (chat) window.__harness.push({ t: 'chat', entries: chat });
    },
    { job, chat: fx.chat, model: fx.model }
  );
  await page.locator('h1').first().waitFor();
  if (tab === 'chat') await page.getByRole('tab', { name: 'Chat' }).click();
  await page.evaluate(() => window.__harness.clearPosted());
  const api = {
    page,
    context,
    errors,
    /** Posted messages, each checked against parseViewMessage. */
    async posted() {
      const msgs = await page.evaluate(() => window.__harness.posted());
      for (const m of msgs) parseViewMessage(m);
      return msgs;
    },
    async clear() {
      await page.evaluate(() => window.__harness.clearPosted());
    },
    push(message) {
      return page.evaluate((m) => window.__harness.push(m), message);
    },
    async close() {
      await context.close();
    }
  };
  return api;
}
