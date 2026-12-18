import os from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBrief } from '../../src/core/schemas';
import { runSpecFromConfig, authStatePathOf, configJsonSchema, dataRootOf, defaultConfig, defaultLoaded, parseConfigText, runtimeRootOf, starterConfigYaml } from '../../src/core/config';
import { applyBlock, BLOCK_END, BLOCK_START, outsideDataIgnoreLines, renderBlock, writeDataGitignore, writeRootGitignore } from '../../src/core/gitignore';
import { makeTempDir } from '../helpers/tmp';

const ROOT = path.resolve('/work/shop');

describe('parseConfigText', () => {
  it('returns defaults for an empty file', () => {
    const r = parseConfigText('', ROOT);
    expect(r.hasErrors).toBe(false);
    expect(r.config).toEqual(defaultConfig());
  });

  it('merges partial settings over defaults', () => {
    const r = parseConfigText('defaults:\n  lengthSeconds: 90\nrun:\n  mode: url\n  url: http://localhost:5173\n', ROOT);
    expect(r.hasErrors).toBe(false);
    expect(r.config.defaults.lengthSeconds).toBe(90);
    expect(r.config.defaults.look).toBe('auto');
    expect(r.config.run.url).toBe('http://localhost:5173');
    expect(r.config.folder).toBe('.director-cut');
  });

  it('the starter file is valid and equals the defaults except the sample run url', () => {
    const r = parseConfigText(starterConfigYaml(), ROOT);
    expect(r.diagnostics).toEqual([]);
    expect({ ...r.config, run: { ...r.config.run, url: '' } }).toEqual({ ...defaultConfig(), run: { ...defaultConfig().run, url: '' } });
  });

  it('points type errors at the right line and column', () => {
    const text = 'folder: .director-cut\ndefaults:\n  lengthSeconds: 5\n  look: neon\n';
    const r = parseConfigText(text, ROOT);
    expect(r.hasErrors).toBe(true);
    const length = r.diagnostics.find((d) => d.path === 'defaults.lengthSeconds');
    const look = r.diagnostics.find((d) => d.path === 'defaults.look');
    expect(length).toMatchObject({ severity: 'error', line: 2 });
    expect(look).toMatchObject({ severity: 'error', line: 3 });
    expect(look?.message).toMatch(/one of/);
    expect(r.config.defaults.lengthSeconds).toBe(60);
  });

  it('warns about unknown keys at the key position', () => {
    const r = parseConfigText('defaults:\n  lenght: 5\n', ROOT);
    expect(r.hasErrors).toBe(false);
    expect(r.diagnostics[0]).toMatchObject({ severity: 'warning', line: 1, column: 2, path: 'defaults.lenght' });
  });

  it('reports YAML syntax errors', () => {
    const r = parseConfigText('defaults: [1, 2\n', ROOT);
    expect(r.hasErrors).toBe(true);
    expect(r.diagnostics[0]?.severity).toBe('error');
  });

  it('rejects a non-object document', () => {
    expect(parseConfigText('- a\n- b\n', ROOT).hasErrors).toBe(true);
    expect(parseConfigText('just text\n', ROOT).hasErrors).toBe(true);
  });

  it.each([
    ['folder: ../outside\n', 'folder'],
    ['folder: /abs/path\n', 'folder'],
    ['folder: .\n', 'folder'],
    ['output:\n  copyFinalTo: ../../x\n', 'output.copyFinalTo']
  ])('rejects paths outside the project: %s', (text, p) => {
    const r = parseConfigText(text, ROOT);
    expect(r.diagnostics.some((d) => d.severity === 'error' && d.path === p)).toBe(true);
  });

  it('checks mode-specific fields', () => {
    expect(parseConfigText('run:\n  mode: task\n', ROOT).diagnostics.some((d) => d.path === 'run.task')).toBe(true);
    expect(parseConfigText('run:\n  mode: launch\n', ROOT).diagnostics.some((d) => d.path === 'run.launch')).toBe(true);
    expect(parseConfigText('auth:\n  enabled: true\n', ROOT).diagnostics.some((d) => d.path === 'auth.site')).toBe(true);
  });

  it('allows a runtime folder outside the project', () => {
    const r = parseConfigText('runtime:\n  folder: ../shared-runtime\n', ROOT);
    expect(r.hasErrors).toBe(false);
    expect(runtimeRootOf(r.config, ROOT)).toBe(path.resolve(ROOT, '../shared-runtime'));
  });
});

describe('derived paths', () => {
  it('uses the data folder for runtime and auth by default', () => {
    const c = defaultConfig();
    expect(dataRootOf(c, ROOT)).toBe(path.join(ROOT, '.director-cut'));
    expect(runtimeRootOf(c, ROOT)).toBe(path.join(ROOT, '.director-cut', 'runtime'));
    expect(authStatePathOf(c, ROOT)).toBe(path.join(ROOT, '.director-cut', 'auth', 'state.json'));
    expect(defaultLoaded().source).toBe('defaults');
  });
});

describe('JSON schema', () => {
  it('matches the committed director-cut.schema.json', () => {
    const file = path.resolve(__dirname, '../../director-cut.schema.json');
    const generated = JSON.stringify(configJsonSchema(), null, 2) + '\n';
    if (process.env.UPDATE_SCHEMA === '1' || !existsSync(file)) writeFileSync(file, generated);
    expect(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).toBe(generated);
  });

  it('lists every top-level setting', () => {
    const props = Object.keys((configJsonSchema().properties ?? {}) as object);
    expect(props).toEqual(['folder', 'defaults', 'brand', 'run', 'auth', 'voice', 'output', 'runtime', 'git']);
  });
});

describe('.gitignore block', () => {
  it('renders defaults', () => {
    const block = renderBlock(defaultConfig());
    expect(block.startsWith(BLOCK_START)).toBe(true);
    expect(block.endsWith(BLOCK_END)).toBe(true);
    expect(block).toContain('runtime/');
    expect(block).toContain('auth/');
    expect(block).toContain('jobs/*/chat.jsonl');
    expect(block).not.toMatch(/^jobs\/$/m);
  });

  it('replaces only the managed block and keeps user lines', () => {
    const first = applyBlock('mine/\n', renderBlock(defaultConfig()));
    expect(first.startsWith('mine/\n')).toBe(true);
    const edited = first.replace('mine/', 'mine/\nextra/');
    const cfg = defaultConfig();
    cfg.git.ignore = ['jobs'];
    const second = applyBlock(edited, renderBlock(cfg));
    expect(second).toContain('extra/');
    expect(second).toContain('jobs/');
    expect(second).toContain('auth/'); // the sign-in session is always ignored (R6.5)
    expect(second.match(/>>> director-cut/g)).toHaveLength(1);
  });

  it('is idempotent on disk', async () => {
    const dir = makeTempDir();
    expect(await writeDataGitignore(dir, defaultConfig())).toBe(true);
    expect(await writeDataGitignore(dir, defaultConfig())).toBe(false);
    expect(readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain(BLOCK_START);
  });
});

describe('dangerous paths (A-04, A-05, A-20)', () => {
  const home = os.homedir();
  it.each([
    ['folder: sub/..\n', 'folder'],
    ['folder: a/b/../..\n', 'folder'],
    ['auth:\n  storage: ../../victim.txt\n', 'auth.storage'],
    ['auth:\n  storage: notes.txt\n', 'auth.storage'],
    ['auth:\n  storage: /etc/state.json\n', 'auth.storage'],
    [`runtime:\n  folder: '${path.parse(ROOT).root.replace(/\\/g, '/')}'\n`, 'runtime.folder'],
    [`runtime:\n  folder: '${home.replace(/\\/g, '/')}'\n`, 'runtime.folder'],
    [`runtime:\n  folder: '${path.dirname(home).replace(/\\/g, '/')}'\n`, 'runtime.folder'],
    ['runtime:\n  folder: .\n', 'runtime.folder'],
    ['runtime:\n  folder: ..\n', 'runtime.folder'],
    [`runtime:\n  folder: '${ROOT.replace(/\\/g, '/')}'\n`, 'runtime.folder'],
    ['runtime:\n  folder: .git/rt\n', 'runtime.folder']
  ])('rejects %s', (text, p) => {
    const r = parseConfigText(text, ROOT);
    expect(r.diagnostics.some((d) => d.severity === 'error' && d.path === p), JSON.stringify(r.diagnostics)).toBe(true);
  });

  it('accepts a project-relative auth file and a runtime folder next to the project', () => {
    expect(parseConfigText('auth:\n  storage: secrets/state.json\n', ROOT).hasErrors).toBe(false);
    expect(parseConfigText('runtime:\n  folder: tools/rt\n', ROOT).hasErrors).toBe(false);
  });

  it('accepts look: staged and maps it to faux', () => {
    const r = parseConfigText('defaults:\n  look: staged\n', ROOT);
    expect(r.hasErrors).toBe(false);
    expect(r.config.defaults.look).toBe('faux');
  });
});
describe('git ignore keeps the sign-in session out (A-09)', () => {
  it('always ignores auth/ and runtime/, even when git.ignore leaves auth out', () => {
    const cfg = parseConfigText('git:\n  ignore: [media]\n', ROOT).config;
    const block = renderBlock(cfg);
    expect(block).toContain('\nauth/\n');
    expect(block).toContain('\nruntime/\n');
  });

  it('lists a custom auth file and runtime folder that sit outside the data folder', () => {
    const cfg = parseConfigText('auth:\n  storage: secrets/state.json\nruntime:\n  folder: tools/rt\n', ROOT).config;
    expect(outsideDataIgnoreLines(cfg, ROOT)).toEqual(['/secrets/state.json', '/tools/rt/']);
    expect(outsideDataIgnoreLines(defaultConfig(), ROOT)).toEqual([]);
  });

  it('writes the project .gitignore block once and leaves other lines alone', async () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
    expect(await writeRootGitignore(dir, ['/secrets/state.json'])).toBe(true);
    expect(await writeRootGitignore(dir, ['/secrets/state.json'])).toBe(false);
    const text = readFileSync(path.join(dir, '.gitignore'), 'utf8');
    expect(text).toContain('node_modules/');
    expect(text).toContain('/secrets/state.json');
    expect(await writeRootGitignore(dir, [])).toBe(false);
  });
});
describe('runSpecFromConfig', () => {
  const base = defaultConfig().run;
  it('gives nothing for the default config (mode url with no url), so a new brief is valid', () => {
    expect(runSpecFromConfig(base)).toBeUndefined();
    expect(() => parseBrief({ text: 'x', source: { type: 'none', value: '' }, ...(runSpecFromConfig(base) ? { run: runSpecFromConfig(base) } : {}) })).not.toThrow();
  });
  it('keeps a mode only when the field it needs is set', () => {
    expect(runSpecFromConfig({ ...base, mode: 'url', url: 'http://localhost:3000' })).toEqual({ mode: 'url', url: 'http://localhost:3000', timeoutSeconds: 60 });
    expect(runSpecFromConfig({ ...base, mode: 'task' })).toBeUndefined();
    expect(runSpecFromConfig({ ...base, mode: 'task', task: 'npm: dev', readyWhen: 'http://localhost:3000/health' })).toEqual({ mode: 'task', task: 'npm: dev', readyWhen: 'http://localhost:3000/health', timeoutSeconds: 60 });
    expect(runSpecFromConfig({ ...base, mode: 'launch', launch: 'Run web' })?.mode).toBe('launch');
    expect(parseBrief({ text: 'x', source: { type: 'none', value: '' }, run: runSpecFromConfig({ ...base, mode: 'url', url: 'http://localhost:1' }) }).run?.url).toBe('http://localhost:1');
  });
});
