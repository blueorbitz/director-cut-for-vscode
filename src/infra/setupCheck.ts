import { promises as fsp, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DirectorCutConfig } from '../core/config';
import type { Logger, ProgressFn, SecretStore, SetupItem, SetupPort, SetupReport } from '../core/ports';
import { pathExists } from '../core/fsAtomic';
import type { ProcessRunner } from './processRunner';
import { lockfileHashOf, payloadHashOf, readRuntimeInfo, type RuntimeInstaller } from './runtimeInstaller';
import { browsersDir, ffmpegBinary, findOnPath, piperBinary, piperModelFile, psQuote, resolveNode, shellLine, shQuote } from './runtimePaths';

/** HyperFrames needs Node 22.19 or newer. */
export const MIN_NODE_MAJOR = 22;
export const MIN_NODE_MINOR = 19;
export const MIN_NODE = `${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}`;

/** Where `hyperframes browser ensure` keeps the Chrome it renders with. */
export const hyperframesChromeDir = (): string => path.join(os.homedir(), '.cache', 'hyperframes', 'chrome');
export const PATH_WARN_LENGTH = 100;

export interface SetupServiceOptions {
  workspaceRoot: string;
  extensionPath: string;
  runtimeRoot: string;
  config: DirectorCutConfig;
  secrets: SecretStore;
  isTrusted: () => boolean;
  runner: ProcessRunner;
  installer: RuntimeInstaller;
  log: Logger;
  nodePath?: string;
  ffmpegPath?: string;
  ffprobePath?: string;
  piperPath?: string;
  platform?: NodeJS.Platform;
  /** Tests only: where the HyperFrames Chrome is looked for. */
  hyperframesChromeDir?: string;
}

async function anyDirMatching(dir: string, re: RegExp): Promise<boolean> {
  try {
    return (await fsp.readdir(dir)).some((n) => re.test(n));
  } catch {
    return false;
  }
}

function existsSyncSafe(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

async function isExecutableFile(p: string | undefined): Promise<boolean> {
  if (!p) return false;
  try {
    return (await fsp.stat(p)).isFile();
  } catch {
    return false;
  }
}

export class SetupService implements SetupPort {
  constructor(private readonly o: SetupServiceOptions) {}

  private get platform(): NodeJS.Platform {
    return this.o.platform ?? process.platform;
  }

  async check(): Promise<SetupReport> {
    const items = await Promise.all([
      this.checkNode(),
      this.checkRuntime(),
      this.checkPlaywright(),
      this.checkFfmpeg(),
      this.checkVoice(),
      Promise.resolve(this.checkModel()),
      Promise.resolve(this.checkPathLength()),
      Promise.resolve(this.checkTrust())
    ]);
    return { items, ready: items.every((i) => !i.required || i.state === 'pass') };
  }

  private async checkNode(): Promise<SetupItem> {
    const base = { id: 'node' as const, label: 'Node.js', required: true };
    const node = resolveNode(this.o.nodePath);
    if (!node) {
      return { ...base, state: 'fail', detail: `Node.js ${MIN_NODE} or newer was not found.`, fixCommand: this.platform === 'win32' ? 'winget install OpenJS.NodeJS.LTS' : undefined };
    }
    let version = process.version;
    if (node !== process.execPath) {
      const res = await this.o.runner.run({ cmd: node, args: ['--version'], label: 'node --version' });
      if (res.code !== 0) return { ...base, state: 'fail', detail: `node did not run: ${(res.stderrTail || 'exit ' + String(res.code)).slice(0, 200)}` };
      version = res.stdoutTail.trim();
    }
    const m = /^v?(\d+)\.(\d+)/.exec(version);
    const major = Number(m?.[1] ?? 0);
    const minor = Number(m?.[2] ?? 0);
    if (major < MIN_NODE_MAJOR || (major === MIN_NODE_MAJOR && minor < MIN_NODE_MINOR)) {
      return {
        ...base,
        state: 'fail',
        detail: `Video rendering needs Node ${MIN_NODE} or newer. Found ${version} at ${node}. Install a newer Node.`,
        fixCommand: this.platform === 'win32' ? 'winget install OpenJS.NodeJS.LTS' : undefined
      };
    }
    return { ...base, state: 'pass', detail: `${version} at ${node}` };
  }

  private async checkRuntime(): Promise<SetupItem> {
    const root = this.o.runtimeRoot;
    const base = {
      id: 'runtime' as const,
      label: 'Video runtime (HyperFrames)',
      required: true,
      fixAction: 'installRuntime' as const,
      fixCommand: shellLine(root, 'npm ci', 'node ensure-browser.mjs')
    };
    const info = await readRuntimeInfo(root);
    if (await pathExists(path.join(root, 'node_modules', 'remotion', 'package.json'))) {
      return { ...base, state: 'fail', detail: 'The runtime is from an older version that used Remotion. Press Install to replace it with the HyperFrames runtime.' };
    }
    if (!info || !(await pathExists(path.join(root, 'node_modules', 'hyperframes', 'package.json')))) {
      return { ...base, state: 'fail', detail: `Not installed in ${root}. Press Install.` };
    }
    let wanted: string | undefined;
    try {
      wanted = await lockfileHashOf(this.o.extensionPath);
    } catch {
      wanted = undefined;
    }
    if (wanted && wanted !== info.lockfileHash) {
      return { ...base, state: 'fail', detail: `Installed for an older version of the extension (${info.extensionVersion}). Press Install to update.` };
    }
    // The kit and scripts are copied into the runtime. Same packages but older files: scenes would miss new kit parts.
    const payload = await payloadHashOf(this.o.extensionPath).catch(() => undefined);
    if (payload && payload !== info.payloadHash) {
      return { ...base, state: 'fail', detail: 'The runtime files are older than the extension (the scene kit changed). Press Install to update; it only copies files.' };
    }
    if (!(await anyDirMatching(this.o.hyperframesChromeDir ?? hyperframesChromeDir(), /chrome/))) {
      return { ...base, state: 'fail', detail: 'The Chrome HyperFrames renders with is not downloaded. Press Install.', fixCommand: shellLine(root, 'node ensure-browser.mjs') };
    }
    return { ...base, state: 'pass', detail: `Installed ${info.installedAt.slice(0, 10)} for extension ${info.extensionVersion}` };
  }

  private async checkPlaywright(): Promise<SetupItem> {
    const root = this.o.runtimeRoot;
    const base = {
      id: 'playwright' as const,
      label: 'Recording browser (Playwright Chromium)',
      required: false,
      fixAction: 'installPlaywright' as const,
      fixCommand: this.platform === 'win32'
        ? shellLine(root, `$env:PLAYWRIGHT_BROWSERS_PATH=${psQuote(browsersDir(root))}`, 'node node_modules/playwright/cli.js install chromium')
        : shellLine(root, `PLAYWRIGHT_BROWSERS_PATH=${shQuote(browsersDir(root))} node node_modules/playwright/cli.js install chromium`)
    };
    if (!(await pathExists(path.join(root, 'node_modules', 'playwright', 'package.json')))) {
      return { ...base, state: 'warn', detail: 'Only needed to record the real app. Install the runtime first.' };
    }
    if (!(await anyDirMatching(browsersDir(root), /^chromium/))) {
      return { ...base, state: 'warn', detail: 'Only needed to record the real app. Chromium is not downloaded.' };
    }
    return { ...base, state: 'pass', detail: browsersDir(root) };
  }

  private async checkFfmpeg(): Promise<SetupItem> {
    const base = {
      id: 'ffmpeg' as const,
      label: 'FFmpeg and FFprobe',
      required: true,
      fixCommand: this.platform === 'win32' ? 'winget install Gyan.FFmpeg' : this.platform === 'darwin' ? 'brew install ffmpeg' : 'sudo apt install ffmpeg'
    };
    const candidates = [this.o.ffmpegPath, process.env.DIRECTOR_CUT_FFMPEG, ffmpegBinary(this.o.runtimeRoot), findOnPath('ffmpeg')];
    // ffprobe is the optional partner of ffmpeg: the setting directorsCut.ffprobePath is checked here (D-6).
    if (this.o.ffprobePath && !(await isExecutableFile(this.o.ffprobePath))) {
      return { ...base, state: 'warn', detail: `directorsCut.ffprobePath does not point to a file: ${this.o.ffprobePath}` };
    }
    if (this.o.ffmpegPath && !(await isExecutableFile(this.o.ffmpegPath))) {
      return { ...base, state: 'fail', detail: `directorsCut.ffmpegPath does not point to a file: ${this.o.ffmpegPath}` };
    }
    for (const c of candidates) {
      if (!(await isExecutableFile(c))) continue;
      const probe = [this.o.ffprobePath, process.env.DIRECTOR_CUT_FFPROBE, path.join(path.dirname(c ?? ''), path.basename(c ?? '').replace(/ffmpeg/i, 'ffprobe')), findOnPath('ffprobe')].find((p) => !!p && p !== c && existsSyncSafe(p));
      if (!probe) {
        return { ...base, state: 'fail', detail: `FFmpeg is at ${c ?? ''}, but FFprobe was not found. HyperFrames needs both. Install the full FFmpeg package, or set directorsCut.ffprobePath.` };
      }
      return { ...base, state: 'pass', detail: `${c ?? ''} (ffprobe: ${probe})` };
    }
    return {
      ...base,
      state: 'fail',
      detail: 'FFmpeg was not found. Videos are rendered with it. Install it with the command below, or set directorsCut.ffmpegPath to ffmpeg (and directorsCut.ffprobePath to ffprobe).'
    };
  }

  private async checkVoice(): Promise<SetupItem> {
    const { voice } = this.o.config;
    const base = { id: 'voice' as const, label: 'Voice', required: false };
    switch (voice.provider) {
      case 'none':
        return { ...base, state: 'pass', detail: 'No voice: the video gets captions only.' };
      case 'openai':
      case 'elevenlabs': {
        const key = await this.o.secrets.get(voice.provider);
        const name = voice.provider === 'openai' ? 'OpenAI' : 'ElevenLabs';
        return key
          ? { ...base, state: 'pass', detail: `${name} key is stored` }
          : { ...base, state: 'warn', detail: `${name} voice is selected but no API key is stored.` };
      }
      default: {
        const bin = (await isExecutableFile(this.o.piperPath)) ? this.o.piperPath : (await isExecutableFile(piperBinary(this.o.runtimeRoot))) ? piperBinary(this.o.runtimeRoot) : findOnPath('piper');
        const model = piperModelFile(this.o.runtimeRoot, this.o.workspaceRoot, voice.piper.model);
        const haveModel = await isExecutableFile(model);
        const fix = { fixAction: 'installPiper' as const };
        if (!bin) return { ...base, ...fix, state: 'warn', detail: 'Piper is not installed. Press Install, or set the voice provider to none.' };
        if (!haveModel) return { ...base, ...fix, state: 'warn', detail: `Piper voice file not found: ${model}` };
        return { ...base, state: 'pass', detail: `Piper at ${bin}` };
      }
    }
  }

  private checkModel(): SetupItem {
    return { id: 'model', label: 'Language model', state: 'pass', required: false, detail: 'checked in the chat view', fixAction: 'pickModel' };
  }

  private checkPathLength(): SetupItem {
    const base = { id: 'pathLength' as const, label: 'Folder path length', required: false };
    const len = this.o.workspaceRoot.length;
    if (this.platform === 'win32' && len > PATH_WARN_LENGTH) {
      return { ...base, state: 'warn', detail: `The workspace path has ${len} characters. Windows tools can fail above ${PATH_WARN_LENGTH}. Move the project closer to the drive root.` };
    }
    return { ...base, state: 'pass', detail: `${len} characters` };
  }

  private checkTrust(): SetupItem {
    const trusted = this.o.isTrusted();
    return {
      id: 'trust',
      label: 'Workspace trust',
      required: true,
      state: trusted ? 'pass' : 'fail',
      detail: trusted ? 'Trusted' : 'Installing and running need a trusted workspace.',
      ...(trusted ? {} : { fixAction: 'trustWorkspace' as const })
    };
  }

  installRuntime(onProgress: ProgressFn, signal: AbortSignal): Promise<void> {
    return this.o.installer.installRuntime(onProgress, signal);
  }
  installPlaywright(onProgress: ProgressFn, signal: AbortSignal): Promise<void> {
    return this.o.installer.installPlaywright(onProgress, signal);
  }
  installPiper(onProgress: ProgressFn, signal: AbortSignal): Promise<void> {
    return this.o.installer.installPiper(onProgress, signal);
  }
  removeRuntime(): Promise<void> {
    return this.o.installer.removeRuntime();
  }
}

