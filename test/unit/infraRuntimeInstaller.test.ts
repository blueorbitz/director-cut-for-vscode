import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PortError } from '../../src/core/ports';
import { RuntimeInstaller, readRuntimeInfo, type RuntimeInstallerOptions } from '../../src/infra/runtimeInstaller';
import { ProcessRunner, type RunResult, type RunSpec } from '../../src/infra/processRunner';
import { resolveNode, resolveNpm } from '../../src/infra/runtimePaths';
import { makeTempDir } from '../helpers/tmp';

const log = { debug() {}, info() {}, warn() {}, error() {} };
const noProgress = (): void => undefined;
const sig = (): AbortSignal => new AbortController().signal;

function makeExtension(lock = '{"lockfileVersion":3}'): string {
  const ext = makeTempDir('dc-ext-');
  const r = path.join(ext, 'runtime');
  mkdirSync(path.join(r, 'src', 'kit'), { recursive: true });
  mkdirSync(path.join(r, 'dist'), { recursive: true });
  mkdirSync(path.join(r, 'lib'), { recursive: true });
  writeFileSync(path.join(r, 'dist', 'dc-kit.js'), '//');
  writeFileSync(path.join(r, 'lib', 'stage.mjs'), '//');
  mkdirSync(path.join(r, 'test'), { recursive: true });
  mkdirSync(path.join(r, 'node_modules', 'x'), { recursive: true });
  writeFileSync(path.join(ext, 'package.json'), '{"version":"1.2.3"}');
  writeFileSync(path.join(r, 'package.json'), '{}');
  writeFileSync(path.join(r, 'package-lock.json'), lock);
  writeFileSync(path.join(r, 'render.mjs'), '//');
  writeFileSync(path.join(r, 'src', 'kit', 'a.ts'), 'x');
  writeFileSync(path.join(r, 'test', 't.mjs'), 'x');
  writeFileSync(path.join(r, 'node_modules', 'x', 'i.js'), 'x');
  return ext;
}

class FakeRunner {
  calls: RunSpec[] = [];
  run(spec: RunSpec): Promise<RunResult> {
    this.calls.push(spec);
    const joined = spec.args.join(' ');
    if (/\bci$/.test(joined) && spec.cwd) {
      mkdirSync(path.join(spec.cwd, 'node_modules', 'hyperframes'), { recursive: true });
      writeFileSync(path.join(spec.cwd, 'node_modules', 'hyperframes', 'package.json'), '{}');
    }
    return Promise.resolve({ code: 0, stdoutTail: '', stderrTail: '', aborted: false });
  }
}

function setup(over: Partial<RuntimeInstallerOptions> = {}): { inst: RuntimeInstaller; runner: FakeRunner; root: string; ext: string; ws: string } {
  const ext = makeExtension();
  const ws = makeTempDir('dc-ws-');
  const root = path.join(ws, '.director-cut', 'runtime');
  const runner = new FakeRunner();
  const inst = new RuntimeInstaller({
    workspaceRoot: ws,
    extensionPath: ext,
    runtimeRoot: root,
    isTrusted: () => true,
    runner: runner as unknown as ProcessRunner,
    log,
    nodePath: process.execPath,
    ...over
  });
  return { inst, runner, root, ext, ws };
}

describe('npm resolution', () => {
  it('finds node and runs npm without a shell', async () => {
    const node = resolveNode();
    expect(node).toBeTruthy();
    const npm = resolveNpm(node!);
    expect(npm).toBeTruthy();
    const res = await new ProcessRunner().run({ cmd: npm!.cmd, args: [...npm!.prefix, '--version'] });
    expect(res.code).toBe(0);
    expect(res.stdoutTail).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('RuntimeInstaller.installRuntime', () => {
  it('copies payload without node_modules and test, runs npm ci with isolated cache, writes runtime.json', async () => {
    const { inst, runner, root, ext } = setup();
    await inst.installRuntime(noProgress, sig());
    expect(existsSync(path.join(root, 'src', 'kit', 'a.ts'))).toBe(true);
    expect(existsSync(path.join(root, 'render.mjs'))).toBe(true);
    expect(existsSync(path.join(root, 'dist', 'dc-kit.js'))).toBe(true);
    expect(existsSync(path.join(root, 'lib', 'stage.mjs'))).toBe(true);
    expect(existsSync(path.join(root, 'package-lock.json'))).toBe(true);
    expect(existsSync(path.join(root, 'test'))).toBe(false);
    expect(existsSync(path.join(root, 'node_modules', 'x'))).toBe(false);
    const ci = runner.calls[0]!;
    expect(ci.args.at(-1)).toBe('ci');
    expect(ci.cwd).toBe(root);
    expect(ci.env).toMatchObject({ npm_config_cache: path.join(root, '.npm-cache'), npm_config_audit: 'false', npm_config_fund: 'false' });
    expect(runner.calls[1]!.args).toEqual(['ensure-browser.mjs']);
    const info = await readRuntimeInfo(root);
    expect(info?.extensionVersion).toBe('1.2.3');
    expect(info?.lockfileHash).toBe(createHash('sha256').update(readFileSync(path.join(ext, 'runtime', 'package-lock.json'))).digest('hex'));
  });

  it('is idempotent and reinstalls when the lockfile changes', async () => {
    const { inst, runner, ext } = setup();
    await inst.installRuntime(noProgress, sig());
    expect(runner.calls.length).toBe(2);
    await inst.installRuntime(noProgress, sig());
    expect(runner.calls.length).toBe(2);
    writeFileSync(path.join(ext, 'runtime', 'package-lock.json'), '{"lockfileVersion":3,"changed":true}');
    await inst.installRuntime(noProgress, sig());
    expect(runner.calls.length).toBe(4);
  });

  it('replaces an old Remotion runtime: its packages go and npm ci runs again', async () => {
    const { inst, runner, root } = setup();
    await inst.installRuntime(noProgress, sig());
    expect(runner.calls.length).toBe(2);
    // The folder now looks like the runtime of the Remotion version.
    mkdirSync(path.join(root, 'node_modules', 'remotion'), { recursive: true });
    writeFileSync(path.join(root, 'node_modules', 'remotion', 'package.json'), '{}');
    writeFileSync(path.join(root, 'bundle-scene.mjs'), '//');
    expect(await inst.isOldRemotionRuntime()).toBe(true);
    expect(await inst.isCurrent()).toBe(false);
    const labels: string[] = [];
    await inst.installRuntime((p) => p.label && labels.push(p.label), sig());
    expect(labels[0]).toBe('Replacing the old Remotion runtime with HyperFrames');
    expect(runner.calls.length).toBe(4);
    expect(existsSync(path.join(root, 'node_modules', 'remotion'))).toBe(false);
    expect(existsSync(path.join(root, 'bundle-scene.mjs'))).toBe(false);
    expect(await inst.isOldRemotionRuntime()).toBe(false);
  });

  it('is blocked in an untrusted workspace and writes nothing', async () => {
    const { inst, root } = setup({ isTrusted: () => false });
    await expect(inst.installRuntime(noProgress, sig())).rejects.toMatchObject({ code: 'UNTRUSTED' });
    await expect(inst.installPiper(noProgress, sig())).rejects.toMatchObject({ code: 'UNTRUSTED' });
    expect(existsSync(root)).toBe(false);
  });

  it('reports npm failure with a PortError', async () => {
    const { inst, runner } = setup();
    runner.run = () => Promise.resolve({ code: 1, stdoutTail: '', stderrTail: 'ENOTFOUND registry', aborted: false });
    await expect(inst.installRuntime(noProgress, sig())).rejects.toBeInstanceOf(PortError);
  });

  it('removeRuntime only removes a folder it created', async () => {
    const { inst, root, ws } = setup();
    await inst.installRuntime(noProgress, sig());
    await inst.removeRuntime();
    expect(existsSync(root)).toBe(false);
    const other = path.join(ws, 'other');
    mkdirSync(other);
    writeFileSync(path.join(other, 'keep.txt'), 'x');
    const s2 = setup({ runtimeRoot: other, workspaceRoot: ws });
    await s2.inst.removeRuntime();
    expect(existsSync(path.join(other, 'keep.txt'))).toBe(true);
  });
});

describe('RuntimeInstaller.installPiper', () => {
  function fakeFetch(files: Record<string, Buffer>): typeof fetch {
    return ((url: string) => {
      const body = files[url];
      if (!body) return Promise.resolve(new Response(null, { status: 404 }));
      return Promise.resolve(new Response(new Uint8Array(body), { status: 200, headers: { 'content-length': String(body.length) } }));
    }) as unknown as typeof fetch;
  }
  const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

  async function makeArchive(dir: string): Promise<Buffer> {
    const stage = path.join(dir, 'stage');
    mkdirSync(path.join(stage, 'piper'), { recursive: true });
    writeFileSync(path.join(stage, 'piper', process.platform === 'win32' ? 'piper.exe' : 'piper'), 'bin');
    const out = path.join(dir, 'p.tar.gz');
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const res = await new ProcessRunner().run({ cmd: tar, args: ['-czf', out, '-C', stage, 'piper'] });
    expect(res.code).toBe(0);
    return readFileSync(out);
  }

  it('downloads, verifies sha256 and unpacks', async () => {
    const tmp = makeTempDir('dc-arc-');
    const archive = await makeArchive(tmp);
    const model = Buffer.from('model');
    const cfg = Buffer.from('{}');
    const files = { 'https://x/p.tar.gz': archive, 'https://x/v.onnx': model, 'https://x/v.onnx.json': cfg };
    const piperAssets = {
      binary: { file: 'p.tar.gz', url: 'https://x/p.tar.gz', sha256: sha(archive) },
      voices: { v: { model: { file: 'v.onnx', url: 'https://x/v.onnx', sha256: sha(model) }, config: { file: 'v.onnx.json', url: 'https://x/v.onnx.json', sha256: sha(cfg) } } }
    };
    const real = new ProcessRunner();
    const { inst, root } = setup({ runner: real, fetch: fakeFetch(files), piperAssets });
    await inst.installPiper(noProgress, sig(), 'v');
    expect(existsSync(path.join(root, 'piper', 'piper', process.platform === 'win32' ? 'piper.exe' : 'piper'))).toBe(true);
    expect(readFileSync(path.join(root, 'piper', 'voices', 'v.onnx'), 'utf8')).toBe('model');
    expect(existsSync(path.join(root, 'tmp', 'p.tar.gz'))).toBe(false);
  });

  it('fails and keeps nothing when the checksum does not match', async () => {
    const archive = Buffer.from('evil');
    const piperAssets = {
      binary: { file: 'p.tar.gz', url: 'https://x/p.tar.gz', sha256: sha(Buffer.from('good')) },
      voices: { v: { model: { file: 'v.onnx', url: 'https://x/v.onnx', sha256: 'a'.repeat(64) }, config: { file: 'c', url: 'https://x/c', sha256: 'a'.repeat(64) } } }
    };
    const { inst, root } = setup({ fetch: fakeFetch({ 'https://x/p.tar.gz': archive }), piperAssets });
    await expect(inst.installPiper(noProgress, sig(), 'v')).rejects.toMatchObject({ code: 'CHECKSUM_MISMATCH' });
    expect(existsSync(path.join(root, 'piper', 'piper'))).toBe(false);
    expect(existsSync(path.join(root, 'tmp', 'p.tar.gz'))).toBe(false);
  });

  it('refuses an asset without a checksum', async () => {
    const piperAssets = {
      binary: { file: 'p', url: 'https://x/p', sha256: '' },
      voices: { v: { model: { file: 'm', url: 'https://x/m', sha256: 'a'.repeat(64) }, config: { file: 'c', url: 'https://x/c', sha256: 'a'.repeat(64) } } }
    };
    const { inst } = setup({ piperAssets });
    await expect(inst.installPiper(noProgress, sig(), 'v')).rejects.toMatchObject({ code: 'CHECKSUM_UNKNOWN' });
  });

  it('aborts a download', async () => {
    const ac = new AbortController();
    const slow = ((_u: string, init: RequestInit) =>
      new Promise((_res, rej) => {
        init.signal?.addEventListener('abort', () => rej(new Error('aborted')));
      })) as unknown as typeof fetch;
    const piperAssets = {
      binary: { file: 'p', url: 'https://x/p', sha256: 'a'.repeat(64) },
      voices: { v: { model: { file: 'm', url: 'https://x/m', sha256: 'a'.repeat(64) }, config: { file: 'c', url: 'https://x/c', sha256: 'a'.repeat(64) } } }
    };
    const { inst } = setup({ fetch: slow, piperAssets });
    const p = inst.installPiper(noProgress, ac.signal, 'v');
    setTimeout(() => ac.abort(), 50);
    await expect(p).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('runtime folder safety (A-04, A-27)', () => {
  it('refuses to install into a folder that has user files and no marker, and writes nothing', async () => {
    const { inst, root } = setup();
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, 'thesis.docx'), 'precious');
    await expect(inst.installRuntime(noProgress, sig())).rejects.toMatchObject({ code: 'REFUSED' });
    expect(existsSync(path.join(root, '.director-cut-runtime'))).toBe(false);
    expect(readFileSync(path.join(root, 'thesis.docx'), 'utf8')).toBe('precious');
    await inst.removeRuntime();
    expect(existsSync(path.join(root, 'thesis.docx'))).toBe(true);
  });

  it('removeRuntime deletes only what the installer created, even when the user added files later', async () => {
    const { inst, root } = setup();
    await inst.installRuntime(noProgress, sig());
    writeFileSync(path.join(root, 'notes.txt'), 'mine');
    mkdirSync(path.join(root, 'my-folder'));
    writeFileSync(path.join(root, 'my-folder', 'x.txt'), 'mine too');
    await inst.removeRuntime();
    expect(existsSync(path.join(root, 'node_modules'))).toBe(false);
    expect(existsSync(path.join(root, 'render.mjs'))).toBe(false);
    expect(existsSync(path.join(root, '.director-cut-runtime'))).toBe(false);
    expect(readFileSync(path.join(root, 'notes.txt'), 'utf8')).toBe('mine');
    expect(existsSync(path.join(root, 'my-folder', 'x.txt'))).toBe(true);
  });

  it('removes the folder itself once it is empty', async () => {
    const { inst, root } = setup();
    await inst.installRuntime(noProgress, sig());
    await inst.removeRuntime();
    expect(existsSync(root)).toBe(false);
  });

  it('refuses a drive root, the workspace and its parents as the runtime folder', () => {
    const ext = makeExtension();
    const ws = makeTempDir('dc-ws-');
    for (const bad of [path.parse(ws).root, ws, path.dirname(ws)]) {
      expect(
        () => new RuntimeInstaller({ workspaceRoot: ws, extensionPath: ext, runtimeRoot: bad, isTrusted: () => true, runner: new FakeRunner() as unknown as ProcessRunner, log }),
        bad
      ).toThrow(PortError);
    }
  });

  it('redacts secrets from npm failure text', async () => {
    const { inst } = setup({
      runner: {
        run: () => Promise.resolve({ code: 1, stdoutTail: '', stderrTail: 'npm ERR! fetch https://user:tokenpw12345@registry.example.com/x', aborted: false })
      } as unknown as ProcessRunner
    });
    const err = (await inst.installRuntime(noProgress, sig()).catch((e: unknown) => e)) as PortError;
    expect(err.message).toContain('npm ci failed');
    expect(err.message).not.toContain('tokenpw12345');
  });
});