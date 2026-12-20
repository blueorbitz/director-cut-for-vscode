// Screenshots of the feedback history: feedback waiting in the queue, and the feedback a version was built from with
// the builder's changes. Run after `npm run test:webview` has built the harness:
//   node test/webview/history-shot.mjs
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { FIXTURES, openFixture, root, startHarness } from './support.mjs';

const out = path.join(root, 'docs', 'shots', 'review');
mkdirSync(out, { recursive: true });
const base = FIXTURES['scene-ready'].job;
const shot = '/docs/shots/review/1-idle.png';
const withScene = (patch) => ({ ...base, storyboard: { ...base.storyboard, scenes: base.storyboard.scenes.map((s) => (s.id === 's3' ? { ...s, ...patch } : s)) } });
const shots = [
  ['6-feedback-queued', withScene({ queued: 'feedback', queuedFeedback: [{ text: 'Match the sidebar and header of my screenshot.\nMake the title 40px.', imageUris: [shot] }] })],
  [
    '7-feedback-built',
    withScene({
      builtFrom: { version: 2, text: 'Match the sidebar and header of my screenshot.\nMake the title 40px.', imageUris: [shot], changes: ['Sidebar is now 240px wide, #1e1e1e', 'Title is 40px bold', 'Header kept as it was: it already matched'] }
    })
  ]
];

const h = await startHarness();
try {
  for (const [name, job] of shots) {
    const p = await openFixture(h, 'scene-ready', { width: 1000, height: 1400 });
    await p.push({ t: 'state', job });
    const box = p.page.getByLabel('Feedback for this scene');
    await p.page.locator('.feedback-sent').first().waitFor();
    await p.page.waitForTimeout(200);
    await box.scrollIntoViewIfNeeded();
    const file = path.join(out, `${name}.png`);
    await p.page.locator('.field', { has: box }).first().screenshot({ path: file });
    console.log(file, p.errors.length ? p.errors : '');
    await p.close();
  }
} finally {
  await h.close();
}
