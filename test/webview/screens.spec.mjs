// Screenshots of every fixture in every theme, plus layout and contrast checks at 480, 800 and 1200 px.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { FIXTURE_NAMES, openFixture, root, screensDir, startHarness, THEMES } from './support.mjs';

let h;
before(async () => {
  h = await startHarness();
  mkdirSync(screensDir, { recursive: true });
});
after(async () => h?.close());

/** Runs in the page. Returns layout and contrast problems. */
function inspectPage() {
  const problems = [];
  const doc = document.documentElement;
  if (doc.scrollWidth > window.innerWidth + 1) problems.push(`horizontal overflow: ${doc.scrollWidth} > ${window.innerWidth}`);

  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
  };
  const blend = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1
  });
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0) layers.push(c);
      if (c && c.a === 1) break;
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    const body = parse(getComputedStyle(document.body).backgroundColor);
    if (body && body.a === 1) base = body;
    for (const l of layers.reverse()) base = blend(l, base);
    return base;
  };

  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode;
    if (!t.textContent.trim()) continue;
    const el = t.parentElement;
    if (!el || seen.has(el) || el.closest('.sr-only') || el.closest('vscode-button')) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    let fg = parse(cs.color);
    if (!fg) continue;
    const bg = bgOf(el);
    if (fg.a < 1) fg = blend(fg, bg);
    const disabled = el.closest('[aria-disabled="true"], :disabled');
    const size = parseFloat(cs.fontSize);
    const need = size >= 18 || (size >= 14 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
    const cr = ratio(fg, bg);
    if (!disabled && cr < need) problems.push(`low contrast ${cr.toFixed(2)} (<${need}) on "${t.textContent.trim().slice(0, 40)}" in <${el.tagName.toLowerCase()} class="${el.className}">`);
  }

  // Clipped or overlapping text.
  for (const el of document.querySelectorAll('h1,h2,h3,label,.chip,.step-name,.scene-pick-title,.banner-text,.toast-text,summary,vscode-button,.hint,.sub')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || el.closest('.sr-only')) continue;
    if (el.scrollWidth > el.clientWidth + 2 && cs.overflowX !== 'visible' && cs.textOverflow !== 'ellipsis' && el.tagName !== 'VSCODE-BUTTON') {
      problems.push(`clipped text in <${el.tagName.toLowerCase()} class="${el.className}">: "${el.textContent.trim().slice(0, 40)}"`);
    }
  }
  const boxes = [...document.querySelectorAll('vscode-button, .chip, .step, input:not([type=checkbox]), select, textarea')]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('details:not([open]) > :not(summary)'))
    .map((e) => ({ e, r: e.getBoundingClientRect() }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r;
      const b = boxes[j].r;
      if (boxes[i].e.contains(boxes[j].e) || boxes[j].e.contains(boxes[i].e)) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const hgt = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && hgt > 2) {
        problems.push(`overlap: <${boxes[i].e.tagName.toLowerCase()} ${boxes[i].e.className}> "${boxes[i].e.textContent.trim().slice(0, 20)}" and <${boxes[j].e.tagName.toLowerCase()} ${boxes[j].e.className}> "${boxes[j].e.textContent.trim().slice(0, 20)}"`);
      }
    }
  }
  return problems;
}

describe('screenshots and layout', () => {
  for (const theme of THEMES) {
    for (const name of FIXTURE_NAMES) {
      it(`${theme} / ${name}`, async () => {
        const p = await openFixture(h, name, { theme, width: 800 });
        try {
          await p.page.waitForTimeout(150);
          await p.page.screenshot({ path: path.join(screensDir, `${theme}-${name}.png`), fullPage: true });
          const problems = await p.page.evaluate(inspectPage);
          assert.deepEqual(problems, [], `${theme}/${name}`);
          assert.deepEqual(p.errors, []);
        } finally {
          await p.close();
        }
      });
    }
  }

  for (const width of [480, 1200]) {
    for (const name of FIXTURE_NAMES) {
      it(`dark / ${name} at ${width}px`, async () => {
        const p = await openFixture(h, name, { theme: 'dark', width });
        try {
          await p.page.waitForTimeout(100);
          await p.page.screenshot({ path: path.join(screensDir, `dark-${name}@${width}.png`), fullPage: true });
          const problems = await p.page.evaluate(inspectPage);
          assert.deepEqual(problems, [], `${name}@${width}`);
        } finally {
          await p.close();
        }
      });
    }
  }

  it('renders the mockup in the same browser for reference', async () => {
    const context = await h.browser.newContext({ viewport: { width: 1200, height: 800 } });
    const page = await context.newPage();
    await page.goto(pathToFileURL(path.join(root, 'docs', 'mockups', 'index.html')).href);
    for (const v of ['brief', 'story', 'scenes', 'final']) {
      await page.locator(`.mocknav [data-v="${v}"]`).click();
      await page.locator('#tchat').click();
      await page.locator('#tchat').click();
      await page.screenshot({ path: path.join(screensDir, `mockup-${v}.png`) });
    }
    await context.close();
  });

  it('chat tab in all themes', async () => {
    for (const theme of THEMES) {
      const p = await openFixture(h, 'storyboard-review', { theme, tab: 'chat' });
      try {
        await p.page.screenshot({ path: path.join(screensDir, `${theme}-chat.png`), fullPage: true });
        assert.deepEqual(await p.page.evaluate(inspectPage), [], `chat ${theme}`);
      } finally {
        await p.close();
      }
    }
  });

  it('brief with validation errors in all themes', async () => {
    for (const theme of THEMES) {
      const p = await openFixture(h, 'empty-brief', { theme });
      try {
        await p.page.getByRole('button', { name: 'Save brief' }).click();
        await p.page.screenshot({ path: path.join(screensDir, `${theme}-brief-errors.png`), fullPage: true });
        assert.deepEqual(await p.page.evaluate(inspectPage), [], `brief errors ${theme}`);
      } finally {
        await p.close();
      }
    }
  });
});
