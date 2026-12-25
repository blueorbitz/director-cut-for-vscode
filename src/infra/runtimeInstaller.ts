import { createHash } from 'node:crypto';
import { createWriteStream, promises as fsp } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { writeJsonAtomic, pathExists, readJsonFile } from '../core/fsAtomic';
import { isInside, resolveInside } from '../core/paths';
import { runtimeFolderProblem } from '../core/config';
import { PortError, type Logger, type ProgressFn } from '../core/ports';
import { redact } from '../core/redact';
import { PIPER_BINARIES, PIPER_DEFAULT_VOICE, PIPER_VOICES, type Asset } from './piperAssets';
import type { ProcessRunner } from './processRunner';
import { browsersDir, npmCacheDir, piperBinary, piperDir, resolveNode, resolveNpm, runtimeFile } from './runtimePaths';

export interface RuntimeInfo {
  extensionVersion: string;
  lockfileHash: string;
  installedAt: string;
  /** payloadHashOf the extension when its files were copied. Missing on runtimes installed before it existed. */
  payloadHash?: string;
}

export interface PiperAssets {
  binary: Asset | undefined;
  voices: Record<string, { model: Asset; config: Asset } | undefined>;
}

export interface RuntimeInstallerOptions {
  workspaceRoot: string;
  extensionPath: string;
  runtimeRoot: string;
  isTrusted: () => boolean;
  runner: ProcessRunner;
  log: Logger;
  /** Runs before the first write into the runtime folder (it makes the project's data folder and its .gitignore). */
  beforeWrite?: () => Promise<void>;
  /** Path of the node binary for scripts. Resolved from PATH when omitted. */
  nodePath?: string;
  fetch?: typeof fetch;
  /** Test hook. Defaults to the pinned constants in piperAssets.ts. */
  piperAssets?: PiperAssets;
  now?: () => Date;
}

/** Everything installRuntime and installPiper put in the runtime folder, besides the copied payload files. */
const RUNTIME_CHILDREN = ['node_modules', 'browsers', 'piper', 'tmp', '.npm-cache', 'src', 'dist', 'lib', 'runtime.json', '.director-cut-runtime'];

/** Folders of the payload the installer copies: the kit source (render.mjs reads src/ducking.ts), the built scene bundle and the shared script code. */
const PAYLOAD_DIRS = ['src', 'dist', 'lib'];

/** Marks a folder as one this installer created, so removeRuntime never deletes anything else. */
const MARKER = '.director-cut-runtime';

export async function lockfileHashOf(extensionPath: string): Promise<string> {
  const buf = await fsp.readFile(path.join(extensionPath, 'runtime', 'package-lock.json'));
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Hash of the runtime files the installer copies (runtime/src, dist, lib and the top-level scripts), so a runtime whose kit is older
 * than the extension is found even when the package lockfile did not change.
 */
/** The installed extension's files do not change while it runs, so each folder is hashed once. */
const payloadHashes = new Map<string, Promise<string>>();

export function payloadHashOf(extensionPath: string): Promise<string> {
  const key = path.resolve(extensionPath);
  let p = payloadHashes.get(key);
  if (!p) {
    p = computePayloadHash(key);
    payloadHashes.set(key, p);
    p.catch(() => payloadHashes.delete(key));
  }
  return p;
}

/** For tests that change the files of a fake extension: hash it again on the next call. */
export function forgetPayloadHash(extensionPath: string): void {
  payloadHashes.delete(path.resolve(extensionPath));
}

async function computePayloadHash(extensionPath: string): Promise<string> {
  const srcRoot = path.join(extensionPath, 'runtime');
  const h = createHash('sha256');
  const walk = async (dir: string, rel: string): Promise<void> => {
    const entries = (await fsp.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === 'test' || e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (rel || PAYLOAD_DIRS.includes(e.name)) await walk(path.join(dir, e.name), r);
      } else if (e.isFile()) {
        h.update(r).update('\0').update(await fsp.readFile(path.join(dir, e.name))).update('\0');
      }
    }
  };
  await walk(srcRoot, '');
  return h.digest('hex');
}

export async function readRuntimeInfo(runtimeRoot: string): Promise<RuntimeInfo | undefined> {
  try {
    const v = (await readJsonFile(runtimeFile(runtimeRoot))) as Partial<RuntimeInfo> | undefined;
    if (v && typeof v.lockfileHash === 'string' && typeof v.extensionVersion === 'string' && typeof v.installedAt === 'string') {
      return { extensionVersion: v.extensionVersion, lockfileHash: v.lockfileHash, installedAt: v.installedAt, ...(typeof v.payloadHash === 'string' ? { payloadHash: v.payloadHash } : {}) };
    }
  } catch {
    // missing or unreadable
  }
  return undefined;
}

async function extensionVersionOf(extensionPath: string): Promise<string> {
  try {
    const pkg = JSON.parse(await fsp.readFile(path.join(extensionPath, 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export class RuntimeInstaller {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly o: RuntimeInstallerOptions) {
    this.fetchFn = o.fetch ?? fetch;
    if (!path.isAbsolute(o.runtimeRoot)) throw new PortError('BAD_INPUT', `runtime folder must be absolute: ${o.runtimeRoot}`);
    const problem = runtimeFolderProblem(o.runtimeRoot, o.workspaceRoot);
    if (problem) throw new PortError('BAD_INPUT', problem);
  }

  private requireTrust(what: string): void {
    if (!this.o.isTrusted()) {
      throw new PortError('UNTRUSTED', `${what} is blocked in an untrusted workspace. Trust the workspace first.`);
    }
  }

  private inside(rel: string): string {
    return resolveInside(this.o.runtimeRoot, rel);
  }

  /** Creates the runtime folder, or takes over an existing one only when it is empty or already ours. */
  private async claimRoot(): Promise<void> {
    await this.o.beforeWrite?.();
    const root = this.o.runtimeRoot;
    let st;
    try {
      st = await fsp.lstat(root);
    } catch {
      await fsp.mkdir(root, { recursive: true });
      return;
    }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new PortError('REFUSED', `The runtime folder ${root} is not a plain folder.`);
    if (await pathExists(path.join(root, MARKER))) return;
    if ((await fsp.readdir(root)).length > 0) {
      throw new PortError('REFUSED', `The runtime folder ${root} is not empty and was not created by Director's Cut. Choose an empty folder.`);
    }
  }

  private aborted(_signal: AbortSignal): PortError {
    return new PortError('ABORTED', 'aborted');
  }

  private nodeAndNpm(): { node: string; npm: { cmd: string; prefix: string[] } } {
    const node = resolveNode(this.o.nodePath);
    if (!node) throw new PortError('NODE_MISSING', 'Node.js 22.19 or newer was not found. Install it from https://nodejs.org');
    const npm = resolveNpm(node);
    if (!npm) throw new PortError('NPM_MISSING', `npm was not found next to ${node}. Reinstall Node.js.`);
    return { node, npm };
  }

  // ------------------------------------------------------------------ runtime

  /** True when the installed runtime matches this extension's lockfile and its packages are present. */
  async isCurrent(): Promise<boolean> {
    const info = await readRuntimeInfo(this.o.runtimeRoot);
    if (!info) return false;
    // Packages only: the copied kit files are refreshed on every Install, and the setup check reports them when stale.
    if (info.lockfileHash !== (await lockfileHashOf(this.o.extensionPath))) return false;
    if (await this.isOldRemotionRuntime()) return false;
    return pathExists(path.join(this.o.runtimeRoot, 'node_modules', 'hyperframes', 'package.json'));
  }

  /** True when the runtime folder still holds the runtime of an older version that rendered with Remotion. */
  async isOldRemotionRuntime(): Promise<boolean> {
    if (await pathExists(path.join(this.o.runtimeRoot, 'node_modules', 'remotion', 'package.json'))) return true;
    try {
      const pkg = JSON.parse(await fsp.readFile(path.join(this.o.runtimeRoot, 'package.json'), 'utf8')) as { name?: string };
      return pkg.name === 'director-cut-remotion';
    } catch {
      return false;
    }
  }

  async installRuntime(onProgress: ProgressFn, signal: AbortSignal): Promise<void> {
    this.requireTrust('Installing the runtime');
    const root = this.o.runtimeRoot;
    const srcRoot = path.join(this.o.extensionPath, 'runtime');
    if (!(await pathExists(path.join(srcRoot, 'package-lock.json')))) {
      throw new PortError('INSTALL_FAILED', `The extension has no runtime payload at ${srcRoot}`);
    }
    const hash = await lockfileHashOf(this.o.extensionPath);
    const version = await extensionVersionOf(this.o.extensionPath);
    const current = await this.isCurrent();
    const old = await this.isOldRemotionRuntime();

    if (old) {
      // The Remotion packages and their browser go; npm ci then installs the HyperFrames runtime in their place.
      onProgress({ percent: 1, label: 'Replacing the old Remotion runtime with HyperFrames' });
      this.o.log.info(`Replacing the Remotion runtime in ${root} with the HyperFrames runtime.`);
      await fsp.rm(this.inside('node_modules'), { recursive: true, force: true });
    }
    onProgress({ percent: 1, label: 'Copying runtime files' });
    await this.claimRoot();
    await fsp.writeFile(this.inside(MARKER), 'Created by Director\'s Cut. Safe to delete with the command "Remove Runtime".\n');
    await this.copyPayload(srcRoot);
    if (signal.aborted) throw this.aborted(signal);

    if (current) {
      onProgress({ percent: 100, label: 'Runtime is up to date' });
      await writeJsonAtomic(this.inside('runtime.json'), { ...(await readRuntimeInfo(root)), extensionVersion: version, lockfileHash: hash, payloadHash: await payloadHashOf(this.o.extensionPath) });
      return;
    }

    const { node, npm } = this.nodeAndNpm();
    const env = {
      npm_config_cache: npmCacheDir(root),
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false',
      npm_config_progress: 'false'
    };
    onProgress({ percent: 5, label: 'Installing packages (npm ci)' });
    let lines = 0;
    const res = await this.o.runner.run({
      cmd: npm.cmd,
      args: [...npm.prefix, 'ci'],
      cwd: root,
      env,
      signal,
      label: 'npm ci',
      onLine: () => {
        lines++;
      },
      onStderr: (l) => {
        if (/^npm (http|info|warn)/.test(l)) return;
        onProgress({ percent: Math.min(60, 5 + Math.floor(lines / 2)), label: l.slice(0, 120) });
      }
    });
    if (signal.aborted || res.aborted) throw this.aborted(signal);
    if (res.code !== 0) throw new PortError('INSTALL_FAILED', `npm ci failed (exit ${String(res.code)}): ${redact((res.stderrTail || res.stdoutTail).slice(-600))}`);

    onProgress({ percent: 65, label: 'Downloading the render browser (HyperFrames Chrome)' });
    const br = await this.o.runner.run({ cmd: node, args: ['ensure-browser.mjs'], cwd: root, signal, label: 'ensure-browser' });
    if (signal.aborted || br.aborted) throw this.aborted(signal);
    if (br.code !== 0) throw new PortError('INSTALL_FAILED', `Downloading the render browser failed (exit ${String(br.code)}): ${redact((br.stderrTail || br.stdoutTail).slice(-600))}`);

    const info: RuntimeInfo = { extensionVersion: version, lockfileHash: hash, installedAt: (this.o.now?.() ?? new Date()).toISOString(), payloadHash: await payloadHashOf(this.o.extensionPath) };
    await writeJsonAtomic(this.inside('runtime.json'), info);
    onProgress({ percent: 100, label: 'Runtime installed' });
  }

  /** Copies src/, dist/, lib/, scripts, package.json, package-lock.json and docs. Never node_modules or test. */
  private async copyPayload(srcRoot: string): Promise<void> {
    const entries = await fsp.readdir(srcRoot, { withFileTypes: true });
    for (const d of PAYLOAD_DIRS) await fsp.rm(this.inside(d), { recursive: true, force: true });
    // Scripts of the Remotion runtime that the HyperFrames runtime does not have.
    for (const f of ['bundle-scene.mjs', 'tsconfig.json']) await fsp.rm(this.inside(f), { force: true });
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === 'test' || e.name.startsWith('.')) continue;
      const to = this.inside(e.name);
      if (e.isDirectory()) {
        if (!PAYLOAD_DIRS.includes(e.name)) continue;
        await fsp.cp(path.join(srcRoot, e.name), to, { recursive: true });
      } else if (e.isFile()) {
        await fsp.copyFile(path.join(srcRoot, e.name), to);
      }
    }
  }

  // --------------------------------------------------------------- playwright

  async installPlaywright(onProgress: ProgressFn, signal: AbortSignal): Promise<void> {
    this.requireTrust('Installing the browser');
    const root = this.o.runtimeRoot;
    const cli = path.join(root, 'node_modules', 'playwright', 'cli.js');
    if (!(await pathExists(cli))) throw new PortError('RUNTIME_MISSING', 'Install the runtime first.');
    const { node } = this.nodeAndNpm();
    onProgress({ percent: 5, label: 'Downloading Chromium for recording' });
    const res = await this.o.runner.run({
      cmd: node,
      args: [cli, 'install', 'chromium'],
      cwd: root,
      env: { PLAYWRIGHT_BROWSERS_PATH: browsersDir(root) },
      signal,
      label: 'playwright install',
      onLine: (l) => onProgress({ label: l.slice(0, 120) }),
      onStderr: (l) => onProgress({ label: l.slice(0, 120) })
    });
    if (signal.aborted || res.aborted) throw this.aborted(signal);
    if (res.code !== 0) throw new PortError('INSTALL_FAILED', `Playwright install failed (exit ${String(res.code)}): ${redact((res.stderrTail || res.stdoutTail).slice(-600))}`);
    onProgress({ percent: 100, label: 'Chromium installed' });
  }

  // -------------------------------------------------------------------- piper

  private piperAssets(): PiperAssets {
    return this.o.piperAssets ?? { binary: PIPER_BINARIES[`${process.platform}-${process.arch}`], voices: PIPER_VOICES };
  }

  async installPiper(onProgress: ProgressFn, signal: AbortSignal, voice: string = PIPER_DEFAULT_VOICE): Promise<void> {
    this.requireTrust('Installing Piper');
    const assets = this.piperAssets();
    const bin = assets.binary;
    if (!bin) throw new PortError('UNSUPPORTED', `No official Piper build is pinned for ${process.platform}-${process.arch}.`);
    const v = assets.voices[voice];
    if (!v) throw new PortError('UNSUPPORTED', `Voice ${voice} is not pinned. Available: ${Object.keys(assets.voices).join(', ')}`);
    for (const a of [bin, v.model, v.config]) {
      if (!/^[0-9a-f]{64}$/.test(a.sha256)) {
        throw new PortError('CHECKSUM_UNKNOWN', `No verified checksum for ${a.file}. Refusing to install without verification.`);
      }
    }
    const root = this.o.runtimeRoot;
    await this.claimRoot();
    await fsp.writeFile(this.inside(MARKER), 'Created by Director\'s Cut.\n', { flag: 'a' });
    await fsp.mkdir(this.inside('tmp'), { recursive: true });
    const archive = this.inside(path.join('tmp', bin.file));
    try {
      onProgress({ percent: 0, label: 'Downloading Piper' });
      await this.download(bin, archive, (f) => onProgress({ percent: Math.floor(f * 55), label: 'Downloading Piper' }), signal);
      const dir = piperDir(root);
      this.inside(path.relative(root, dir));
      await fsp.rm(dir, { recursive: true, force: true });
      await fsp.mkdir(dir, { recursive: true });
      onProgress({ percent: 56, label: 'Unpacking Piper' });
      await this.extract(archive, dir, signal);
      const voices = this.inside(path.join('piper', 'voices'));
      await fsp.mkdir(voices, { recursive: true });
      onProgress({ percent: 60, label: `Downloading voice ${voice}` });
      await this.download(v.model, path.join(voices, v.model.file), (f) => onProgress({ percent: 60 + Math.floor(f * 38), label: `Downloading voice ${voice}` }), signal);
      await this.download(v.config, path.join(voices, v.config.file), () => undefined, signal);
      if (!(await pathExists(piperBinary(root)))) {
        throw new PortError('INSTALL_FAILED', `Piper archive did not contain ${piperBinary(root)}`);
      }
      onProgress({ percent: 100, label: 'Piper installed' });
    } finally {
      await fsp.rm(archive, { force: true });
    }
  }

  /** Downloads `asset` to `dest` (inside the runtime) and verifies its SHA-256 before the file is kept. */
  async download(asset: Asset, dest: string, onFraction: (f: number) => void, signal: AbortSignal): Promise<void> {
    this.inside(path.relative(this.o.runtimeRoot, dest));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const part = `${dest}.part`;
    try {
      const res = await this.fetchFn(asset.url, { signal, redirect: 'follow' });
      if (!res.ok || !res.body) throw new PortError('DOWNLOAD_FAILED', `Download of ${asset.file} failed: HTTP ${res.status}`);
      const total = Number(res.headers.get('content-length') ?? 0);
      const hash = createHash('sha256');
      let got = 0;
      const body = Readable.fromWeb(res.body as never);
      body.on('data', (chunk: Buffer) => {
        hash.update(chunk);
        got += chunk.length;
        if (total > 0) onFraction(Math.min(1, got / total));
      });
      await pipeline(body, createWriteStream(part), { signal });
      const actual = hash.digest('hex');
      if (actual !== asset.sha256.toLowerCase()) {
        throw new PortError('CHECKSUM_MISMATCH', `Checksum mismatch for ${asset.file}: expected ${asset.sha256}, got ${actual}. The file was discarded.`);
      }
      await fsp.rename(part, dest);
      onFraction(1);
    } catch (err) {
      await fsp.rm(part, { force: true });
      if (err instanceof PortError) throw err;
      if (signal.aborted) throw this.aborted(signal);
      throw new PortError('DOWNLOAD_FAILED', `Download of ${asset.file} failed: ${redact(err instanceof Error ? err.message : String(err))}`);
    }
  }

  private async extract(archive: string, into: string, signal: AbortSignal): Promise<void> {
    // bsdtar (Windows 10+, macOS) reads zip and tar.gz; on Windows use the system one, not a GNU tar from Git.
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const res = await this.o.runner.run({ cmd: tar, args: ['-xf', archive, '-C', into], signal, label: 'tar' });
    if (signal.aborted || res.aborted) throw this.aborted(signal);
    if (res.code !== 0) throw new PortError('INSTALL_FAILED', `Unpacking failed (exit ${String(res.code)}): ${redact(res.stderrTail.slice(-400))}`);
  }

  // ------------------------------------------------------------------- remove

  async removeRuntime(): Promise<void> {
    const root = path.resolve(this.o.runtimeRoot);
    if (root === path.parse(root).root) throw new PortError('REFUSED', 'Refusing to remove a drive root.');
    if (isInside(root, this.o.workspaceRoot) || isInside(root, this.o.extensionPath)) {
      throw new PortError('REFUSED', 'Refusing to remove a folder that contains the workspace or the extension.');
    }
    if (!(await pathExists(path.join(root, MARKER)))) return;
    const own = new Set(RUNTIME_CHILDREN);
    try {
      for (const e of await fsp.readdir(path.join(this.o.extensionPath, 'runtime'))) if (!e.startsWith('.') && e !== 'test') own.add(e);
    } catch {
      // payload folder not readable: the fixed list still applies
    }
    for (const name of await fsp.readdir(root)) {
      if (!own.has(name)) continue;
      await fsp.rm(path.join(root, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
    // The folder goes only when nothing else is in it.
    await fsp.rmdir(root).catch(() => undefined);
  }
}

