// Full quality preview for careful review: rendered once at full size, reused after, and the page that shows it.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { previewHtml } from '../../src/ui/webviewHtml';
import { autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';

describe('fullQualityPreview', () => {
  async function ready() {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client);
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.startBuilding(id);
    await svc.whenIdle(id);
    return { h, svc, id };
  }

  it('renders at full quality once and reuses the file', async () => {
    const { h, svc, id } = await ready();
    const before = h.ports.calls.filter((c) => c.key === 'scene.renderPreview').length;
    const file = await svc.fullQualityPreview(id, 's1');
    expect(path.basename(file)).toBe('preview-full.mp4');
    await expect(fsp.stat(file)).resolves.toBeTruthy();
    const calls = h.ports.calls.filter((c) => c.key === 'scene.renderPreview');
    expect(calls).toHaveLength(before + 1);
    expect(calls[calls.length - 1]?.args[2]).toBe('full');
    const again = await svc.fullQualityPreview(id, 's1');
    expect(again).toBe(file);
    expect(h.ports.calls.filter((c) => c.key === 'scene.renderPreview')).toHaveLength(before + 1);
  });

  it('shares one render between two requests at the same time and leaves no partial file', async () => {
    const { h, svc, id } = await ready();
    const before = h.ports.calls.filter((c) => c.key === 'scene.renderPreview').length;
    const [a, b] = await Promise.all([svc.fullQualityPreview(id, 's2'), svc.fullQualityPreview(id, 's2')]);
    expect(a).toBe(b);
    expect(h.ports.calls.filter((c) => c.key === 'scene.renderPreview')).toHaveLength(before + 1);
    expect((await fsp.readdir(path.dirname(a))).filter((n) => n.includes('partial'))).toEqual([]);
  });

  it('follows the version the user is looking at', async () => {
    const { svc, id } = await ready();
    await svc.rebuild(id, 's1');
    await svc.whenIdle(id);
    await svc.selectSceneVersion(id, 's1', 1);
    expect(await svc.fullQualityPreview(id, 's1')).toMatch(/[\\/]v1[\\/]preview-full\.mp4$/);
  });

  it('refuses a scene with nothing built', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    const id = await jobBuilding(h, fauxScenes(3));
    await expect(svc.fullQualityPreview(id, 's1')).rejects.toThrow('nothing built yet');
  });
});

describe('previewHtml', () => {
  const html = previewHtml({ cspSource: 'vscode-resource:', nonce: 'N0NCE', title: 'Scene <b>x</b>', videoUri: 'vscode-resource://a/b.mp4?x="1"', captionsUri: 'vscode-resource://a/c.vtt' });

  it('has a strict CSP with a nonce and no remote sources', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-N0NCE'");
    expect(html).not.toMatch(/https?:\/\//);
  });
  it('escapes the title and the video address', () => {
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('Scene &lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('&quot;1&quot;');
  });
  it('offers actual size, captions and uses only theme colors', () => {
    expect(html).toContain('Actual size (1:1)');
    expect(html).toContain('<track kind="captions"');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
  it('omits the captions track when there are none', () => {
    expect(previewHtml({ cspSource: 'x', nonce: 'n', title: 't', videoUri: 'u' })).not.toContain('<track');
  });
});
