// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { initialState, reduce, tabForKey, toEditScenes } from '../../webview/src/model';
import { FakeApi, mountApp } from '../webview/dom';
import type { Mounted } from '../webview/dom';
import { FIXTURES, makeJob } from '../webview/fixtures';
import { act } from 'react';

const mounted: Mounted[] = [];
afterEach(async () => {
  while (mounted.length) await mounted.pop()?.unmount();
});

describe('tab keys (D-17)', () => {
  it('maps arrows, Home and End, wrapping around', () => {
    expect(tabForKey('job', 'ArrowRight')).toBe('chat');
    expect(tabForKey('chat', 'ArrowRight')).toBe('job');
    expect(tabForKey('job', 'ArrowLeft')).toBe('chat');
    expect(tabForKey('chat', 'Home')).toBe('job');
    expect(tabForKey('job', 'End')).toBe('chat');
    expect(tabForKey('job', 'a')).toBeUndefined();
  });

  it('keeps only the selected tab in the tab order and moves with the arrow keys', async () => {
    const m = await mountApp({ initial: initialState(FIXTURES['storyboard-review'].job) });
    mounted.push(m);
    expect(m.button('Job').getAttribute('tabindex')).toBe('0');
    expect(m.button('Chat').getAttribute('tabindex')).toBe('-1');
    await act(async () => {
      m.button('Job').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    });
    expect(m.button('Chat').getAttribute('aria-selected')).toBe('true');
    expect(m.button('Chat').getAttribute('tabindex')).toBe('0');
    expect(m.button('Job').getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(m.button('Chat'));
  });
});

describe('storyboard history compare (D-13)', () => {
  const job = (() => {
    const base = FIXTURES['storyboard-review'].job;
    const sb = base.storyboard;
    if (!sb) throw new Error('fixture has no storyboard');
    const at = '2026-01-01T10:00:00Z';
    return makeJob({
      ...base,
      storyboard: { ...sb, version: 3 },
      versions: [
        { version: 3, by: 'user', at, summary: 'c' },
        { version: 2, by: 'crew', at, summary: 'b' },
        { version: 1, by: 'crew', at, summary: 'a' }
      ]
    });
  })();

  it('compares any two chosen versions, older first', async () => {
    const api = new FakeApi();
    const m = await mountApp({ api, initial: initialState(job), initialStep: 'storyboard' });
    mounted.push(m);
    await m.click('Select v2 to compare with another version');
    expect(m.hasButton('Compare v1 with v2')).toBe(true);
    await m.click('Compare v1 with v2');
    expect(api.last()).toEqual({ t: 'compareStoryboards', a: 1, b: 2 });
    // The selection is cleared after the compare.
    expect(m.hasButton('Select v1 to compare with another version')).toBe(true);
  });

  it('can clear the selection', async () => {
    const m = await mountApp({ initial: initialState(job), initialStep: 'storyboard' });
    mounted.push(m);
    await m.click('Select v3 to compare with another version');
    await m.click('Clear the compare selection v3');
    expect(m.hasButton('Select v3 to compare with another version')).toBe(true);
  });
});

describe('run rows show the model (C-16)', () => {
  it('shows the model of a run when the host sends one', async () => {
    const m = await mountApp({ initial: initialState(FIXTURES['storyboard-review'].job), initialTab: 'chat' });
    mounted.push(m);
    await m.host({ t: 'chat', entries: [{ id: 'r1', at: '2026-01-01T10:00:00Z', kind: 'run', run: { role: 'scene-builder', status: 'done', label: 'Writing scene 1', model: 'gpt-4.1' } }] });
    expect(m.container.querySelector('.run-model')?.textContent).toContain('gpt-4.1');
  });
});

describe('storyboard.json editor: undo after save shows the document again (D-3)', () => {
  it('drops a saved draft when the host sends different scenes under the same version', () => {
    const job = FIXTURES['storyboard-review'].job;
    const sb = job.storyboard;
    if (!sb) throw new Error('fixture has no storyboard');
    const edited = toEditScenes(sb.scenes).map((s, i) => (i === 0 ? { ...s, title: 'New' } : s));
    let state = initialState(job);
    state = reduce(state, { t: 'ui/draftEdit', scenes: edited, base: sb.version });
    state = reduce(state, { t: 'ui/draftSaving' });
    // Unchanged scenes at the same version: the draft is still waiting for its save.
    expect(reduce(state, { t: 'state', job }).draft).not.toBeNull();
    // The document was undone to different scenes while the version stayed the same.
    const undone = { ...job, storyboard: { ...sb, scenes: sb.scenes.map((s, i) => (i === 0 ? { ...s, title: 'Older' } : s)) } };
    expect(reduce(state, { t: 'state', job: undone }).draft).toBeNull();
  });
});