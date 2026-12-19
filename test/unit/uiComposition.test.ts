// Composition (A-09, A-11, A-25, D-6, D-11/A-24, 'capture' role): what buildStack and its helpers hand to the layers.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { JobServiceDeps } from '../../src/app/jobServiceApi';
import { defaultLoaded, parseConfigText, type LoadedConfig } from '../../src/core/config';
import { applyBlock, BLOCK_START } from '../../src/core/gitignore';
import type { Logger, SecretStore } from '../../src/core/ports';
import { Redactor } from '../../src/core/redact';
import type { InfraOptions } from '../../src/infra';
import { buildStack } from '../../src/ui/composition';
import { outsidePathLines, refreshGitignores, ROOT_BLOCK_END, ROOT_BLOCK_START, withAuthIgnored, writeRootGitignore } from '../../src/ui/rootGitignore';
import { parseRoleOverrides, ROLE_OVERRIDE_KEYS } from '../../src/ui/roleOverrides';
import { pickTaskByLabel } from '../../src/ui/taskPick';
import { isEnvFileName, loadStoredApiKeys, loadWorkspaceSecrets, refreshSecrets } from '../../src/ui/workspaceSecrets';
import { FakeJobService } from '../helpers/fakeJobService';
import { makeBrief } from '../helpers/fixtures';
import { FakeModelClient } from '../helpers/fakeModel';
import { FakePorts } from '../helpers/fakePorts';
import { makeTempDir } from '../helpers/tmp';

const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const read = (p: string) => fsp.readFile(p, 'utf8');
const exists = (p: string) => fsp.access(p).then(() => true, () => false);

function memorySecrets(values: Record<string, string> = {}): SecretStore {
  const m = new Map(Object.entries(values));
  return { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}

function yaml(text: string): LoadedConfig {
  const loaded = parseConfigText(text, '/ws');
  expect(loaded.hasErrors, JSON.stringify(loaded.diagnostics)).toBe(false);
  return loaded;
}

async function stack(over: { root?: string; trusted?: boolean; loaded?: LoadedConfig; secrets?: SecretStore; tools?: { ffmpegPath?: string; ffprobePath?: string; piperPath?: string }; redactor?: Redactor } = {}) {
  const root = over.root ?? makeTempDir('dc-comp-');
  let infra: InfraOptions | undefined;
  let deps: JobServiceDeps | undefined;
  const redactor = over.redactor ?? new Redactor();
  const s = await buildStack({
    workspaceRoot: root,
    extensionPath: '/ext',
    loaded: over.loaded ?? defaultLoaded(),
    factories: {
      createInfra: (o) => {
        infra = o;
        return new FakePorts().asPorts();
      },
      createModelClient: () => new FakeModelClient(),
      createJobService: (d) => {
        deps = d;
        return new FakeJobService();
      }
    },
    log: quiet,
    redactor,
    storage: { get: () => undefined, set: async () => undefined },
    secrets: over.secrets ?? memorySecrets(),
    taskHost: { isTrusted: () => true, runTask: () => Promise.reject(new Error('no')), startLaunch: () => Promise.reject(new Error('no')) },
    isTrusted: () => over.trusted ?? true,
    pickModelUi: async () => undefined,
    ...(over.tools ? { tools: over.tools } : {})
  });
  return { root, s, redactor, infra: () => infra!, deps: () => deps! };
}

describe('tool paths from the settings (D-6)', () => {
  it('passes ffmpegPath and piperPath to infra, and leaves them out when empty', async () => {
    const a = await stack({ tools: { ffmpegPath: 'C:\\tools\\ffmpeg.exe', piperPath: 'D:\\piper\\piper.exe' } });
    expect(a.infra().ffmpegPath).toBe('C:\\tools\\ffmpeg.exe');
    expect(a.infra().piperPath).toBe('D:\\piper\\piper.exe');
    a.s.dispose();
    const c = await stack({ tools: { ffprobePath: 'C:\\tools\\ffprobe.exe' } });
    expect(c.infra().ffprobePath).toBe('C:\\tools\\ffprobe.exe');
    c.s.dispose();
    const b = await stack({ tools: {} });
    expect('ffmpegPath' in b.infra()).toBe(false);
    expect('piperPath' in b.infra()).toBe(false);
    b.s.dispose();
  });
});

describe('.gitignore on every start (A-09, A-25)', () => {
  it('writes the data folder block with auth/ and runtime/ even when git.ignore leaves auth out, and refreshes it on the next start', async () => {
    const loaded = yaml('git:\n  ignore: [media]\n');
    const a = await stack({ loaded });
    await a.deps().store.create({ title: 'First', brief: makeBrief() }); // the first job makes the folder
    const file = path.join(a.s.dataRoot, '.gitignore');
    const first = await read(file);
    expect(first).toContain(BLOCK_START);
    expect(first).toContain('auth/');
    expect(first).toContain('runtime/');
    a.s.dispose();
    // An older version left a stale block, and the folder exists: the next start still repairs it.
    await fsp.writeFile(file, applyBlock('', `${BLOCK_START}\nold\n# <<< director-cut`));
    const b = await stack({ root: a.root, loaded });
    expect(await read(file)).toContain('auth/');
    b.s.dispose();
  });

  it('a project that never used Director\'s Cut gets no data folder, no .gitignore and no root block at start-up', async () => {
    const loaded = yaml('auth:\n  storage: secrets/state.json\nruntime:\n  folder: tools/rt\n');
    const a = await stack({ loaded });
    expect(await exists(a.s.dataRoot)).toBe(false);
    expect(await exists(path.join(a.root, '.gitignore'))).toBe(false);
    expect(await exists(path.join(a.root, '.director-cut'))).toBe(false);
    // reading is fine: an empty list, not an error, and still nothing on disk
    expect(await a.s.store.list()).toEqual({ jobs: [], invalid: [] });
    expect(await exists(a.s.dataRoot)).toBe(false);
    a.s.dispose();
  });

  it('the first job makes the folder, its .gitignore and the root block, once', async () => {
    const a = await stack({});
    await a.deps().store.create({ title: 'First', brief: makeBrief() });
    expect(await exists(path.join(a.s.dataRoot, '.gitignore'))).toBe(true);
    const first = await read(path.join(a.s.dataRoot, '.gitignore'));
    await a.deps().store.create({ title: 'Second', brief: makeBrief() });
    expect(await read(path.join(a.s.dataRoot, '.gitignore'))).toBe(first);
    a.s.dispose();
  });

  it('installing the runtime makes the folder first: infra gets a prepareData that does it', async () => {
    const a = await stack({});
    expect(await exists(a.s.dataRoot)).toBe(false);
    await a.infra().prepareData?.();
    expect(await exists(path.join(a.s.dataRoot, '.gitignore'))).toBe(true);
    a.s.dispose();
  });

  it('a project that already has the folder is refreshed at start-up, with no job', async () => {
    const root = makeTempDir('dc-comp-');
    await fsp.mkdir(path.join(root, '.director-cut'), { recursive: true });
    const a = await stack({ root });
    expect(await read(path.join(root, '.director-cut', '.gitignore'))).toContain(BLOCK_START);
    a.s.dispose();
  });

  it('writes nothing in an untrusted workspace', async () => {
    const a = await stack({ trusted: false });
    expect(await exists(path.join(a.s.dataRoot, '.gitignore'))).toBe(false);
    a.s.dispose();
  });

  it('adds the sign-in file and the runtime to the workspace .gitignore when they live outside the data folder', async () => {
    const loaded = yaml('auth:\n  storage: secrets/state.json\nruntime:\n  folder: tools/rt\n');
    const a = await stack({ loaded });
    await a.deps().store.create({ title: 'First', brief: makeBrief() });
    const root = await read(path.join(a.root, '.gitignore'));
    expect(root).toContain(ROOT_BLOCK_START);
    expect(root).toContain('/secrets/state.json');
    expect(root).toContain('/tools/rt/');
    a.s.dispose();
  });

  it('outsidePathLines skips paths inside the data folder and paths outside the workspace', () => {
    const base = { workspaceRoot: path.resolve('/ws'), dataRoot: path.resolve('/ws/.director-cut') };
    expect(outsidePathLines({ ...base, authStatePath: path.resolve('/ws/.director-cut/auth/state.json'), runtimeRoot: path.resolve('/ws/.director-cut/runtime') })).toEqual([]);
    expect(outsidePathLines({ ...base, authStatePath: path.resolve('/elsewhere/state.json'), runtimeRoot: path.resolve('/ws/tools/rt') })).toEqual(['/tools/rt/']);
  });

  it('the root block keeps the user lines, is replaced in place, and is removed when no path is outside any more', async () => {
    const root = makeTempDir('dc-root-');
    const file = path.join(root, '.gitignore');
    await fsp.writeFile(file, 'node_modules/\n');
    expect(await writeRootGitignore(root, ['/a/'])).toBe(true);
    expect(await writeRootGitignore(root, ['/a/'])).toBe(false);
    expect(await writeRootGitignore(root, ['/b/'])).toBe(true);
    const mid = await read(file);
    expect(mid).toContain('node_modules/');
    expect(mid).toContain('/b/');
    expect(mid).not.toContain('/a/');
    expect(mid.split(ROOT_BLOCK_START)).toHaveLength(2);
    expect(await writeRootGitignore(root, [])).toBe(true);
    const end = await read(file);
    expect(end).toContain('node_modules/');
    expect(end).not.toContain(ROOT_BLOCK_START);
    expect(end).not.toContain(ROOT_BLOCK_END);
  });

  it('a folder that cannot be written costs a warning, not a failed start', async () => {
    const root = makeTempDir('dc-ro-');
    const blocker = path.join(root, 'file');
    await fsp.writeFile(blocker, 'x');
    const warnings: string[] = [];
    await refreshGitignores({ workspaceRoot: root, dataRoot: path.join(blocker, 'data'), authStatePath: path.join(root, 'a.json'), runtimeRoot: path.join(root, 'rt'), config: defaultLoaded().config, warn: (m) => void warnings.push(m) });
    expect(warnings).toHaveLength(1);
  });

  it('withAuthIgnored adds auth once', () => {
    const cfg = defaultLoaded().config;
    const once = withAuthIgnored({ ...cfg, git: { ...cfg.git, ignore: ['media'] } });
    expect(once.git.ignore).toEqual(['media', 'auth']);
    expect(withAuthIgnored(once).git.ignore).toEqual(['media', 'auth']);
  });
});

describe('secrets loaded at start-up (A-11)', () => {
  it('masks the stored OpenAI and ElevenLabs keys after a reload, and hands them to the service', async () => {
    const secrets = memorySecrets({ openai: 'sk-live-ABCDEFGH12345678', elevenlabs: 'el_9f8e7d6c5b4a39281716' });
    const a = await stack({ secrets });
    expect(a.redactor.redact('key el_9f8e7d6c5b4a39281716 here')).toBe('key [REDACTED] here');
    expect(a.redactor.redact('key sk-live-ABCDEFGH12345678')).toBe('key [REDACTED]');
    expect(a.deps().secrets).toEqual(expect.arrayContaining(['sk-live-ABCDEFGH12345678', 'el_9f8e7d6c5b4a39281716']));
    a.s.dispose();
  });

  it('does not read stored keys in an untrusted workspace', async () => {
    let reads = 0;
    const secrets: SecretStore = { get: async () => void reads++, set: async () => undefined, delete: async () => undefined };
    const a = await stack({ trusted: false, secrets });
    expect(reads).toBe(0);
    a.s.dispose();
  });

  it('masks the values of every .env file but not the committed templates', async () => {
    const root = makeTempDir('dc-env-');
    await fsp.writeFile(path.join(root, '.env'), 'DB_PASS=hunter2hunter2\n');
    await fsp.writeFile(path.join(root, '.env.production'), 'API=prod-secret-value-1\n');
    await fsp.writeFile(path.join(root, '.env.example'), 'API=example-value-xyz\n');
    expect(await loadWorkspaceSecrets(root)).toEqual(['hunter2hunter2', 'prod-secret-value-1']);
    expect(['.env', '.env.local', '.env.staging'].every(isEnvFileName)).toBe(true);
    expect(['.env.example', '.env.sample', 'env', '.envrc', '.environment'].some(isEnvFileName)).toBe(false);
    expect(await loadWorkspaceSecrets(path.join(root, 'missing'))).toEqual([]);
  });

  it('refreshSecrets masks nested .env values and both stored keys, and picks up a changed file (A-11)', async () => {
    const root = makeTempDir('dc-refresh-');
    await fsp.mkdir(path.join(root, 'api'));
    await fsp.writeFile(path.join(root, 'api', '.env'), 'TOKEN=first-secret-value-1\n');
    const redactor = new Redactor();
    const secrets = memorySecrets({ openai: 'sk-openai-key-123456', elevenlabs: 'eleven-key-7890123' });
    await refreshSecrets({ root, redactor, secrets, trusted: true });
    for (const v of ['first-secret-value-1', 'sk-openai-key-123456', 'eleven-key-7890123']) expect(redactor.redact(`x ${v} y`)).not.toContain(v);
    await fsp.writeFile(path.join(root, 'api', '.env'), 'TOKEN=second-secret-value-2\n');
    await refreshSecrets({ root, redactor, secrets, trusted: false });
    expect(redactor.redact('x second-secret-value-2 y')).not.toContain('second-secret-value-2');
  });

  it('a secret store that throws costs a warning, not the other key', async () => {
    const secrets: SecretStore = {
      get: async (k) => {
        if (k === 'openai') throw new Error('locked');
        return 'eleven-labs-key-123';
      },
      set: async () => undefined,
      delete: async () => undefined
    };
    expect(await loadStoredApiKeys(secrets)).toEqual(['eleven-labs-key-123']);
  });
});

describe('a bad director-cut.yaml (D-18, R2.5)', () => {
  it('does not throw out of buildStack: jobs stay readable, nothing that starts work runs, the reason is returned', async () => {
    const bad = parseConfigText('folder: .director-cut\ndefaults:\n  lengthSeconds: not-a-number\n', '/ws');
    expect(bad.hasErrors).toBe(true);
    const a = await stack({ loaded: bad });
    expect(a.s.configError).toMatch(/director-cut\.yaml has errors \(line \d+: /);
    await expect(a.s.service.listJobs()).resolves.toBeDefined();
    await expect(a.s.service.createJob({ title: 'x', brief: makeBrief() })).rejects.toThrow(/director-cut\.yaml has errors/);
    expect(a.deps().config.hasErrors).toBe(false);
    a.s.dispose();
    const ok = await stack();
    expect(ok.s.configError).toBeUndefined();
    ok.s.dispose();
  });
});

describe("the 'capture' role override and the chosen folder's tasks", () => {
  it('maps the capture key to the capture role', () => {
    expect(parseRoleOverrides({ capture: 'copilot/gpt-4.1' })).toEqual({ capture: { vendor: 'copilot', id: 'gpt-4.1' } });
  });

  it('package.json offers every override key the code reads', async () => {
    const pkg = JSON.parse(await read(path.resolve('package.json'))) as { contributes: { configuration: { properties: Record<string, { properties?: Record<string, unknown> }> } } };
    const props = Object.keys(pkg.contributes.configuration.properties['directorsCut.model.roleOverrides']?.properties ?? {}).sort();
    expect(props).toEqual(['capture', 'chat', 'critic', 'director', 'sceneBuilder', 'voiceover']);
    // and the code reads exactly those
    expect(Object.keys(ROLE_OVERRIDE_KEYS).sort()).toEqual(props);
  });

  it('picks the task of the chosen folder, then a workspace-wide one, never another folder', () => {
    const tasks = [
      { name: 'dev', folder: 'file:///b' },
      { name: 'dev', folder: 'file:///a' },
      { name: 'dev', folder: '' },
      { name: 'other', folder: 'file:///a' }
    ];
    const of = (t: { folder: string }) => t.folder;
    expect(pickTaskByLabel(tasks, 'dev', 'file:///a', of)?.folder).toBe('file:///a');
    expect(pickTaskByLabel(tasks, 'dev', 'file:///c', of)?.folder).toBe('');
    expect(pickTaskByLabel(tasks.filter((t) => t.folder !== ''), 'dev', 'file:///c', of)).toBeUndefined();
    expect(pickTaskByLabel(tasks, 'dev', undefined, of)?.folder).toBe('file:///b');
    expect(pickTaskByLabel(tasks, 'nope', 'file:///a', of)).toBeUndefined();
  });
});
