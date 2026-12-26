import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProcessRunner } from '../../src/infra/processRunner';
import { scriptEnv } from '../../src/infra/scriptHost';
import { makeTempDir } from '../helpers/tmp';

const pathKey = (env: Record<string, string>): string | undefined => Object.keys(env).find((k) => k.toUpperCase() === 'PATH');

describe('scriptEnv (R5.3)', () => {
  it('points Playwright at the runtime browsers and leaves PATH alone without an FFmpeg setting', () => {
    const root = makeTempDir('dc-rt-');
    const env = scriptEnv({ runtimeRoot: root, runner: new ProcessRunner() });
    expect(env.PLAYWRIGHT_BROWSERS_PATH).toBe(path.join(root, 'browsers'));
    expect(pathKey(env)).toBeUndefined();
  });

  it('puts the folders of the FFmpeg and FFprobe settings first on PATH, once each, and skips a file that is not there', () => {
    const root = makeTempDir('dc-rt-');
    const tools = makeTempDir('dc-tools-');
    const probeDir = path.join(tools, 'probe');
    mkdirSync(probeDir);
    writeFileSync(path.join(tools, 'ffmpeg.exe'), '');
    writeFileSync(path.join(probeDir, 'ffprobe.exe'), '');
    const env = scriptEnv({ runtimeRoot: root, runner: new ProcessRunner(), ffmpegPath: path.join(tools, 'ffmpeg.exe'), ffprobePath: path.join(probeDir, 'ffprobe.exe') });
    const parts = (env[pathKey(env) as string] ?? '').split(path.delimiter);
    expect(parts.slice(0, 2)).toEqual([tools, probeDir]);
    const none = scriptEnv({ runtimeRoot: root, runner: new ProcessRunner(), ffmpegPath: path.join(tools, 'missing.exe') });
    expect(pathKey(none)).toBeUndefined();
  });
});
