// Accessibility: every control has a name, keyboard order follows the page, focus is visible, no traps.
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { FIXTURE_NAMES, openFixture, screensDir, startHarness, THEMES } from './support.mjs';

let h;
before(async () => {
  h = await startHarness();
});
after(async () => h?.close());

const NAMED_ROLES = ['button', 'textbox', 'combobox', 'checkbox', 'spinbutton', 'tab', 'progressbar', 'link', 'radio', 'slider'];

/** Lines of an ARIA snapshot for controls that have no accessible name. */
function unnamed(snapshot) {
  const bad = [];
  for (const line of snapshot.split('\n')) {
    const m = /^\s*- ([a-z]+)(?:\s+"([^"]*)")?(.*)$/.exec(line);
    if (!m || !NAMED_ROLES.includes(m[1])) continue;
    if (m[2] === undefined || m[2].trim() === '') bad.push(line.trim());
  }
  return bad;
}

describe('every control has an accessible name', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} (job tab and chat tab)`, async () => {
      const p = await openFixture(h, name);
      try {
        assert.deepEqual(unnamed(await p.page.locator('body').ariaSnapshot()), [], `${name} job`);
        // Open the "More options" and the video controls are covered by the snapshot too.
        const more = p.page.locator('details.more summary');
        if (await more.count()) {
          await more.click();
          assert.deepEqual(unnamed(await p.page.locator('body').ariaSnapshot()), [], `${name} brief more`);
        }
        await p.page.getByRole('tab', { name: 'Chat' }).click();
        assert.deepEqual(unnamed(await p.page.locator('body').ariaSnapshot()), [], `${name} chat`);
      } finally {
        await p.close();
      }
    });
  }

  it('also with every storyboard error and a long list of banners visible', async () => {
    const p = await openFixture(h, 'storyboard-review');
    try {
      await p.page.getByLabel('Scene 1 title').fill('');
      await p.page.getByLabel('Scene 2 seconds').fill('0');
      await p.page.getByRole('button', { name: 'Save storyboard' }).click();
      await p.page.getByRole('alert').first().waitFor();
      assert.deepEqual(unnamed(await p.page.locator('body').ariaSnapshot()), []);
    } finally {
      await p.close();
    }
  });
});

describe('keyboard', () => {
  for (const name of ['empty-brief', 'storyboard-review', 'scene-ready', 'final-cut-done', 'needs-sign-in']) {
    it(`${name}: tab order follows the page, focus is visible, and there is no trap`, async () => {
      const p = await openFixture(h, name, { theme: 'dark' });
      try {
        const page = p.page;
        const expected = await page.evaluate(() => {
          const sel = 'button:not([disabled]):not([aria-disabled="true"]), vscode-button:not([disabled]):not([aria-disabled="true"]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, video[controls], [tabindex="0"]';
          return [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && !e.closest('details:not([open]) > :not(summary)')).length;
        });
        assert.ok(expected > 4, 'there are interactive controls');
        await page.evaluate(() => document.activeElement?.blur());
        const visited = [];
        let prev = null;
        for (let i = 0; i < expected + 12; i++) {
          await page.keyboard.press('Tab');
          const info = await page.evaluate((previousIndex) => {
            const all = [...document.querySelectorAll('*')];
            const el = document.activeElement;
            if (!el || el === document.body) return { body: true };
            const cs = getComputedStyle(el);
            const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
            const inner = el.shadowRoot ? 'shadow' : '';
            return {
              index: all.indexOf(el),
              label: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30) || el.id || el.tagName,
              tag: el.tagName.toLowerCase(),
              outline,
              borderChange: cs.boxShadow !== 'none',
              inner,
              wrapped: previousIndex !== null && all.indexOf(el) < previousIndex
            };
          }, prev);
          if (info.body) break; // left the page: the cycle is complete
          if (info.wrapped) break;
          visited.push(info);
          prev = info.index;
        }
        assert.ok(visited.length >= expected - 3, `reached ${visited.length} of ${expected} controls`);
        const indices = visited.map((v) => v.index);
        assert.deepEqual(indices, [...indices].sort((a, b) => a - b), 'focus moves forward in document order');
        const invisible = visited.filter((v) => !v.outline && !v.borderChange).map((v) => `${v.tag} ${v.label}`);
        // The native <video> draws its own focus ring; everything else must have an outline.
        assert.deepEqual(invisible.filter((x) => !x.startsWith('video')), [], 'every focused control shows a focus indicator');
        // First stops are the Job and Chat tabs, then the step bar.
        assert.match(visited[0].label, /Job|Chat/);
      } finally {
        await p.close();
      }
    });
  }

  it('focus indicator is visible in the high-contrast theme', async () => {
    const p = await openFixture(h, 'storyboard-review', { theme: 'hc' });
    try {
      await p.page.getByRole('button', { name: 'Add scene' }).focus();
      await p.page.screenshot({ path: path.join(screensDir, 'hc-focus-add-scene.png'), clip: { x: 0, y: 760, width: 400, height: 140 } });
      const outline = await p.page.evaluate(() => {
        const cs = getComputedStyle(document.activeElement);
        return { style: cs.outlineStyle, color: cs.outlineColor, width: cs.outlineWidth };
      });
      assert.notEqual(outline.style, 'none');
    } finally {
      await p.close();
    }
  });

  it('locked steps can be focused and explain themselves', async () => {
    const p = await openFixture(h, 'empty-brief');
    try {
      const locked = p.page.getByRole('button', { name: /Storyboard/ });
      await locked.focus();
      assert.equal(await locked.getAttribute('aria-disabled'), 'true');
      const describedBy = await locked.getAttribute('aria-describedby');
      assert.ok(describedBy);
      assert.match((await p.page.locator(`#${describedBy}`).textContent()) ?? '', /Locked until/);
    } finally {
      await p.close();
    }
  });

  it('respects the theme list', () => {
    assert.deepEqual(THEMES, ['dark', 'light', 'hc']);
  });
});
