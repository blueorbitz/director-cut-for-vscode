// Seams between the UI and the service found during integration: each block is one fix. Pure modules only.
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInfra } from '../../src/infra';
import { pcmToWav } from '../../src/infra/voice/wav';
import { API_KEY_CHOICES, SECRET_KEYS, saveApiKey, secretStoreFrom } from '../../src/ui/apiKeys';
import type { JobServiceDeps } from '../../src/app/jobServiceApi';
import { defaultLoaded } from '../../src/core/config';
import { makeBrief } from '../helpers/fixtures';
import { Redactor } from '../../src/core/redact';
import type { Logger } from '../../src/core/ports';
import { buildStack } from '../../src/ui/composition';
import { routeViewMessage, type PanelActions, type RouterContext } from '../../src/ui/panelRouter';
import { TypeIssueTracker } from '../../src/ui/diagnosticsModel';
import { parseRoleOverrides, roleOverridesReader } from '../../src/ui/roleOverrides';
import { FakeJobService } from '../helpers/fakeJobService';
import { FakeModelClient } from '../helpers/fakeModel';
import { FakePorts } from '../helpers/fakePorts';
import { makeTempDir } from '../helpers/tmp';

describe('directorsCut.model.roleOverrides setting (R16.6)', () => {
  it('maps the setting keys to roles and "vendor/id" to model refs', () => {
    expect(parseRoleOverrides({ director: 'copilot/gpt-4.1', sceneBuilder: 'copilot/claude/sonnet', voiceover: '', chat: 'x/y' })).toEqual({
      director: { vendor: 'copilot', id: 'gpt-4.1' },
      'scene-builder': { vendor: 'copilot', id: 'claude/sonnet' },
      chat: { vendor: 'x', id: 'y' }
    });
    expect(parseRoleOverrides(undefined)).toEqual({});
    expect(parseRoleOverrides('copilot/gpt')).toEqual({});
  });

  it('skips bad entries and warns once per problem across reads', () => {
    const warn = vi.fn();
    const read = roleOverridesReader(() => ({ director: 'no-slash', recorder: 'a/b', chat: 'a/b' }), warn);
    expect(read()).toEqual({ chat: { vendor: 'a', id: 'b' } });
    expect(read()).toEqual({ chat: { vendor: 'a', id: 'b' } });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/no-slash[\s\S]*unknown role "recorder"|unknown role "recorder"[\s\S]*no-slash/);
  });

  it('the stack passes the reader to the service, which reads it on every call', async () => {
    let seen: JobServiceDeps | undefined;
    let current = { director: { vendor: 'v', id: 'a' } };
    const stack = await buildStack({
      workspaceRoot: makeTempDir('dc-stack-'),
      extensionPath: '/ext',
      loaded: defaultLoaded(),
      factories: {
        createInfra: () => new FakePorts().asPorts(),
        createModelClient: () => new FakeModelClient(),
        createJobService: (deps) => {
          seen = deps;
          return new FakeJobService();
        }
      },
      log: { debug() {}, info() {}, warn() {}, error() {} },
      redactor: new Redactor(),
      storage: { get: () => undefined, set: async () => undefined },
      secrets: { get: async () => undefined, set: async () => undefined, delete: async () => undefined },
      taskHost: { isTrusted: () => false, runTask: () => Promise.reject(new Error('no')), startLaunch: () => Promise.reject(new Error('no')) },
      isTrusted: () => false,
      pickModelUi: async () => undefined,
      roleOverrides: () => current
    });
    expect(seen?.roleOverrides?.()).toEqual({ director: { vendor: 'v', id: 'a' } });
    current = { director: { vendor: 'v', id: 'b' } };
    expect(seen?.roleOverrides?.()).toEqual({ director: { vendor: 'v', id: 'b' } });
    stack.dispose();
  });
});

describe('scene version selection through the router and FakeJobService', () => {
  const log: Logger = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
  const noop = () => Promise.resolve();
  const actions: PanelActions = {
    confirmThirdParty: () => Promise.resolve(false),
    offerSignedIn: () => undefined,
    finalCut: noop,
    deleteOldScenes: noop,
    compareStoryboards: noop,
    compareVersions: noop,
    openSceneFile: noop,
    openPreviewLarge: noop,
    openCriticLog: noop,
    copyCriticPrompt: noop,
    pickCriticModel: noop,
    openOutput: noop,
    revealOutput: noop,
    copyOutput: noop,
    pickModel: noop,
    openStoryboardJson: noop,
    notify: () => undefined,
    requireTrust: () => true
  };

  it('selectVersion asks the service and pushes state whose URIs point at the chosen version', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'j1', status: 'scenes_review', sceneVersions: { s1: [1, 2] } });
    let pushes = 0;
    const ctx: RouterContext = { api: fake, actions, log, jobId: 'j1', pushState: async () => void pushes++, chat: noop };
    const uris = { toWebviewUri: (p: string) => `w:${p}` };
    expect((await fake.getJobView('j1', uris)).storyboard?.scenes[0]?.previewUri).toMatch(/\/v2\/preview\.mp4$/);
    expect(await routeViewMessage(ctx, { t: 'selectVersion', sceneId: 's1', version: 1 })).toBe(true);
    expect(fake.callsOf('selectSceneVersion')[0]?.args).toEqual(['j1', 's1', 1]);
    expect(pushes).toBe(1);
    const s1 = (await fake.getJobView('j1', uris)).storyboard?.scenes[0];
    expect(s1?.selectedVersion).toBe(1);
    expect(s1?.previewUri).toMatch(/\/v1\/preview\.mp4$/);
  });
});

describe('startUnderstanding message', () => {
  it('parses and routes to the service with the picked model', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'j1', status: 'draft', step: 'brief' });
    const model = { id: 'm', vendor: 'v', name: 'M', family: 'f', maxInputTokens: 1, toolCalling: true };
    const log: Logger = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
    const ctx = { api: fake, actions: { requireTrust: () => true } as unknown as PanelActions, log, jobId: 'j1', pushState: async () => undefined, chat: async () => undefined, model };
    expect(await routeViewMessage(ctx, { t: 'startUnderstanding' })).toBe(true);
    expect(fake.callsOf('startUnderstanding')[0]?.args).toEqual(['j1', model]);
    expect(fake.callsOf('saveBrief')).toHaveLength(0);
    const brief = makeBrief({ text: 'Show it' });
    expect(await routeViewMessage(ctx, { t: 'startUnderstanding', brief })).toBe(true);
    const order = fake.calls.map((c) => c.method).filter((m) => m === 'saveBrief' || m === 'startUnderstanding');
    expect(order.slice(-2)).toEqual(['saveBrief', 'startUnderstanding']);
    expect(fake.callsOf('saveBrief')[0]?.args).toEqual(['j1', brief]);
    expect(fake.jobs.get('j1')?.status).toBe('understanding');
  });
});

describe('Set API Key stores what infra reads', () => {
  class FakeSecretStorage {
    readonly data = new Map<string, string>();
    get(key: string): Promise<string | undefined> {
      return Promise.resolve(this.data.get(key));
    }
    store(key: string, value: string): Promise<void> {
      this.data.set(key, value);
      return Promise.resolve();
    }
    delete(key: string): Promise<void> {
      this.data.delete(key);
      return Promise.resolve();
    }
  }

  afterEach(() => vi.unstubAllGlobals());

  it('the key names are the provider names', () => {
    expect(SECRET_KEYS).toEqual({ openai: 'openai', elevenlabs: 'elevenlabs' });
    expect(API_KEY_CHOICES.map((c) => SECRET_KEYS[c.name])).toEqual(['openai', 'elevenlabs']);
  });

  for (const name of ['openai', 'elevenlabs'] as const) {
    it(`a ${name} key saved by the command handler is sent by createInfra's voice provider and masked`, async () => {
      const storage = new FakeSecretStorage();
      const redactor = new Redactor();
      const KEY = `${name}-key-0123456789abcdef`;
      expect(await saveApiKey(storage, redactor, name, `  ${KEY}  `)).toBe(true);
      expect(await saveApiKey(storage, redactor, name, '   ')).toBe(false);
      expect(storage.data.get(name)).toBe(KEY);
      expect(redactor.redact(`token ${KEY}`)).not.toContain(KEY);

      const sent: Array<{ url: string; headers: Record<string, string> }> = [];
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        sent.push({ url, headers: init.headers as Record<string, string> });
        const body = name === 'openai' ? pcmToWav(Buffer.alloc(16000), 8000) : Buffer.alloc(22050);
        return Promise.resolve(new Response(new Uint8Array(body), { status: 200 }));
      });
      const root = makeTempDir('dc-keys-');
      const config = defaultLoaded().config;
      config.voice.elevenlabs.voiceId = 'voice-1';
      const ports = createInfra({
        workspaceRoot: root,
        extensionPath: root,
        runtimeRoot: path.join(root, 'rt'),
        authStatePath: path.join(root, 'auth.json'),
        config,
        taskHost: { isTrusted: () => true, runTask: () => Promise.reject(new Error('no')), startLaunch: () => Promise.reject(new Error('no')) },
        secrets: secretStoreFrom(storage),
        log: { debug() {}, info() {}, warn() {}, error() {} },
        isTrusted: () => true
      });
      const out = path.join(root, 'v.wav');
      const r = await ports.voice.synthesize({ text: 'hello there', outWav: out, provider: name, signal: new AbortController().signal });
      expect(r.wavPath).toBe(out);
      expect(sent).toHaveLength(1);
      const h = sent[0]?.headers ?? {};
      expect(name === 'openai' ? h.Authorization : h['xi-api-key']).toBe(name === 'openai' ? `Bearer ${KEY}` : KEY);
    });
  }
});

describe('scene type diagnostics tracker (R11.5)', () => {
  const a = '/jobs/j1/scenes/s1/.building/scene.html';
  const b = '/jobs/j1/scenes/s1/failed/scene.html';

  it('converts 1-based tsc positions to 0-based spans grouped by file', () => {
    const t = new TypeIssueTracker();
    const ch = t.update('j1', 's1', [
      { file: a, line: 3, column: 5, message: 'one' },
      { file: a, line: 1, column: 1, message: 'two' }
    ]);
    expect(ch.clear).toEqual([]);
    expect(ch.set.get(a)?.map((s) => [s.startLine, s.startColumn, s.endColumn, s.message])).toEqual([
      [2, 4, 5, 'one'],
      [0, 0, 1, 'two']
    ]);
  });

  it('moves issues to the new file and clears the old one, then clears all when the check is clean', () => {
    const t = new TypeIssueTracker();
    t.update('j1', 's1', [{ file: a, line: 1, column: 1, message: 'x' }]);
    const moved = t.update('j1', 's1', [{ file: b, line: 1, column: 1, message: 'x' }]);
    expect([...moved.set.keys()]).toEqual([b]);
    expect(moved.clear).toEqual([a]);
    const clean = t.update('j1', 's1', []);
    expect(clean.set.size).toBe(0);
    expect(clean.clear).toEqual([b]);
  });

  it('keeps other scenes and clears a removed job', () => {
    const t = new TypeIssueTracker();
    t.update('j1', 's1', [{ file: a, line: 1, column: 1, message: 'x' }]);
    t.update('j2', 's1', [{ file: '/jobs/j2/x.tsx', line: 1, column: 1, message: 'y' }]);
    expect(t.removeJob('j1').clear).toEqual([a]);
    expect(t.update('j2', 's1', []).clear).toEqual(['/jobs/j2/x.tsx']);
  });
});
