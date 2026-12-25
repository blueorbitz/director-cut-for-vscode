// Real clicks and keys in Chromium. Every posted message is validated with parseViewMessage.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { FIXTURES, openFixture, startHarness } from './support.mjs';

let h;
before(async () => {
  h = await startHarness();
});
after(async () => h?.close());

async function withFixture(name, o, fn) {
  const p = await openFixture(h, name, o);
  try {
    await fn(p, p.page);
    assert.deepEqual(p.errors, [], 'no console or page errors');
  } finally {
    await p.close();
  }
}

describe('interactions in Chromium', () => {
  it('loads the bundle, shows the job and posted ready', async () => {
    const p = await openFixture(h, 'storyboard-review');
    try {
      assert.equal(await p.page.locator('h1').first().textContent(), 'Checkout flow demo');
      // vscode-elements registered its custom elements
      assert.equal(await p.page.evaluate(() => Boolean(customElements.get('vscode-button'))), true);
      await p.page.getByRole('button', { name: 'Refresh' }).waitFor();
    } finally {
      await p.close();
    }
  });

  it('tabs: Left, Right, Home and End move between the Job and Chat tabs (roving tabindex)', async () => {
    await withFixture('storyboard-review', {}, async (p, page) => {
      const job = page.getByRole('tab', { name: 'Job' });
      const chat = page.getByRole('tab', { name: 'Chat' });
      assert.equal(await chat.getAttribute('tabindex'), '-1');
      await job.focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await chat.getAttribute('aria-selected'), 'true');
      assert.equal(await chat.evaluate((el) => document.activeElement === el), true);
      await page.keyboard.press('Home');
      assert.equal(await job.getAttribute('aria-selected'), 'true');
      await page.keyboard.press('End');
      assert.equal(await chat.getAttribute('aria-selected'), 'true');
      await page.keyboard.press('ArrowLeft');
      assert.equal(await job.getAttribute('aria-selected'), 'true');
    });
  });

  it('brief: validates, then saves', async () => {
    await withFixture('empty-brief', {}, async (p, page) => {
      await page.getByRole('button', { name: 'Save brief' }).click();
      assert.deepEqual(await p.posted(), []);
      await page.getByText('Describe what the video should show.').waitFor();
      await page.getByLabel('What should the video show?').fill('Show the checkout');
      await page.getByLabel('Length in seconds').fill('5');
      await page.getByRole('button', { name: 'Save brief' }).click();
      await page.getByText('Length must be from 15 to 600 seconds.').waitFor();
      await page.getByLabel('Length in seconds').fill('120');
      await page.getByLabel('Look').selectOption('real');
      await page.getByRole('button', { name: 'Save brief' }).click();
      const msgs = await p.posted();
      assert.equal(msgs.length, 1);
      assert.equal(msgs[0].t, 'saveBrief');
      assert.equal(msgs[0].brief.lengthSeconds, 120);
      assert.equal(msgs[0].brief.look, 'real');
    });
  });

  it('brief: a draft starts only after the brief is saved and valid', async () => {
    await withFixture('empty-brief', {}, async (p, page) => {
      const start = page.getByRole('button', { name: 'Start', exact: true });
      assert.equal(await start.getAttribute('aria-disabled'), 'true');
      await start.click({ force: true });
      assert.deepEqual(await p.posted(), []);
      // The host saved the brief and sends it back.
      const job = FIXTURES['empty-brief'].job;
      await p.push({ t: 'state', job: { ...job, brief: { ...job.brief, text: 'Show the checkout' } } });
      await page.waitForFunction(() => [...document.querySelectorAll('vscode-button')].some((b) => b.textContent.trim() === 'Start' && !b.hasAttribute('disabled')));
      await start.click();
      assert.deepEqual(await p.posted(), [{ t: 'startUnderstanding' }]);
    });
  });

  it('step bar: reached steps navigate, locked steps do not', async () => {
    await withFixture('scene-ready', {}, async (p, page) => {
      await page.getByRole('button', { name: 'Brief', exact: true }).click();
      await page.getByRole('heading', { name: 'Brief', level: 2 }).waitFor();
      await page.getByRole('button', { name: 'Final cut' }).click({ force: true });
      assert.deepEqual(await p.posted(), [{ t: 'setStep', step: 'brief' }]);
      const locked = page.getByRole('button', { name: 'Final cut' });
      assert.equal(await locked.getAttribute('aria-disabled'), 'true');
      assert.match((await locked.getAttribute('title')) ?? '', /every scene is accepted/);
    });
  });

  it('storyboard: edit a scene, save, ask AI', async () => {
    await withFixture('storyboard-review', {}, async (p, page) => {
      await page.getByLabel('Scene 2 title').fill('Put it in the cart');
      await page.getByLabel('Scene 2 seconds').fill('20');
      await page.getByText('You have unsaved edits.').waitFor();
      await page.getByRole('button', { name: 'Save storyboard' }).click();
      const [save] = await p.posted();
      assert.equal(save.t, 'saveStoryboard');
      assert.equal(save.scenes[1].title, 'Put it in the cart');
      assert.equal(save.scenes[1].seconds, 20);
      await p.clear();
      await page.getByLabel('What should the AI change?').fill('Make scene 3 calmer');
      await page.getByLabel('What should the AI change?').press('Enter');
      assert.deepEqual(await p.posted(), [{ t: 'askAi', text: 'Make scene 3 calmer' }]);
      await p.clear();
      await page.getByRole('button', { name: 'Ask AI about scene 4' }).click();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'What should the AI change?');
      await page.keyboard.type('Add a zoom');
      await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
      assert.deepEqual(await p.posted(), [{ t: 'askAi', text: 'Add a zoom', sceneId: 's4' }]);
    });
  });

  it('storyboard: reorder with the keyboard and keep focus on the moved scene', async () => {
    await withFixture('storyboard-review', {}, async (p, page) => {
      const down = page.getByRole('button', { name: 'Move scene 1 down' });
      await down.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(
        await page.locator('.scene-title').evaluateAll((els) => els.map((e) => e.value)),
        ['Add to cart', 'The problem', 'Pay with card', 'Order tracking', 'Wrap up']
      );
      // The scene is now number 2; focus stays on its Move down button.
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Move scene 2 down');
      await page.keyboard.press('Space');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Move scene 3 down');
      // Alt+ArrowUp inside a field moves the scene too.
      await page.getByLabel('Scene 3 title').focus();
      await page.keyboard.press('Alt+ArrowUp');
      assert.equal(await page.locator('.scene-title').nth(1).inputValue(), 'The problem');
      await page.getByRole('button', { name: 'Save storyboard' }).click();
      const [save] = await p.posted();
      assert.deepEqual(save.scenes.map((s) => s.id), ['s2', 's1', 's3', 's4', 's5']);
    });
  });

  it('storyboard: reorder by dragging', async () => {
    await withFixture('storyboard-review', {}, async (p, page) => {
      await page.locator('.drag-handle').nth(0).dragTo(page.locator('.scene-edit').nth(2));
      const titles = await page.locator('.scene-title').evaluateAll((els) => els.map((e) => e.value));
      assert.deepEqual(titles, ['Add to cart', 'Pay with card', 'The problem', 'Order tracking', 'Wrap up']);
    });
  });

  it('storyboard: add, remove and the three scene minimum', async () => {
    await withFixture('storyboard-review', {}, async (p, page) => {
      await page.getByRole('button', { name: 'Remove scene 5' }).click();
      await page.getByRole('button', { name: 'Remove scene 4' }).click();
      assert.equal(await page.locator('.scene-title').count(), 3);
      assert.equal(await page.getByRole('button', { name: 'Remove scene 1' }).getAttribute('aria-disabled'), 'true');
      await page.getByRole('button', { name: 'Add scene' }).click();
      assert.equal(await page.locator('.scene-title').count(), 4);
      assert.deepEqual(await p.posted(), []);
    });
  });

  it('storyboard: a new state does not overwrite dirty edits; Reload does', async () => {
    await withFixture('storyboard-review', {}, async (p, page) => {
      await page.getByLabel('Scene 1 title').fill('Mine');
      const job = structuredClone((await import('./support.mjs')).FIXTURES['storyboard-review'].job);
      job.storyboard.version = 4;
      job.storyboard.scenes[0].title = 'Crew';
      await p.push({ t: 'state', job });
      await page.getByText('Storyboard changed.').waitFor();
      assert.equal(await page.getByLabel('Scene 1 title').inputValue(), 'Mine');
      await page.getByRole('button', { name: 'Reload' }).click();
      assert.equal(await page.getByLabel('Scene 1 title').inputValue(), 'Crew');
    });
  });

  it('storyboard: Keep, Undo, Compare, Go back, Confirm', async () => {
    await withFixture('ai-change-pending', {}, async (p, page) => {
      await page.getByRole('button', { name: 'Keep' }).click();
      await page.getByRole('button', { name: 'Undo' }).click();
      await page.getByRole('button', { name: 'Compare v2 with the current version' }).click();
      await page.getByRole('button', { name: 'Go back to version 1' }).click();
      await page.getByRole('button', { name: 'Confirm storyboard' }).click();
      assert.deepEqual((await p.posted()).map((m) => m.t), ['keepAiChange', 'undoAiChange', 'compareStoryboards', 'restoreStoryboard', 'confirm']);
    });
  });

  it('scenes: play, accept, feedback, narration, rebuild, versions', async () => {
    await withFixture('scene-ready', {}, async (p, page) => {
      const video = page.locator('video');
      await video.waitFor();
      await page.waitForFunction(() => document.querySelector('video').readyState >= 1);
      assert.ok((await video.evaluate((v) => v.duration)) > 0, 'the preview video loads');
      assert.equal(await page.locator('video track[kind="captions"]').count(), 1);
      await page.getByRole('button', { name: 'Accept', exact: true }).click();
      await page.getByLabel('Feedback for this scene').fill('Zoom into the form');
      await page.getByRole('button', { name: 'Send feedback' }).click();
      await page.getByLabel('Narration (edit').fill('A calmer line.');
      await page.getByRole('button', { name: 'Redo voice' }).click();
      await page.getByRole('button', { name: 'Rebuild' }).click();
      await page.getByRole('button', { name: 'Open scene.html' }).click();
      await page.getByLabel('Version', { exact: true }).selectOption('1');
      await page.getByRole('button', { name: 'Compare versions' }).click();
      assert.deepEqual(await p.posted(), [
        { t: 'accept', sceneId: 's3' },
        { t: 'feedback', sceneId: 's3', text: 'Zoom into the form' },
        { t: 'editNarration', sceneId: 's3', text: 'A calmer line.' },
        { t: 'rebuild', sceneId: 's3' },
        { t: 'openSceneFile', sceneId: 's3' },
        { t: 'selectVersion', sceneId: 's3', version: 1 },
        { t: 'compareVersions', sceneId: 's3', a: 1, b: 2 }
      ]);
    });
  });

  it('scenes: paste a screenshot into the feedback, remove one, send it with the text', async () => {
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await withFixture('scene-ready', {}, async (p, page) => {
      const box = page.getByLabel('Feedback for this scene');
      await box.fill('Match my app');
      const paste = (name) =>
        box.evaluate(
          (el, [b64, n]) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const dt = new DataTransfer();
            dt.items.add(new File([bytes], n, { type: 'image/png' }));
            el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
          },
          [PNG, name]
        );
      await paste('one.png');
      await paste('two.png');
      await page.getByRole('img', { name: /Screenshot 2/ }).waitFor();
      assert.equal(await page.locator('.ref-image').count(), 2);
      assert.equal(await box.inputValue(), 'Match my app', 'a pasted picture adds no text');
      await page.getByRole('button', { name: 'Remove screenshot 1' }).click();
      assert.equal(await page.locator('.ref-image').count(), 1);
      await page.getByRole('button', { name: 'Send feedback' }).click();
      assert.deepEqual(await p.posted(), [{ t: 'feedback', sceneId: 's3', text: 'Match my app', images: [{ mime: 'image/png', base64: PNG, name: 'two.png' }] }]);
      assert.equal(await page.locator('.ref-image').count(), 0, 'the pictures clear after sending');
    });
  });

  it('scenes: pick another scene from the list', async () => {
    await withFixture('scene-ready', {}, async (p, page) => {
      await page.getByRole('button', { name: /1\s*The problem/ }).click();
      await page.getByRole('heading', { name: 'Scene 1: The problem' }).waitFor();
      await page.getByRole('button', { name: 'Undo accept' }).click();
      assert.deepEqual(await p.posted(), [{ t: 'unaccept', sceneId: 's1' }]);
    });
  });

  it('scenes: failed scene shows the error and Rebuild; building scene shows progress, Pause and Cancel', async () => {
    await withFixture('scene-failed', {}, async (p, page) => {
      await page.getByRole('alert').filter({ hasText: 'This scene failed.' }).waitFor();
      await page.getByRole('alert').getByRole('button', { name: 'Rebuild' }).click();
      assert.deepEqual(await p.posted(), [{ t: 'rebuild', sceneId: 's3' }]);
    });
    await withFixture('scenes-building', {}, async (p, page) => {
      const bar = page.getByRole('progressbar').first();
      assert.equal(await bar.getAttribute('aria-valuenow'), '42');
      await page.getByRole('button', { name: 'Pause' }).click();
      await page.getByRole('button', { name: 'Cancel' }).click();
      assert.deepEqual((await p.posted()).map((m) => m.t), ['pause', 'cancel']);
    });
  });

  it('final cut: Make final cut, Open, Reveal, Copy', async () => {
    await withFixture('final-cut-done', {}, async (p, page) => {
      await page.getByRole('button', { name: 'Make final cut' }).click();
      await page.getByRole('button', { name: 'Open final.mp4' }).click();
      await page.getByRole('button', { name: 'Reveal in Explorer' }).click();
      await page.getByRole('button', { name: 'Copy to project' }).click();
      assert.deepEqual(await p.posted(), [{ t: 'finalCut' }, { t: 'openOutput', name: 'final.mp4' }, { t: 'revealOutput' }, { t: 'copyOutput' }]);
    });
  });

  it('banners: sign in, resume, start building', async () => {
    await withFixture('needs-sign-in', {}, async (p, page) => {
      await page.getByRole('button', { name: 'Sign in' }).click();
      assert.deepEqual(await p.posted(), [{ t: 'signIn' }]);
    });
    await withFixture('interrupted', {}, async (p, page) => {
      await page.getByRole('button', { name: 'Resume' }).click();
      await page.getByRole('button', { name: 'Start building' }).click();
      assert.deepEqual((await p.posted()).map((m) => m.t), ['resume', 'startBuilding']);
    });
  });

  it('chat: Enter sends, Shift+Enter adds a line, streaming shows Stop, model chip posts pickModel', async () => {
    await withFixture('storyboard-review', { tab: 'chat' }, async (p, page) => {
      const box = page.getByLabel('Message to the crew');
      await box.fill('first');
      await box.press('Shift+Enter');
      await page.keyboard.type('second');
      assert.deepEqual(await p.posted(), []);
      assert.equal(await box.inputValue(), 'first\nsecond');
      await box.press('Enter');
      assert.deepEqual(await p.posted(), [{ t: 'chatSend', text: 'first\nsecond' }]);
      await p.clear();
      await p.push({ t: 'chatDelta', id: 'r1', text: 'Working' });
      await p.push({ t: 'chatDelta', id: 'r1', text: ' on it.' });
      await page.getByText('Working on it.').waitFor();
      await page.getByRole('button', { name: 'Stop' }).click();
      await p.push({ t: 'chatDone', id: 'r1' });
      await page.getByRole('button', { name: 'Stop' }).waitFor({ state: 'detached' });
      await page.getByRole('button', { name: /Claude Sonnet/ }).click();
      assert.deepEqual(await p.posted(), [{ t: 'chatStop' }, { t: 'pickModel' }]);
      // run rows collapse and expand
      const row = page.locator('details.chat-run').first();
      assert.equal(await row.evaluate((d) => d.open), false);
      await row.locator('summary').click();
      assert.equal(await row.evaluate((d) => d.open), true);
    });
  });

  it('announces host messages and status changes in the live region; toast can be dismissed', async () => {
    await withFixture('storyboard-review', {}, async (p, page) => {
      const live = page.locator('[aria-live="polite"][role="status"]');
      await p.push({ t: 'announce', text: 'Scene 3 is ready.' });
      await page.waitForFunction(() => document.querySelector('[role="status"][aria-live]').textContent === 'Scene 3 is ready.');
      const job = structuredClone((await import('./support.mjs')).FIXTURES['storyboard-review'].job);
      job.status = 'building';
      await p.push({ t: 'state', job });
      await page.waitForFunction(() => document.querySelector('[role="status"][aria-live]').textContent === 'Job status: Building scenes');
      assert.ok(await live.count());
      await p.push({ t: 'toast', level: 'error', text: 'Could not save.' });
      await page.getByRole('alert').filter({ hasText: 'Could not save.' }).waitFor();
      await page.getByRole('button', { name: 'Dismiss message' }).click();
      await page.locator('.toast').waitFor({ state: 'detached' });
    });
  });

  it('keeps step, tab and unsaved edits across a reload (vscode getState/setState)', async () => {
    const p = await openFixture(h, 'storyboard-review');
    try {
      await p.page.getByLabel('Scene 1 title').fill('Kept across reload');
      await p.page.getByRole('button', { name: 'Brief', exact: true }).click();
      await p.page.getByRole('button', { name: 'Storyboard' }).click();
      await p.page.goto(p.page.url().replace('&fresh=1', ''));
      await p.page.waitForFunction(() => window.__harness.posted().some((m) => m.t === 'ready'));
      const { FIXTURES } = await import('./support.mjs');
      await p.push({ t: 'state', job: FIXTURES['storyboard-review'].job });
      assert.equal(await p.page.getByLabel('Scene 1 title').inputValue(), 'Kept across reload');
    } finally {
      await p.close();
    }
  });
});
