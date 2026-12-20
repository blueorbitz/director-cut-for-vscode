// Screenshot of the feedback box with a pasted screenshot. Run after `npm run test:webview` has built the harness:
//   node test/webview/paste-shot.mjs
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { FIXTURES, openFixture, root, startHarness } from './support.mjs';

const out = path.join(root, 'docs', 'shots', 'review');
mkdirSync(out, { recursive: true });
const base = FIXTURES['scene-ready'].job;
const job = { ...base, critic: { enabled: true, autoLoop: false, calls: 1, maxCalls: 6, builder: { name: 'Claude Sonnet', vision: 'none' }, critic: { name: 'GPT-4o', vision: 'vision', source: 'settings' } } };
const png = readFileSync(path.join(out, '1-idle.png')).toString('base64');

const h = await startHarness();
try {
  const p = await openFixture(h, 'scene-ready', { width: 1000, height: 1300 });
  await p.push({ t: 'state', job });
  const box = p.page.getByLabel('Feedback for this scene');
  await box.fill('Match the sidebar and header of my screenshot.');
  await box.evaluate((el, b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'app-home.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png);
  await p.page.locator('.ref-image img').waitFor();
  await box.scrollIntoViewIfNeeded();
  const file = path.join(out, '5-pasted-image.png');
  await p.page.locator('.field', { has: box }).first().screenshot({ path: file });
  console.log(file, p.errors.length ? p.errors : '');
  await p.close();
} finally {
  await h.close();
}
