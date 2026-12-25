// Server-side render tests for every view and key state. No DOM needed.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChatEntryView, JobView, StepName } from '../../src/shared/protocol';
import { App } from '../../webview/src/app';
import { ChatView } from '../../webview/src/components/chat';
import { StoryboardView } from '../../webview/src/components/storyboard';
import { initialState } from '../../webview/src/model';
import type { Draft, Tab, VsApi } from '../../webview/src/model';
import { FIXTURES, makeJob } from '../webview/fixtures';
import type { FixtureName } from '../webview/fixtures';

const api: VsApi = { postMessage: () => undefined, getState: () => undefined, setState: () => undefined };

function render(job: JobView, o: { step?: StepName; tab?: Tab; chat?: ChatEntryView[]; model?: string; scene?: string; toast?: boolean } = {}): string {
  const state = initialState(job, o.chat ?? [], o.model);
  const props = { api, initial: state, initialStep: o.step ?? job.step, initialTab: o.tab ?? 'job', ...(o.scene ? { initialScene: o.scene } : {}) };
  return renderToStaticMarkup(createElement(App, props));
}
function renderFixture(name: FixtureName, o: { step?: StepName; tab?: Tab } = {}): string {
  const f = FIXTURES[name];
  return render(f.job, { ...o, chat: f.chat ?? [], ...(f.model ? { model: f.model } : {}) });
}

interface Btn {
  tag: string;
  disabled: boolean;
  name: string;
}
function buttons(html: string): Btn[] {
  const out: Btn[] = [];
  for (const m of html.matchAll(/<vscode-button([^>]*)>(.*?)<\/vscode-button>/gs)) {
    const attrs = m[1] ?? '';
    const label = /aria-label="([^"]*)"/.exec(attrs)?.[1];
    const inner = (m[2] ?? '').replace(/<[^>]+>/g, '').trim();
    out.push({ tag: attrs, disabled: /\sdisabled(=|\s|$)/.test(attrs), name: label ?? inner });
  }
  return out;
}
function btn(html: string, name: string): Btn {
  const b = buttons(html).find((x) => x.name === name);
  if (!b) throw new Error(`no button "${name}" in: ${buttons(html).map((x) => x.name).join(' | ')}`);
  return b;
}
const has = (html: string, name: string) => buttons(html).some((x) => x.name === name);

describe('shell (T4.1-T4.3)', () => {
  it('renders the step bar with reached steps enabled and locked steps explained', () => {
    const html = renderFixture('empty-brief');
    expect(html).toContain('aria-label="Steps"');
    expect(html).toMatch(/aria-current="step"[^>]*>.*Brief/s);
    // Storyboard, Scenes and Final cut are locked and carry a reason.
    expect((html.match(/aria-disabled="true"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('Locked until you confirm the storyboard.');
    expect(html).toContain('Locked until every scene is accepted.');
  });

  it('makes reached steps plain buttons', () => {
    const html = renderFixture('scene-ready');
    expect(html).toMatch(/<button[^>]*class="step reached"[^>]*>/);
    expect(html).not.toContain('Locked until you confirm the storyboard.');
    expect(html).toContain('Locked until every scene is accepted.');
  });

  it('has an aria-live region fed by state', () => {
    const html = renderFixture('storyboard-review');
    expect(html).toMatch(/role="status" aria-live="polite"/);
  });

  it('shows the error banner as an alert', () => {
    const html = render(makeJob({ error: 'The model quota is used up.' }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('The model quota is used up.');
  });

  it('shows the old-scenes banner with Delete old scenes, disabled while work runs (R6.2)', () => {
    const html = render(makeJob({ status: 'scenes_review', oldScenes: ['s1 (Intro)', 's3 (Outro)'] }));
    expect(html).toContain('This job has scenes from the old video format.');
    expect(html).toContain('s1 (Intro), s3 (Outro)');
    expect(btn(html, 'Delete old scenes').disabled).toBe(false);
    const live = render(makeJob({ status: 'building', oldScenes: ['s1 (Intro)'], run: { live: true, paused: false, interrupted: false } }));
    expect(btn(live, 'Delete old scenes').disabled).toBe(true);
    expect(has(render(makeJob({ status: 'scenes_review' })), 'Delete old scenes')).toBe(false);
  });

  it('shows Start building only when status is building and nothing is running', () => {
    const idle = render(makeJob({ status: 'building', canStartBuilding: true }));
    expect(btn(idle, 'Start building').disabled).toBe(false);
    const live = render(makeJob({ status: 'building', run: { live: true, paused: false, interrupted: false } }));
    expect(has(live, 'Start building')).toBe(false);
    const review = render(makeJob({ status: 'storyboard_review' }));
    expect(has(review, 'Start building')).toBe(false);
  });

  it('shows interrupted, sign-in and URL banners with their buttons', () => {
    const intr = renderFixture('interrupted');
    expect(intr).toContain('The last run was interrupted.');
    expect(has(intr, 'Resume')).toBe(true);
    expect(has(intr, 'Start building')).toBe(true);
    const sign = renderFixture('needs-sign-in');
    expect(sign).toContain('Sign-in needed.');
    expect(has(sign, 'Sign in')).toBe(true);
    const url = render(makeJob({ run: { live: true, paused: true, interrupted: false, needsUrlConfirm: 'https://partner.example/docs' } }));
    expect(url).toContain('https://partner.example/docs');
    expect(has(url, 'Allow')).toBe(true);
    expect(has(url, 'Do not allow')).toBe(true);
  });

  it('puts the job title and a status chip in the header', () => {
    const html = renderFixture('scenes-building');
    expect(html).toContain('Checkout flow demo');
    expect(html).toContain('Building scenes');
  });

  it('escapes text from the host', () => {
    const html = render(makeJob({ title: '<img src=x onerror=alert(1)>' }));
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });
});

describe('brief view (T4.4)', () => {
  const html = renderFixture('empty-brief');
  it('has every R3.2 field with a label', () => {
    for (const label of ['What should the video show?', 'Source', 'Look', 'Length in seconds', 'How to run the app', 'Login needed', 'Audience', 'Tone', 'Brand name', 'Brand color', 'Logo file', 'Voice']) {
      expect(html).toContain(label);
    }
  });
  it('offers the four looks', () => {
    for (const l of ['Auto: real product first', 'Real recording', 'Staged screens', 'Text explainer']) expect(html).toContain(l);
  });
  it('limits length to 15..600', () => {
    expect(html).toMatch(/id="b-length"[^>]*min="15"/);
    expect(html).toMatch(/id="b-length"[^>]*max="600"/);
  });
  it('has a Save brief button', () => {
    expect(has(html, 'Save brief')).toBe(true);
  });
  it('a draft shows Start, always clickable: it checks the form and saves before it starts', () => {
    expect(btn(html, 'Start').disabled).toBe(false);
    expect(html).toContain('Fill in what the video should show first.');
    const f = FIXTURES['empty-brief'];
    const ready = render({ ...f.job, brief: { ...f.job.brief, text: 'Show the checkout' } });
    expect(btn(ready, 'Start').disabled).toBe(false);
    expect(ready).toContain('Start saves the brief and lets the crew write a storyboard.');
  });
  it('a held run shows its reason with the right button: Resume for a model error, Allow for a URL, Sign in for a login', () => {
    const model = renderFixture('held-model-error');
    expect(model).toContain('The crew is waiting for you.');
    expect(model).toContain('quota or rate limit');
    expect(has(model, 'Resume')).toBe(true);
    expect(has(model, 'Sign in')).toBe(false);
    const url = renderFixture('held-url');
    expect(url).toContain('https://pay.example.com/checkout');
    expect(has(url, 'Allow')).toBe(true);
    expect(url).not.toContain('The crew is waiting for you.');
    const login = renderFixture('needs-sign-in');
    expect(has(login, 'Sign in')).toBe(true);
    expect(login).not.toContain('The crew is waiting for you.');
  });
  it('a job past draft has no Start button', () => {
    expect(has(renderFixture('storyboard-review', { step: 'brief' }), 'Start')).toBe(false);
  });
  it('fills the form from the saved brief', () => {
    const filled = renderFixture('storyboard-review', { step: 'brief' });
    expect(filled).toContain('Show the new one-page checkout');
    expect(filled).toContain('value="90"');
    expect(filled).toContain('value="npm: dev"');
  });
});

describe('storyboard view (T6.1)', () => {
  const html = renderFixture('storyboard-review');
  const noop = () => undefined;
  it('lists the scenes with editable fields', () => {
    for (let n = 1; n <= 5; n++) {
      expect(html).toContain(`aria-label="Scene ${n} title"`);
      expect(html).toContain(`aria-label="Scene ${n} kind"`);
      expect(html).toContain(`aria-label="Scene ${n} seconds"`);
      expect(html).toContain(`aria-label="Scene ${n} narration"`);
    }
  });
  it('shows version, total length and the estimate', () => {
    expect(html).toContain('Version 3 by you');
    expect(html).toContain('1 min 20 s');
    expect(html).toContain('Estimate: 5 to 100 model requests, 3 recordings, 5 voice clips.');
  });
  it('has reorder, remove, add, refresh and Ask AI controls', () => {
    expect(btn(html, 'Move scene 1 up').disabled).toBe(true);
    expect(btn(html, 'Move scene 1 down').disabled).toBe(false);
    expect(btn(html, 'Move scene 5 down').disabled).toBe(true);
    expect(btn(html, 'Remove scene 2').disabled).toBe(false);
    expect(has(html, 'Add scene')).toBe(true);
    expect(has(html, 'Refresh')).toBe(true);
    expect(has(html, 'Ask AI')).toBe(true);
    expect(has(html, 'Ask AI about scene 3')).toBe(true);
    expect(html).toContain('aria-label="What should the AI change?"');
  });
  it('keeps at least three scenes', () => {
    const three = makeJob();
    if (three.storyboard) three.storyboard = { ...three.storyboard, scenes: three.storyboard.scenes.slice(0, 3) };
    const h = render(three);
    expect(btn(h, 'Remove scene 1').disabled).toBe(true);
    expect(btn(h, 'Remove scene 3').disabled).toBe(true);
  });
  it('shows the roadmap badge', () => {
    const j = makeJob();
    if (j.storyboard) j.storyboard = { ...j.storyboard, scenes: j.storyboard.scenes.map((s, i) => (i === 3 ? { ...s, roadmap: true } : s)) };
    expect(render(j)).toContain('Roadmap');
  });
  it('shows history with Compare and Go back to this', () => {
    expect(html).toContain('<h3>History</h3>');
    expect(btn(html, 'Compare v3 with the current version').disabled).toBe(true);
    expect(btn(html, 'Compare v2 with the current version').disabled).toBe(false);
    expect(btn(html, 'Go back to version 2').disabled).toBe(false);
    expect(btn(html, 'Go back to version 3').disabled).toBe(true);
    expect(html).toContain('Added a declined-card scene');
  });
  it('enables Confirm only when canConfirm', () => {
    expect(btn(html, 'Confirm storyboard').disabled).toBe(false);
    expect(btn(render(makeJob({ canConfirm: false })), 'Confirm storyboard').disabled).toBe(true);
  });
  it('shows the Keep and Undo card with the three lists', () => {
    const h = renderFixture('ai-change-pending');
    expect(h).toContain('The crew changed the storyboard (v3 to v4)');
    expect(h).toContain('+ 3b Declined card (stage, 8 s)');
    expect(h).toContain('- 3 Pay with card (record, 18 s)');
    expect(h).toContain('~ 3 Pay with card: 18 s to 14 s');
    expect(has(h, 'Keep')).toBe(true);
    expect(has(h, 'Undo')).toBe(true);
    expect(has(html, 'Keep')).toBe(false);
  });
  it('locks everything while the final cut renders', () => {
    const h = render(makeJob({ storyboardLocked: true, status: 'rendering' }));
    expect(h).toContain('The storyboard is locked while the final cut renders.');
    expect(btn(h, 'Add scene').disabled).toBe(true);
    expect(btn(h, 'Remove scene 2').disabled).toBe(true);
    expect(btn(h, 'Move scene 2 down').disabled).toBe(true);
    expect(btn(h, 'Confirm storyboard').disabled).toBe(true);
    expect(h).toMatch(/aria-label="Scene 1 title"[^>]*disabled/);
  });
  it('asks before replacing unsaved edits: banner when the host changed under a draft', () => {
    const job = makeJob();
    const sb = job.storyboard;
    if (!sb) throw new Error('fixture');
    const draft: Draft = { base: 2, saving: false, scenes: sb.scenes.map((s) => ({ id: s.id, title: `${s.title} (mine)`, kind: s.kind, seconds: String(s.seconds), narration: s.narration })) };
    const h = renderToStaticMarkup(createElement(StoryboardView, { job, draft, conflict: true, dispatch: noop, post: noop }));
    expect(h).toContain('Storyboard changed.');
    expect(h).toContain('Reload?');
    expect(has(h, 'Reload')).toBe(true);
    expect(has(h, 'Keep my edits')).toBe(true);
    expect(h).toContain('Pay with card (mine)');
    expect(has(h, 'Save storyboard')).toBe(true);
    expect(btn(h, 'Confirm storyboard').disabled).toBe(true);
    const clean = renderToStaticMarkup(createElement(StoryboardView, { job, draft: null, conflict: false, dispatch: noop, post: noop }));
    expect(clean).not.toContain('Storyboard changed.');
  });
  it('explains validation problems inline', () => {
    const job = makeJob();
    const sb = job.storyboard;
    if (!sb) throw new Error('fixture');
    const draft: Draft = { base: 3, saving: false, scenes: sb.scenes.map((s, i) => ({ id: s.id, title: i === 0 ? '' : s.title, kind: s.kind, seconds: i === 1 ? '0' : String(s.seconds), narration: s.narration })) };
    const h = renderToStaticMarkup(createElement(StoryboardView, { job, draft, conflict: false, dispatch: noop, post: noop }));
    expect(h).toContain('Scene 1: Give the scene a title.');
    expect(h).toContain('Scene 2: Seconds must be a number from 1 to 600.');
  });
  it('shows an empty state without a storyboard', () => {
    const j = makeJob();
    delete j.storyboard;
    const h = render(j);
    expect(h).toContain('The crew has not written a storyboard yet');
  });
});

describe('scenes view (T7.13)', () => {
  it('lists scenes with status badges and shows progress for the active scene', () => {
    const h = renderFixture('scenes-building');
    for (const s of ['Accepted', 'Building', 'Waiting']) expect(h).toContain(s);
    expect(h).toContain('role="progressbar"');
    expect(h).toContain('aria-valuenow="42"');
    expect(has(h, 'Pause')).toBe(true);
    expect(has(h, 'Cancel')).toBe(true);
    expect(has(h, 'Resume')).toBe(false);
    expect(has(h, 'Start building')).toBe(false);
  });
  it('shows Resume instead of Pause when paused', () => {
    const j = makeJob({ ...FIXTURES['scenes-building'].job, run: { live: true, paused: true, interrupted: false, sceneId: 's3' } });
    const h = render(j);
    expect(has(h, 'Resume')).toBe(true);
    expect(has(h, 'Pause')).toBe(false);
  });
  it('plays a ready scene with poster, captions and a version dropdown', () => {
    const h = renderFixture('scene-ready');
    expect(h).toMatch(/<video[^>]*src="\/media\/preview.webm"/);
    expect(h).toMatch(/<video[^>]*poster="\/media\/still.svg"/);
    expect(h).toMatch(/<track[^>]*kind="captions"[^>]*src="\/media\/captions.vtt"/);
    expect(h).toContain('v2 (latest)');
    expect(h).toContain('>v1<');
    expect(btn(h, 'Accept').disabled).toBe(false);
    expect(has(h, 'Rebuild')).toBe(true);
    expect(has(h, 'Open scene.html')).toBe(true);
    expect(has(h, 'Send feedback')).toBe(true);
    expect(btn(h, 'Send feedback').disabled).toBe(true);
    expect(btn(h, 'Redo voice').disabled).toBe(true);
    expect(has(h, 'Compare versions')).toBe(true);
    expect(h).toContain('Feedback for this scene');
    expect(h).toContain('Narration (edit to redo the voice and captions)');
  });
  it('offers Undo accept for an accepted scene', () => {
    const h = render(FIXTURES['scene-ready'].job, { scene: 's1' });
    expect(has(h, 'Undo accept')).toBe(true);
    expect(has(h, 'Accept')).toBe(false);
  });
  it('shows a failed scene error with Rebuild', () => {
    const h = renderFixture('scene-failed');
    expect(h).toContain('This scene failed.');
    expect(h).toContain('invalid_inline_script_syntax');
    expect(h).toContain('role="alert"');
    expect(has(h, 'Rebuild')).toBe(true);
  });
  it('disables Accept while the scene is building', () => {
    const h = render(FIXTURES['scenes-building'].job, { scene: 's3' });
    expect(btn(h, 'Accept').disabled).toBe(true);
  });
});

describe('final cut view (T8.2)', () => {
  it('enables Make final cut only when canMakeFinalCut', () => {
    const reached = { brief: 'reached', storyboard: 'reached', scenes: 'reached', final: 'reached' } as const;
    const no = render(makeJob({ steps: reached, status: 'scenes_review' }), { step: 'final' });
    expect(btn(no, 'Make final cut').disabled).toBe(true);
    const yes = render(makeJob({ canMakeFinalCut: true, status: 'scenes_review', steps: { brief: 'reached', storyboard: 'reached', scenes: 'reached', final: 'reached' } }), { step: 'final' });
    expect(btn(yes, 'Make final cut').disabled).toBe(false);
  });
  it('lists outputs with Open, Reveal and Copy', () => {
    const h = renderFixture('final-cut-done');
    expect(h).toContain('final.mp4');
    expect(h).toContain('8.0 MB');
    expect(has(h, 'Open final.mp4')).toBe(true);
    expect(has(h, 'Open subtitles.srt')).toBe(true);
    expect(has(h, 'Reveal in Explorer')).toBe(true);
    expect(has(h, 'Copy to project')).toBe(true);
  });
  it('shows cancellable progress while rendering', () => {
    const j = makeJob({
      status: 'rendering',
      step: 'final',
      steps: { brief: 'reached', storyboard: 'reached', scenes: 'reached', final: 'current' },
      storyboardLocked: true,
      canMakeFinalCut: true,
      run: { live: true, paused: false, interrupted: false, label: 'Rendering scene 2 of 5', progress: 0.3 }
    });
    const h = render(j);
    expect(h).toContain('aria-valuenow="30"');
    expect(h).toContain('Rendering scene 2 of 5');
    expect(has(h, 'Cancel')).toBe(true);
    expect(btn(h, 'Make final cut').disabled).toBe(true);
  });
  it('shows the render error and a way back', () => {
    const j = makeJob({
      status: 'scenes_review',
      step: 'final',
      steps: { brief: 'reached', storyboard: 'reached', scenes: 'reached', final: 'current' },
      error: 'ffmpeg exited with code 1',
      canMakeFinalCut: true
    });
    const h = render(j);
    expect(h).toContain('The final cut did not finish.');
    expect(h).toContain('ffmpeg exited with code 1');
    expect(has(h, 'Back to scenes')).toBe(true);
  });
});

describe('chat tab (T9.3)', () => {
  const f = FIXTURES['storyboard-review'];
  const html = renderFixture('storyboard-review', { tab: 'chat' });
  it('shows entries, run rows and the model chip', () => {
    expect(html).toContain('Make the card scene shorter');
    expect(html).toContain('Updated to v4.');
    expect(html).toContain('<details class="chat-run chat-run-done">');
    expect(html).toContain('<details class="chat-run chat-run-running">');
    expect(html).toContain('Claude Sonnet (own key)');
    expect(html).toContain('role="log"');
  });
  it('has a labelled send box and Send button', () => {
    expect(html).toContain('for="chat-input"');
    expect(html).toContain('id="chat-input"');
    expect(btn(html, 'Send').disabled).toBe(true);
    expect(has(html, 'Stop')).toBe(false);
  });
  it('shows Stop and the caret while a reply streams', () => {
    const h = renderToStaticMarkup(createElement(ChatView, { entries: [...(f.chat ?? []), { id: 'c9', at: '', kind: 'assistant', text: 'Working on' }], streaming: 'c9', post: () => undefined }));
    expect(has(h, 'Stop')).toBe(true);
    expect(h).toContain('class="caret"');
    expect(btn(h, 'Send').disabled).toBe(true);
    expect(h).toContain('Pick a model');
  });
  it('shows a hint when the thread is empty', () => {
    const h = renderToStaticMarkup(createElement(ChatView, { entries: [], post: () => undefined }));
    expect(h).toContain('Ask the crew about this job.');
  });
});
