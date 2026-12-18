// Ask AI working banner on the Storyboard step.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StoryboardView } from '../../webview/src/components/storyboard';
import { FIXTURES } from '../webview/fixtures';

describe('working banner', () => {
  it('says working only while something runs, and waiting when nothing does', () => {
    const job = FIXTURES['storyboard-review'].job;
    const render = (n: number, live: boolean) =>
      renderToStaticMarkup(createElement(StoryboardView, { job: { ...job, aiRequestsPending: n, run: { ...job.run, live } }, draft: null, conflict: false, dispatch: () => undefined, post: () => undefined }));
    expect(render(1, true)).toContain('The AI is working on your request.');
    expect(render(1, true)).not.toContain('is waiting');
    expect(render(1, false)).toContain('Your Ask AI request is waiting.');
    expect(render(1, false)).not.toContain('is working');
    expect(render(0, true)).not.toContain('Ask AI request');
    expect(render(0, false)).not.toContain('The AI is working');
  });
});
