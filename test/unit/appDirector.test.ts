import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext } from '../../src/app/appContext';
import { clearPendingUrl, readPendingUrl, runAiRequest, runUnderstanding } from '../../src/app/director';
import { isValidRange, readGitRange } from '../../src/app/gitRange';
import { call, calls, fail, say } from '../helpers/fakeModel';
import { makeHarness } from '../helpers/appHarness';
import { makeBrief, makeScenes } from '../helpers/fixtures';

async function setup(brief = makeBrief({ source: { type: 'none', value: '' } })) {
  const h = makeHarness();
  const ctx = createAppContext(h.deps, h.options);
  const job = await h.store.create({ title: 'Demo', brief });
  await h.store.transition(job.id, 'understanding', 'orchestrator');
  return { h, ctx, id: job.id, signal: new AbortController().signal };
}

describe('runUnderstanding', () => {
  it('runs the director and ends in storyboard_review', async () => {
    const { h, ctx, id, signal } = await setup();
    h.client.enqueue(calls(call('save_storyboard', { scenes: makeScenes(3), summary: 'draft' }, 'c1')), say('Saved.'));
    expect(await runUnderstanding(ctx, id, signal)).toBe('storyboard');
    const state = await h.store.get(id);
    expect(state.status).toBe('storyboard_review');
    expect(state.storyboardVersion).toBe(1);
    // the first message is the director prompt with the storyboarding skill and the task
    const prompt = h.client.firstPrompt();
    expect(prompt).toContain('You are the director');
    expect(prompt).toContain('# Skill: storyboarding');
    expect(prompt).toContain('Finish by calling save_storyboard');
    expect(h.client.violations).toEqual([]);
    const runs = (await h.store.readLog(id, 'agent-runs.jsonl')) as Array<{ role: string }>;
    expect(runs.map((r) => r.role)).toEqual(['director']);
  });

  it('analyzes a folder with no model call and writes analysis.json', async () => {
    const h = makeHarness();
    await fsp.writeFile(path.join(h.workspaceRoot, 'package.json'), '{"name":"shop","scripts":{"dev":"vite"}}');
    const ctx = createAppContext(h.deps, h.options);
    const job = await h.store.create({ title: 'Demo', brief: makeBrief({ source: { type: 'folder', value: '.' } }) });
    await h.store.transition(job.id, 'understanding', 'orchestrator');
    h.client.enqueue(calls(call('save_storyboard', { scenes: makeScenes(3) })), say('ok'));
    await runUnderstanding(ctx, job.id, new AbortController().signal);
    const a = JSON.parse(await fsp.readFile(path.join(h.store.jobDir(job.id), 'analysis.json'), 'utf8'));
    expect(a.name).toBe('shop');
    expect(h.client.calls).toHaveLength(2);
  });

  it('fails with a clear message when the source folder is missing, before any model call', async () => {
    const { h, ctx, id, signal } = await setup(makeBrief({ source: { type: 'folder', value: 'missing-dir' } }));
    expect(await runUnderstanding(ctx, id, signal)).toBe('failed');
    const s = await h.store.get(id);
    expect(s.status).toBe('failed');
    expect(s.error).toContain('Could not read the source');
    expect(h.client.calls).toHaveLength(0);
  });

  it('reads a git range through an injected git runner', async () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    const job = await h.store.create({ title: 'Demo', brief: makeBrief({ source: { type: 'gitRange', value: 'main..HEAD', range: 'main..HEAD' } }) });
    await h.store.transition(job.id, 'understanding', 'orchestrator');
    const seen: string[][] = [];
    h.client.enqueue(calls(call('save_storyboard', { scenes: makeScenes(3) })), say('ok'));
    const out = await runUnderstanding(ctx, job.id, new AbortController().signal, {
      gitRunner: async (args) => {
        seen.push(args);
        return args[0] === 'diff' ? 'src/a.ts\nREADME.md\n' : 'Add feature\nFix bug\n';
      }
    });
    expect(out).toBe('storyboard');
    expect(seen.map((a) => a[0])).toEqual(['diff', 'log']);
    const gr = JSON.parse(await fsp.readFile(path.join(h.store.jobDir(job.id), 'git-range.json'), 'utf8'));
    expect(gr).toEqual({ range: 'main..HEAD', changedFiles: ['src/a.ts', 'README.md'], commits: ['Add feature', 'Fix bug'] });
  });

  it('fails when the director never saves a storyboard, and keeps what it said', async () => {
    const { h, ctx, id, signal } = await setup();
    h.client.enqueue(say('I cannot do that.'));
    expect(await runUnderstanding(ctx, id, signal)).toBe('failed');
    const s = await h.store.get(id);
    expect(s.status).toBe('failed');
    expect(s.error).toContain('did not save a storyboard');
    expect(s.error).toContain('I cannot do that.');
  });

  it('fails with a readable message on a model error', async () => {
    const { h, ctx, id, signal } = await setup();
    h.client.enqueue(fail('quota', 'Too many requests'));
    expect(await runUnderstanding(ctx, id, signal)).toBe('failed');
    expect((await h.store.get(id)).error).toContain('quota');
  });

  it('waits for the user when a third-party URL needs confirmation', async () => {
    const { h, ctx, id, signal } = await setup(makeBrief({ source: { type: 'url', value: 'https://example.com/' } }));
    h.client.enqueue(calls(call('explore_url', { url: 'https://example.com/' }, 'c1')), say('Waiting for the user.'));
    const events: string[] = [];
    ctx.bus.on((e) => events.push(e.kind));
    expect(await runUnderstanding(ctx, id, signal)).toBe('needsUrl');
    expect((await h.store.get(id)).status).toBe('understanding');
    expect(await readPendingUrl(ctx, id)).toBe('https://example.com/');
    expect(events).toContain('needUrlConfirm');
    await clearPendingUrl(ctx, id);
    expect(await readPendingUrl(ctx, id)).toBeUndefined();
  });

  it('returns cancelled when the signal aborts', async () => {
    const { h, ctx, id } = await setup();
    const ac = new AbortController();
    h.client.enqueue({ kind: 'hang' });
    const p = runUnderstanding(ctx, id, ac.signal);
    setTimeout(() => ac.abort(), 10);
    expect(await p).toBe('cancelled');
    expect((await h.store.get(id)).status).toBe('understanding');
  });
});

describe('runAiRequest', () => {
  it('runs the director with the request text and returns its reply', async () => {
    const { h, ctx, id, signal } = await setup();
    h.client.enqueue(calls(call('save_storyboard', { scenes: makeScenes(3) })), say('ok'));
    await runUnderstanding(ctx, id, signal);
    h.client.enqueue(calls(call('edit_storyboard', { storyboardVersion: 1, ops: [{ op: 'update', sceneId: 's1', fields: { seconds: 5 } }] })), say('Shortened s1.'));
    const req = await h.store.enqueue(id, { type: 'ai', text: 'make the first scene shorter' });
    const reply = await runAiRequest(ctx, id, req, signal);
    expect(reply).toBe('Shortened s1.');
    expect(h.client.firstPrompt(2)).toContain('make the first scene shorter');
    expect((await h.store.get(id)).storyboardVersion).toBe(2);
  });
});

describe('git range', () => {
  it('accepts ranges and refuses option-like input', async () => {
    for (const ok of ['main..HEAD', 'v1.0...v2.0', 'HEAD~3..HEAD', 'abc123', 'feature/x..main']) expect(isValidRange(ok), ok).toBe(true);
    for (const bad of ['--output=x', '-p', 'a b', 'a;rm', '', '$(x)']) expect(isValidRange(bad), bad).toBe(false);
    await expect(readGitRange('.', '--output=x', async () => '')).rejects.toThrow('not a git range');
  });
});
