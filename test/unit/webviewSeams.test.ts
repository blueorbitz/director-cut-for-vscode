// @vitest-environment jsdom
// Seams between the host page and the webview app found during integration.
import { afterEach, describe, expect, it } from 'vitest';
import { appHtml } from '../../src/ui/webviewHtml';
import { initialState, readHostPage } from '../../webview/src/model';
import { installTestDump } from '../../webview/src/testDump';
import { FakeApi, mountApp } from '../webview/dom';
import type { Mounted } from '../webview/dom';
import { FIXTURES } from '../webview/fixtures';

const mounted: Mounted[] = [];
afterEach(async () => {
  while (mounted.length) await mounted.pop()?.unmount();
});

describe('host page handshake (job id and mode)', () => {
  it('reads data-mode, data-job-id and data-test from the page the host writes', () => {
    const html = appHtml({ cspSource: 'vscode-resource:', nonce: 'n', mode: 'storyboard', jobId: 'job-7', title: 'T', scriptUri: 'x.js', test: true });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(readHostPage(doc.body.dataset)).toEqual({ mode: 'storyboard', jobId: 'job-7', test: true });
    const plain = new DOMParser().parseFromString(appHtml({ cspSource: 'c', nonce: 'n', mode: 'panel', jobId: 'j', title: 'T', scriptUri: 'x.js' }), 'text/html');
    expect(readHostPage(plain.body.dataset)).toEqual({ mode: 'panel', jobId: 'j', test: false });
    expect(readHostPage({})).toEqual({ mode: 'panel', test: false });
  });

  it('keeps the job id with setState, so the host can restore the panel after a reload', async () => {
    const api = new FakeApi();
    const m = await mountApp({ api, jobId: 'job-7' });
    mounted.push(m);
    expect((api.state as { jobId?: string }).jobId).toBe('job-7');
    await m.host({ t: 'state', job: FIXTURES['storyboard-review'].job });
    expect((api.state as { jobId?: string }).jobId).toBe('job-7');
  });

  it('falls back to the job of the first state when the page carries no id', async () => {
    const api = new FakeApi();
    const m = await mountApp({ api, initial: initialState(FIXTURES['storyboard-review'].job) });
    mounted.push(m);
    expect((api.state as { jobId?: string }).jobId).toBe(FIXTURES['storyboard-review'].job.id);
  });

  it("storyboard mode shows only the storyboard step: rows, no step bar, no tabs, whatever the job's step", async () => {
    const job = { ...FIXTURES['scene-ready'].job };
    const m = await mountApp({ initial: initialState(job), mode: 'storyboard', jobId: job.id });
    mounted.push(m);
    expect(m.html).not.toContain('aria-label="Steps"');
    expect(m.html).not.toContain('role="tablist"');
    expect(m.container.querySelectorAll('.scene-title').length).toBe(job.storyboard?.scenes.length);
  });

  it('an unknown host message type leaves the app as it was (it used to crash the whole view)', async () => {
    const m = await mountApp({ initial: initialState(FIXTURES['storyboard-review'].job) });
    mounted.push(m);
    const before = m.html;
    await m.host({ t: 'dc:dump', id: 'x' } as unknown as Parameters<Mounted['host']>[0]);
    expect(m.html).toBe(before);
  });

  it('answers the test-only dc:dump with the rendered text when installed', async () => {
    const api = new FakeApi();
    const root = document.createElement('div');
    root.id = 'root';
    root.textContent = 'Hello rows';
    document.body.appendChild(root);
    installTestDump(api, window, document);
    window.dispatchEvent(new MessageEvent('message', { data: { t: 'dc:dump', id: 'd1' } }));
    expect(api.sent).toEqual([{ t: 'dc:dump', id: 'd1', text: 'Hello rows', html: 'Hello rows', errors: [] }]);
    root.remove();
  });
});
