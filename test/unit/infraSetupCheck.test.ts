import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SetupItem } from '../../src/core/ports';
import { defaultConfig, type DirectorCutConfig } from '../../src/core/config';
import { ProcessRunner } from '../../src/infra/processRunner';
import { RuntimeInstaller, forgetPayloadHash, lockfileHashOf, payloadHashOf } from '../../src/infra/runtimeInstaller';
import { SetupService, type SetupServiceOptions } from '../../src/infra/setupCheck';
import { makeTempDir } from '../helpers/tmp';

const log = { debug() {}, info() {}, warn() {}, error() {} };

function make(over: Partial<SetupServiceOptions> = {}, config: DirectorCutConfig = defaultConfig()) {
  const ext = makeTempDir('dc-ext-');
  mkdirSync(path.join(ext, 'remotion'), { recursive: true });
  writeFileSync(path.join(ext, 'remotion', 'package-lock.json'), '{"a":1}');
  writeFileSync(path.join(ext, 'package.json'), '{"version":"1.0.0"}');
  const ws = makeTempDir('dc-ws-');
  const runtimeRoot = path.join(ws, 'rt');
  const runner = new ProcessRunner();
  const installer = new RuntimeInstaller({ workspaceRoot: ws, extensionPath: ext, runtimeRoot, isTrusted: () => true, runner, log });
  const secrets = { store: new Map<string, string>() };
  const opts: SetupServiceOptions = {
    workspaceRoot: ws,
    extensionPath: ext,
    runtimeRoot,
    config,
    secrets: { get: (k) => Promise.resolve(secrets.store.get(k)), set: (k, v) => Promise.resolve(void secrets.store.set(k, v)), delete: (k) => Promise.resolve(void secrets.store.delete(k)) },
    isTrusted: () => true,
    runner,
    installer,
    log,
    nodePath: process.execPath,
    ...over
  };
  return { svc: new SetupService(opts), opts, secrets };
}

async function installFakeRuntime(opts: SetupServiceOptions, withBrowser = true): Promise<void> {
  const r = opts.runtimeRoot;
  mkdirSync(path.join(r, 'node_modules', 'remotion'), { recursive: true });
  writeFileSync(path.join(r, 'node_modules', 'remotion', 'package.json'), '{}');
  if (withBrowser) mkdirSync(path.join(r, 'node_modules', '.remotion', 'chrome-headless-shell'), { recursive: true });
  writeFileSync(path.join(r, 'runtime.json'), JSON.stringify({ extensionVersion: '1.0.0', lockfileHash: await lockfileHashOf(opts.extensionPath), installedAt: '2026-12-17T00:00:00.000Z', payloadHash: await payloadHashOf(opts.extensionPath) }));
}

const byId = (items: SetupItem[], id: string): SetupItem => items.find((i) => i.id === id)!;

describe('ffprobePath (D-6)', () => {
  it('names the configured ffprobe next to ffmpeg, and warns when the setting points nowhere', async () => {
    const dir = makeTempDir('dc-tools-');
    const ffmpeg = path.join(dir, 'ffmpeg.exe');
    const ffprobe = path.join(dir, 'ffprobe.exe');
    writeFileSync(ffmpeg, '');
    writeFileSync(ffprobe, '');
    const ok = await make({ ffmpegPath: ffmpeg, ffprobePath: ffprobe }).svc.check();
    expect(byId(ok.items, 'ffmpeg')).toMatchObject({ state: 'pass', detail: `${ffmpeg} (ffprobe: ${ffprobe})` });
    const missing = await make({ ffmpegPath: ffmpeg, ffprobePath: path.join(dir, 'nope.exe') }).svc.check();
    expect(byId(missing.items, 'ffmpeg').state).toBe('warn');
    expect(byId(missing.items, 'ffmpeg').detail).toContain('directorsCut.ffprobePath');
  });
});

describe('SetupService.check', () => {
  it('lists all eight items and is not ready without the runtime', async () => {
    const { svc } = make();
    const rep = await svc.check();
    expect(rep.items.map((i) => i.id)).toEqual(['node', 'runtime', 'playwright', 'ffmpeg', 'voice', 'model', 'pathLength', 'trust']);
    expect(byId(rep.items, 'node').state).toBe('pass');
    const rt = byId(rep.items, 'runtime') ;
    expect(rt.state).toBe('fail');
    expect(rt.fixAction).toBe('installRuntime');
    expect(rt.fixCommand).toContain('npm ci');
    expect(rep.ready).toBe(false);
  });

  it('is ready when node, runtime and trust pass; playwright and ffmpeg do not block', async () => {
    const { svc, opts } = make({}, { ...defaultConfig(), voice: { ...defaultConfig().voice, provider: 'none' } });
    await installFakeRuntime(opts);
    const rep = await svc.check();
    expect(byId(rep.items, 'runtime').state).toBe('pass');
    expect(byId(rep.items, 'playwright').state).toBe('warn');
    expect(rep.ready).toBe(true);
  });

  it('fails the runtime when the lockfile changed or the render browser is missing', async () => {
    const { svc, opts } = make();
    await installFakeRuntime(opts, false);
    expect(byId((await svc.check()).items, 'runtime').detail).toContain('browser');
    await installFakeRuntime(opts);
    writeFileSync(path.join(opts.extensionPath, 'remotion', 'package-lock.json'), '{"a":2}');
    expect(byId((await svc.check()).items, 'runtime').detail).toContain('older version');
  });

  it('fails the runtime when the kit files changed but the packages did not, and Install only copies the files', async () => {
    const { svc, opts } = make();
    await installFakeRuntime(opts);
    expect(byId((await svc.check()).items, 'runtime').state).toBe('pass');
    mkdirSync(path.join(opts.extensionPath, 'remotion', 'src', 'kit'), { recursive: true });
    writeFileSync(path.join(opts.extensionPath, 'remotion', 'src', 'kit', 'New.tsx'), 'export const New = 1;');
    forgetPayloadHash(opts.extensionPath);
    const item = byId((await svc.check()).items, 'runtime');
    expect(item.state).toBe('fail');
    expect(item.detail).toContain('runtime files are older than the extension');
    // a runtime from before the hash existed is stale too
    const r = path.join(opts.runtimeRoot, 'runtime.json');
    const info = JSON.parse(readFileSync(r, 'utf8')) as Record<string, unknown>;
    delete info.payloadHash;
    writeFileSync(r, JSON.stringify(info));
    expect(byId((await svc.check()).items, 'runtime').state).toBe('fail');
    // test files and node_modules do not count
    await installFakeRuntime(opts);
    mkdirSync(path.join(opts.extensionPath, 'remotion', 'test'), { recursive: true });
    writeFileSync(path.join(opts.extensionPath, 'remotion', 'test', 'x.test.mjs'), '');
    forgetPayloadHash(opts.extensionPath);
    expect(byId((await svc.check()).items, 'runtime').state).toBe('pass');
  });

  it('flags an old node', async () => {
    const fake = path.join(makeTempDir('dc-node-'), 'node.cjs');
    writeFileSync(fake, '');
    const { svc } = make({ nodePath: fake, runner: { run: () => Promise.resolve({ code: 0, stdoutTail: 'v16.20.0', stderrTail: '', aborted: false }) } as unknown as ProcessRunner });
    const node = byId((await svc.check()).items, 'node');
    expect(node.state).toBe('fail');
  });

  it('warns about a long Windows path only on win32', async () => {
    const long = path.join(makeTempDir('dc-ws-'), 'x'.repeat(100));
    const win = make({ workspaceRoot: long, platform: 'win32' });
    expect(byId((await win.svc.check()).items, 'pathLength').state).toBe('warn');
    const lin = make({ workspaceRoot: long, platform: 'linux' });
    expect(byId((await lin.svc.check()).items, 'pathLength').state).toBe('pass');
  });

  it('fails trust when untrusted', async () => {
    const { svc } = make({ isTrusted: () => false });
    const rep = await svc.check();
    const t = byId(rep.items, 'trust') ;
    expect(t.state).toBe('fail');
    expect(t.fixAction).toBe('trustWorkspace');
    expect(rep.ready).toBe(false);
  });

  it('voice: none passes, cloud needs a stored key, piper needs binary and model', async () => {
    const base = defaultConfig();
    const none = make({}, { ...base, voice: { ...base.voice, provider: 'none' } });
    expect(byId((await none.svc.check()).items, 'voice').state).toBe('pass');

    const oa = make({}, { ...base, voice: { ...base.voice, provider: 'openai' } });
    expect(byId((await oa.svc.check()).items, 'voice').state).toBe('warn');
    oa.secrets.store.set('openai', 'sk-test-key-value');
    expect(byId((await oa.svc.check()).items, 'voice').state).toBe('pass');

    const piper = make({ piperPath: '' }, base);
    const v = byId((await piper.svc.check()).items, 'voice') ;
    expect(v.state).toBe('warn');
    expect(v.fixAction).toBe('installPiper');
    const bin = path.join(piper.opts.workspaceRoot, 'piper-bin');
    const model = path.join(piper.opts.workspaceRoot, 'v.onnx');
    writeFileSync(bin, '');
    writeFileSync(model, '');
    const ok = make({ piperPath: bin, workspaceRoot: piper.opts.workspaceRoot }, { ...base, voice: { ...base.voice, piper: { model } } });
    expect(byId((await ok.svc.check()).items, 'voice').state).toBe('pass');
  });

  it('model item is a pass placeholder', async () => {
    const { svc } = make();
    const m = byId((await svc.check()).items, 'model');
    expect(m).toMatchObject({ state: 'pass', detail: 'checked in the chat view' });
  });
});


describe('copy-paste fix commands are quoted (A-23)', () => {
  it('a hostile folder name cannot run anything', async () => {
    const { psQuote, shQuote, shellLine } = await import('../../src/infra/runtimePaths');
    expect(psQuote('C:\\a"b$(calc)`x\'y')).toBe("'C:\\a\"b$(calc)`x''y'");
    expect(psQuote('a\u2019b')).toBe("'a\u2019\u2019b'");
    expect(shQuote("a'b$(x)")).toBe("'a'\\''b$(x)'");
    const line = shellLine('C:\\x$(calc)', 'npm ci');
    expect(line).not.toContain('"C:');
    expect(line).toMatch(/^(Set-Location '|cd ')/);
  });
});