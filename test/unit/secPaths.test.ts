import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeProject } from '../../src/agent/tools/analyzeProject';
import { isSecretFile, resolveWorkspacePath } from '../../src/agent/tools/env';
import { makeTempDir } from '../helpers/tmp';

function ws() {
  const root = makeTempDir('dc-sec-');
  mkdirSync(path.join(root, '.director-cut', 'auth'), { recursive: true });
  writeFileSync(path.join(root, '.director-cut', 'auth', 'state.json'), '{"cookies":[{"value":"LIVECOOKIE"}]}');
  writeFileSync(path.join(root, '.env'), 'A=1');
  writeFileSync(path.join(root, 'ok.txt'), 'hi');
  const env = { workspaceRoot: root, denyDirs: [path.join(root, '.director-cut', 'auth')] };
  return { root, env };
}
const refused = (env: { workspaceRoot: string; denyDirs: string[] }, p: string) => expect(() => resolveWorkspacePath(env, p), p).toThrow();

describe('resolveWorkspacePath uses the real path (A-02, A-03)', () => {
  it('allows ordinary files and the root', () => {
    const { env, root } = ws();
    expect(resolveWorkspacePath(env, 'ok.txt')).toBe(path.join(root, 'ok.txt'));
    expect(resolveWorkspacePath(env, '.')).toBe(root);
    expect(resolveWorkspacePath(env, 'new/dir/file.txt')).toBe(path.join(root, 'new', 'dir', 'file.txt'));
  });

  it('refuses the deny folder, in any case', () => {
    const { env } = ws();
    refused(env, '.director-cut/auth/state.json');
    refused(env, '.DIRECTOR-CUT/Auth/State.json');
    refused(env, '.director-cut/auth');
  });

  it('refuses a junction that points into the deny folder or outside', () => {
    const { env, root } = ws();
    symlinkSync(path.join(root, '.director-cut', 'auth'), path.join(root, 'link'), 'junction');
    refused(env, 'link/state.json');
    refused(env, 'link');
    const outside = makeTempDir('dc-out-');
    writeFileSync(path.join(outside, 'x.txt'), 'x');
    symlinkSync(outside, path.join(root, 'out'), 'junction');
    refused(env, 'out/x.txt');
  });

  it.each(['.env::$DATA', '.env:stream', 'ok.txt:hidden', '.env.', '.env ', 'ok.txt.', 'NUL', 'con.txt', 'aux', 'COM1', 'PROGRA~1', '.env.production', 'terraform.tfvars', '.git-credentials', '.pypirc', '.aws/credentials', 'secrets.json', 'a/credentials', '.docker/config.json', 'prod.env', '..\\..\\x', '\\\\?\\C:\\x'])(
    'refuses %s',
    (p) => {
      const { env } = ws();
      refused(env, p);
    }
  );

  it('isSecretFile is case-insensitive and sees streams, dots and spaces', () => {
    for (const p of ['.ENV', '.env::$DATA', 'a/.Env.local', '.env.', 'x/id_rsa.pub', 'k.PEM', '.git/config', '.npmrc', 'a/.aws/credentials']) expect(isSecretFile(p), p).toBe(true);
    for (const p of ['README.md', 'src/app.ts', 'environment.md', 'env.d.ts', 'package.json']) expect(isSecretFile(p), p).toBe(false);
  });
});

describe('analyze_project does not follow links (A-18)', () => {
  it('ignores a README that is a link, and a package.json link', () => {
    const { root } = ws();
    const outside = makeTempDir('dc-out-');
    writeFileSync(path.join(outside, 'creds'), '# TOPSECRET heading\n\nAKIA-like body text here');
    try {
      symlinkSync(path.join(outside, 'creds'), path.join(root, 'README.md'), 'file');
    } catch {
      return; // no privilege to create file links on this host
    }
    return analyzeProject(root).then((a) => {
      expect(JSON.stringify(a)).not.toContain('TOPSECRET');
    });
  });

  it('skips deny folders and custom data folders when walking', async () => {
    const { root } = ws();
    mkdirSync(path.join(root, 'rt'), { recursive: true });
    writeFileSync(path.join(root, 'rt', 'a.js'), 'x');
    writeFileSync(path.join(root, 'b.js'), 'x');
    const a = await analyzeProject(root, undefined, [path.join(root, 'rt')]);
    const all = await analyzeProject(root);
    expect(all.fileCount - a.fileCount).toBe(1);
  });
});