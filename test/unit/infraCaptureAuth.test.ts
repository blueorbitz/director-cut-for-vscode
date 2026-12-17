import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthSession } from '../../src/infra/authSession';
import { Capture } from '../../src/infra/capture';
import { ProcessRunner } from '../../src/infra/processRunner';
import { makeTempDir } from '../helpers/tmp';

const fx = (n: string): string => path.resolve(__dirname, '../fixtures/infra', n);

function runtimeWith(...scripts: Array<[string, string]>): string {
  const root = path.join(makeTempDir('dc-rt-'), 'runtime');
  mkdirSync(root, { recursive: true });
  for (const [from, to] of scripts) copyFileSync(fx(from), path.join(root, to));
  return root;
}

afterEach(() => {
  delete process.env.FAKE_MODE;
});

const req = (root: string, over: Record<string, unknown> = {}) => ({
  jobId: 'j1',
  sceneId: 's1',
  url: 'http://localhost:3000/',
  steps: [{ action: 'goto' as const, url: '/' }],
  viewport: { width: 1280, height: 720 },
  outDir: path.join(root, '..', 'out'),
  signal: new AbortController().signal,
  ...over
});

describe('Capture', () => {
  it('runs capture.mjs from the runtime with the browsers path and returns the files', async () => {
    const root = runtimeWith(['fake-capture.mjs', 'capture.mjs']);
    const progress: Array<{ percent?: number; label?: string }> = [];
    const cap = new Capture({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath, masks: ['.email'] });
    const r = await cap.capture(req(root, { authStatePath: '/abs/state.json', masks: ['.card'], onProgress: (p: { percent?: number; label?: string }) => progress.push(p) }));
    expect(path.basename(r.clip)).toBe('clip.webm');
    expect(existsSync(r.still)).toBe(true);
    const ev = JSON.parse(readFileSync(r.events, 'utf8')) as { input: Record<string, unknown>; cwd: string; browsers: string };
    expect(ev.input).toMatchObject({ url: 'http://localhost:3000/', authState: '/abs/state.json', masks: ['.email', '.card'], viewport: { width: 1280, height: 720 } });
    expect(path.resolve(ev.cwd).toLowerCase()).toBe(path.resolve(root).toLowerCase());
    expect(ev.browsers).toBe(path.join(root, 'browsers'));
    expect(progress).toEqual([{ percent: 50, label: 'step 1/2: goto' }]);
    expect(readdirSync(path.join(root, 'tmp'))).toEqual([]);
  });

  it('maps exit 42 to LOGIN_REQUIRED', async () => {
    const root = runtimeWith(['fake-capture.mjs', 'capture.mjs']);
    process.env.FAKE_MODE = 'login';
    await expect(new Capture({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath }).capture(req(root))).rejects.toMatchObject({ code: 'LOGIN_REQUIRED' });
  });

  it('keeps the script error code', async () => {
    const root = runtimeWith(['fake-capture.mjs', 'capture.mjs']);
    process.env.FAKE_MODE = 'refused';
    await expect(new Capture({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath }).capture(req(root))).rejects.toMatchObject({ code: 'SECRET_FIELD_REFUSED' });
  });

  it('reports a crash as CAPTURE_FAILED with stderr', async () => {
    const root = runtimeWith(['fake-capture.mjs', 'capture.mjs']);
    process.env.FAKE_MODE = 'crash';
    await expect(new Capture({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath }).capture(req(root))).rejects.toMatchObject({ code: 'CAPTURE_FAILED', message: expect.stringContaining('boom') as string });
  });

  it('aborts a hanging capture within 5 s', async () => {
    const root = runtimeWith(['fake-capture.mjs', 'capture.mjs']);
    process.env.FAKE_MODE = 'hang';
    const ac = new AbortController();
    const cap = new Capture({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath });
    const p = cap.capture(req(root, { signal: ac.signal, onProgress: () => ac.abort() }));
    const t0 = Date.now();
    await expect(p).rejects.toMatchObject({ code: 'ABORTED' });
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('says so when the runtime is not installed', async () => {
    const root = runtimeWith();
    await expect(new Capture({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath }).capture(req(root))).rejects.toMatchObject({ code: 'RUNTIME_MISSING' });
  });
});

describe('AuthSession', () => {
  const make = (root: string) => new AuthSession({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath, cancelGraceMs: 2000 });

  it('keeps the child alive until save, then the state file exists', async () => {
    const root = runtimeWith(['fake-auth.mjs', 'auth.mjs']);
    const state = path.join(root, '..', 'auth', 'state.json');
    const auth = make(root);
    const h = auth.signIn('http://localhost:3000/login', state);
    await h.ready;
    expect(await auth.exists(state)).toBe(false);
    await h.save();
    expect(await auth.exists(state)).toBe(true);
    await auth.forget(state);
    expect(await auth.exists(state)).toBe(false);
  });

  it('cancel ends the child without a state file', async () => {
    const root = runtimeWith(['fake-auth.mjs', 'auth.mjs']);
    const state = path.join(root, '..', 'auth', 'state.json');
    const auth = make(root);
    const h = auth.signIn('http://localhost:3000/login', state);
    await h.ready;
    await h.cancel();
    expect(await auth.exists(state)).toBe(false);
  });

  it('rejects ready with the script message when the browser cannot start', async () => {
    const root = runtimeWith(['fake-auth.mjs', 'auth.mjs']);
    process.env.FAKE_MODE = 'fail-start';
    const h = make(root).signIn('http://localhost:3000/login', path.join(root, 's.json'));
    await expect(h.ready).rejects.toMatchObject({ code: 'SIGNIN_FAILED', message: expect.stringContaining('could not start') as string });
  });

  it('save after the user closed the browser reports SIGNIN_CANCELLED', async () => {
    const root = runtimeWith(['fake-auth.mjs', 'auth.mjs']);
    process.env.FAKE_MODE = 'closed';
    const h = make(root).signIn('http://localhost:3000/login', path.join(root, 's.json'));
    await h.ready;
    await new Promise((r) => setTimeout(r, 500));
    await expect(h.save()).rejects.toMatchObject({ code: 'SIGNIN_CANCELLED' });
  });

  it('rejects when the runtime is missing', async () => {
    const root = runtimeWith();
    const h = make(root).signIn('http://localhost:3000/login', path.join(root, 's.json'));
    await expect(h.ready).rejects.toMatchObject({ code: 'RUNTIME_MISSING' });
  });
});

describe('AuthSession safety (A-05, A-06, A-15)', () => {
  const make = (root: string, trusted = true) =>
    new AuthSession({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath, cancelGraceMs: 2000, isTrusted: () => trusted });

  it('cancel() before the browser exists returns quickly and never starts the browser', async () => {
    const root = runtimeWith(['fake-auth.mjs', 'auth.mjs']);
    const h = make(root).signIn('http://localhost:3000/login', path.join(root, 's.json'));
    const t0 = Date.now();
    await Promise.race([h.cancel(), new Promise((_r, rej) => setTimeout(() => rej(new Error('cancel hung')), 4000))]);
    expect(Date.now() - t0).toBeLessThan(4000);
    await expect(h.ready).rejects.toMatchObject({ code: 'SIGNIN_CANCELLED' });
  });

  it('refuses to sign in or run any script in an untrusted workspace', async () => {
    const root = runtimeWith(['fake-auth.mjs', 'auth.mjs', ], ['fake-capture.mjs', 'capture.mjs']);
    expect(() => make(root, false).signIn('http://localhost:3000/login', path.join(root, 's.json'))).toThrow(/untrusted/i);
    await expect(
      new Capture({ runtimeRoot: root, runner: new ProcessRunner(), nodePath: process.execPath, isTrusted: () => false }).capture(req(root))
    ).rejects.toMatchObject({ code: 'UNTRUSTED' });
  });

  it('forget deletes only the single .json file, never a folder', async () => {
    const root = runtimeWith();
    const dir = path.join(root, '..', 'victim');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'thesis.docx'), 'x');
    const auth = make(root);
    await expect(auth.forget(dir)).rejects.toMatchObject({ code: 'REFUSED' });
    await expect(auth.forget(path.join(dir, 'thesis.docx'))).rejects.toMatchObject({ code: 'REFUSED' });
    mkdirSync(path.join(dir, 'a.json'));
    await expect(auth.forget(path.join(dir, 'a.json'))).rejects.toMatchObject({ code: 'REFUSED' });
    expect(existsSync(path.join(dir, 'thesis.docx'))).toBe(true);
    await auth.forget(path.join(dir, 'missing.json'));
  });
});