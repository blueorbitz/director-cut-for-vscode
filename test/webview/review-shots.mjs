// Screenshots of Review with AI in the real built webview (scene-polish T5.4): idle, reviewing, a draft in the box, and a
// draft that waits because the box has text. Run after `npm run test:webview` has built the harness:
//   node test/webview/review-shots.mjs
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { FIXTURES, openFixture, root, startHarness } from './support.mjs';

const out = path.join(root, 'docs', 'shots', 'review');
mkdirSync(out, { recursive: true });

const base = FIXTURES['scene-ready'].job;
const critic = { enabled: true, autoLoop: false, calls: 1, maxCalls: 6, builder: { name: 'Claude Sonnet', vision: 'unknown' }, critic: { name: 'GPT-4o', vision: 'vision', source: 'settings' } };
const withScene = (patch) => ({
  ...base,
  critic,
  storyboard: { ...base.storyboard, scenes: base.storyboard.scenes.map((s) => (s.id === 's3' ? { ...s, ...patch } : s)) }
});
const DRAFT = [
  '- Window (app): fills 62% of the frame. Change 62% to 86%. (scale the app container to 1.29)',
  '- Table body (tbl): text is 17px. Change 17px to 24px. (fontSize 19 inside the 1.29 scale)',
  '- Toast: covers row 3. Set bottom right, 96px from the edges. (ToastIn style right and bottom)'
].join('\n');
const ready = { state: 'ready', n: 1, score: 6, summary: 'Window is too small and the table text is under 24 px.', mode: 'vision', draft: DRAFT };

const h = await startHarness();
try {
  const shots = [
    ['1-idle', withScene({}), undefined],
    ['2-reviewing', withScene({ review: { state: 'running' } }), undefined],
    ['3-draft-in-box', withScene({ review: ready, criticLogs: [1] }), undefined],
    ['4-box-has-text', withScene({ review: ready, criticLogs: [1] }), 'Slow the cursor down at the search box.']
  ];
  for (const [name, job, typed] of shots) {
    const p = await openFixture(h, 'scene-ready', { width: 1000, height: 1300 });
    await p.push({ t: 'state', job: withScene({}) });
    await p.page.getByText('Scene 3', { exact: false }).first().click().catch(() => undefined);
    if (typed) await p.page.getByLabel('Feedback for this scene').fill(typed);
    await p.push({ t: 'state', job });
    await p.page.waitForTimeout(200);
    const field = p.page.getByLabel('Feedback for this scene');
    await field.scrollIntoViewIfNeeded();
    const box = await p.page.locator('.field', { has: field }).first();
    await box.screenshot({ path: path.join(out, `${name}.png`) });
    console.log(path.join(out, `${name}.png`), p.errors.length ? p.errors : '');
    await p.close();
  }
} finally {
  await h.close();
}
