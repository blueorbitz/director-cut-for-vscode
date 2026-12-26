import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../src/core/config';
import { createInfra } from '../../src/infra';
import { makeTempDir } from '../helpers/tmp';

describe('createInfra', () => {
  it('returns all seven ports', async () => {
    const ws = makeTempDir('dc-ws-');
    const ports = createInfra({
      workspaceRoot: ws,
      extensionPath: path.resolve(__dirname, '../..'),
      runtimeRoot: path.join(ws, '.director-cut', 'runtime'),
      authStatePath: path.join(ws, '.director-cut', 'auth', 'state.json'),
      config: defaultConfig(),
      taskHost: { isTrusted: () => true, runTask: () => Promise.reject(new Error('unused')), startLaunch: () => Promise.reject(new Error('unused')) },
      secrets: { get: () => Promise.resolve(undefined), set: () => Promise.resolve(), delete: () => Promise.resolve() },
      log: { debug() {}, info() {}, warn() {}, error() {} },
      isTrusted: () => true
    });
    expect(Object.keys(ports).sort()).toEqual(['appRunner', 'auth', 'capture', 'render', 'scene', 'setup', 'voice']);
    for (const p of Object.values(ports)) expect(p).toBeTruthy();
    expect(typeof ports.capture.capture).toBe('function');
    expect(typeof ports.auth.signIn).toBe('function');
    expect(typeof ports.voice.synthesize).toBe('function');
    expect(typeof ports.scene.checkScene).toBe('function');
    expect(typeof ports.render.finalCut).toBe('function');
    expect(typeof ports.appRunner.start).toBe('function');
    const report = await ports.setup.check();
    expect(report.items).toHaveLength(8);
    expect(report.ready).toBe(false);
  });
});
