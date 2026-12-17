// The CSS may only use --vscode-* theme variables, and the harness themes must define all of them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEMES } from '../../webview/harness/themes';
import type { ThemeName } from '../../webview/harness/themes';
import { initialState, reduce, validateScenes } from '../../webview/src/model';
import { FIXTURES, makeJob } from '../webview/fixtures';

const css = readFileSync(path.join(__dirname, '../../webview/src/styles.css'), 'utf8');
const used = [...new Set([...css.matchAll(/var\((--vscode-[\w-]+)/g)].map((m) => m[1] as string))];
// Variables that VS Code itself leaves undefined in some themes. The CSS gives them a fallback.
const OPTIONAL = new Set(['--vscode-contrastBorder', '--vscode-contrastActiveBorder']);

describe('theme-only styling (R18.3)', () => {
  it('uses no literal colors', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(body).not.toMatch(/\brgba?\(/);
    expect(body).not.toMatch(/\bhsla?\(/);
  });

  it('reads a sensible number of theme variables', () => {
    expect(used.length).toBeGreaterThan(35);
  });

  for (const name of Object.keys(THEMES) as ThemeName[]) {
    it(`defines every variable the UI reads in the ${name} theme`, () => {
      const defined = THEMES[name];
      const missing = used.filter((v) => !(v in defined) && !OPTIONAL.has(v));
      expect(missing).toEqual([]);
    });
  }

  it('defines the variables vscode-elements buttons read', () => {
    for (const name of Object.keys(THEMES) as ThemeName[]) {
      for (const v of ['--vscode-button-background', '--vscode-button-foreground', '--vscode-button-secondaryBackground', '--vscode-button-secondaryForeground', '--vscode-button-border']) {
        expect(THEMES[name]).toHaveProperty(v);
      }
    }
  });

  it('has high-contrast borders in the HC theme', () => {
    expect(THEMES.hc['--vscode-contrastBorder']).toBeDefined();
    expect(THEMES.dark['--vscode-contrastBorder']).toBeUndefined();
  });
});

describe('webview state model', () => {
  const job = FIXTURES['storyboard-review'].job;

  it('streams chat deltas into one entry', () => {
    let s = initialState(job);
    s = reduce(s, { t: 'chatDelta', id: 'x', text: 'Hel' });
    s = reduce(s, { t: 'chatDelta', id: 'x', text: 'lo' });
    expect(s.chat).toHaveLength(1);
    expect(s.chat[0]?.text).toBe('Hello');
    expect(s.streaming).toBe('x');
    s = reduce(s, { t: 'chatDone', id: 'x' });
    expect(s.streaming).toBeUndefined();
  });

  it('announces a status change but not an unchanged status', () => {
    let s = initialState(job);
    s = reduce(s, { t: 'state', job: { ...job } });
    expect(s.live.text).toBe('');
    s = reduce(s, { t: 'state', job: makeJob({ status: 'done' }) });
    expect(s.live.text).toBe('Job status: Done');
  });

  it('clears a saving draft when a newer version arrives, and un-sticks it on an error toast', () => {
    const sb = job.storyboard;
    if (!sb) throw new Error('fixture');
    let s = initialState(job);
    s = reduce(s, { t: 'ui/draftEdit', base: sb.version, scenes: [] });
    s = reduce(s, { t: 'ui/draftSaving' });
    s = reduce(s, { t: 'toast', level: 'error', text: 'No' });
    expect(s.draft?.saving).toBe(false);
    s = reduce(s, { t: 'ui/draftSaving' });
    s = reduce(s, { t: 'state', job: { ...job, storyboard: { ...sb, version: sb.version + 1 } } });
    expect(s.draft).toBeNull();
  });

  it('validates scene counts and seconds', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: 't', kind: 'faux' as const, seconds: '5', narration: '' }));
    expect(validateScenes(mk(2), 3, 12, 600).ok).toBe(false);
    expect(validateScenes(mk(13), 3, 12, 600).ok).toBe(false);
    expect(validateScenes(mk(3), 3, 12, 600).ok).toBe(true);
    const bad = mk(3);
    bad[0] = { ...bad[0]!, seconds: 'abc' };
    expect(validateScenes(bad, 3, 12, 600).byScene.s0?.seconds).toBeDefined();
  });
});
