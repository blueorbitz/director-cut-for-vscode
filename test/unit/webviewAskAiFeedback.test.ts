// Ask AI working banner on the Storyboard step.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StoryboardView } from '../../webview/src/components/storyboard';
import { FIXTURES } from '../webview/fixtures';

describe('working banner', () => {
  it('shows while an Ask AI request is pending', () => {
    const job = FIXTURES['storyboard-review'].job;
    const render = (n: number) =>
      renderToStaticMarkup(createElement(StoryboardView, { job: { ...job, aiRequestsPending: n }, draft: null, conflict: false, dispatch: () => undefined, post: () => undefined }));
    expect(render(1)).toContain('The AI is working on your request.');
    expect(render(0)).not.toContain('The AI is working on your request.');
  });
});
