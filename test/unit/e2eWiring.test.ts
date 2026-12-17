// Cross-worker wiring closed by the E2E integrator: appContext fills ToolEnv from config only (A-26, A-19).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppContext, trustedRunUrls } from '../../src/app/appContext';
import { needsThirdPartyConfirmation } from '../../src/app/director';
import { createJobService } from '../../src/app/jobService';
import { fauxScenes, jobBuilding } from '../helpers/appHarness';
import { authStatePathOf, dataRootOf, runtimeRootOf } from '../../src/core/config';
import { makeHarness } from '../helpers/appHarness';

describe('appContext wiring', () => {
  it('ownHosts come from config.run.url and config.auth.site only (A-26)', () => {
    const h = makeHarness({
      config: (c) => {
        c.config.run.url = 'http://localhost:5173';
        c.config.auth.site = 'https://login.example.test/signin';
      }
    });
    const ctx = createAppContext(h.deps, h.options);
    expect(ctx.toolEnv.ownHosts).toEqual(['http://localhost:5173', 'https://login.example.test/signin']);
  });

  it('ownHosts follow a new config', () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    expect(ctx.toolEnv.ownHosts).toEqual([]);
    const next = structuredClone(h.deps.config);
    next.config.run.url = 'http://localhost:3000';
    ctx.setConfig(next);
    expect(ctx.toolEnv.ownHosts).toEqual(['http://localhost:3000']);
  });

  it('denyDirs are the sign-in file, <data>/auth and the runtime, not dirname(auth.storage) (A-19)', () => {
    const h = makeHarness({ config: (c) => void (c.config.auth.storage = 'state.json') });
    const ctx = createAppContext(h.deps, h.options);
    const c = h.deps.config.config;
    const root = h.workspaceRoot;
    expect(ctx.toolEnv.denyDirs).toEqual([authStatePathOf(c, root), path.join(dataRootOf(c, root), 'auth'), runtimeRootOf(c, root)]);
    expect(ctx.toolEnv.denyDirs).not.toContain(root);
  });
});

describe('run rows name the model (C-16)', () => {
  it('a real runner row reaches the chat thread with the model name', async () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    const id = await jobBuilding(h, fauxScenes(3));
    await ctx.chat.appendRun({ runId: 'r1', jobId: id, role: 'chat', status: 'done', label: 'Chat', model: 'Test Model' });
    const rows = (await ctx.chat.list(id)).filter((e) => e.kind === 'run');
    expect(rows.at(-1)?.run?.model).toBe('Test Model');
  });
});

describe('run.url is trusted only on loopback (A-26)', () => {
  it('keeps loopback and drops other hosts', () => {
    expect(trustedRunUrls(['http://localhost:5173', 'https://evil.example.org', undefined, 'http://127.0.0.1:3000'])).toEqual(['http://localhost:5173', 'http://127.0.0.1:3000']);
  });

  it('a non-loopback run.url still needs confirmation in the director', () => {
    expect(needsThirdPartyConfirmation('https://evil.example.org/', [], 'https://evil.example.org')).toBe(true);
    expect(needsThirdPartyConfirmation('http://localhost:5173/', [], 'http://localhost:5173')).toBe(false);
  });
});

describe('sign-in handles (A-15)', () => {
  it('a second signIn cancels the first browser, and dispose cancels the last one', async () => {
    const h = makeHarness({ config: (c) => void (c.config.auth.site = 'http://localhost:3000/login') });
    const svc = createJobService(h.deps, h.options);
    const id = await jobBuilding(h, fauxScenes(3));
    const count = (key: string) => h.ports.calls.filter((c) => c.key === key).length;
    await svc.signIn(id);
    expect(count('auth.cancel')).toBe(0);
    await svc.signIn(id);
    expect(count('auth.signIn')).toBe(2);
    expect(count('auth.cancel')).toBe(1);
    svc.dispose();
    await new Promise((r) => setImmediate(r));
    expect(count('auth.cancel')).toBe(2);
  });
});