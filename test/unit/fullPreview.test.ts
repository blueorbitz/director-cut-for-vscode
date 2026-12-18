// The preview is full size, and the large view shows it with a full screen button.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { PREVIEW_MARKER } from '../../src/app/sceneBuild';
import { PREVIEW_CRF, PREVIEW_SCALE } from '../../src/infra/sceneTools';
import { previewHtml } from '../../src/ui/webviewHtml';
import { autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';

const renders = (h: ReturnType<typeof makeHarness>) => h.ports.calls.filter((c) => c.key === 'scene.renderPreview').length;

describe('scene preview is full size', () => {
  it('uses scale 1 for the preview', () => {
    expect(PREVIEW_SCALE).toBe(1);
    expect(PREVIEW_CRF).toBeLessThanOrEqual(23);
  });
});

describe('previewVideo', () => {
  async function ready() {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client);
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.startBuilding(id);
    await svc.whenIdle(id);
    return { h, svc, id };
  }

  it('returns the preview made during the build, with no extra render', async () => {
    const { h, svc, id } = await ready();
    const before = renders(h);
    const file = await svc.previewVideo(id, 's1');
    expect(path.basename(file)).toBe('preview.mp4');
    await expect(fsp.stat(path.join(path.dirname(file), PREVIEW_MARKER))).resolves.toBeTruthy();
    expect(renders(h)).toBe(before);
  });

  it('renders an older small preview again once, then reuses it', async () => {
    const { h, svc, id } = await ready();
    const dir = path.dirname(await svc.previewVideo(id, 's2'));
    await fsp.rm(path.join(dir, PREVIEW_MARKER));
    const before = renders(h);
    const [a, b] = await Promise.all([svc.previewVideo(id, 's2'), svc.previewVideo(id, 's2')]);
    expect(a).toBe(b);
    expect(renders(h)).toBe(before + 1);
    await svc.previewVideo(id, 's2');
    expect(renders(h)).toBe(before + 1);
    expect((await fsp.readdir(dir)).filter((n) => n.includes('partial'))).toEqual([]);
  });

  it('follows the version the user is looking at', async () => {
    const { svc, id } = await ready();
    await svc.rebuild(id, 's1');
    await svc.whenIdle(id);
    await svc.selectSceneVersion(id, 's1', 1);
    expect(await svc.previewVideo(id, 's1')).toMatch(/[\\/]v1[\\/]preview\.mp4$/);
  });

  it('refuses a scene with nothing built', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    const id = await jobBuilding(h, fauxScenes(3));
    await expect(svc.previewVideo(id, 's1')).rejects.toThrow('nothing built yet');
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
  it('offers full screen, actual size and captions, with theme colors only', () => {
    expect(html).toContain('>Full screen<');
    expect(html).toContain("postMessage({ t: 'toggleFullScreen' })");
    expect(html).toContain('Actual size (1:1)');
    expect(html).toContain('<track kind="captions"');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
  it('omits the captions track when there are none', () => {
    expect(previewHtml({ cspSource: 'x', nonce: 'n', title: 't', videoUri: 'u' })).not.toContain('<track');
  });
});
