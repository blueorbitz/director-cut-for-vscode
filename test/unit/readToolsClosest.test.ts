import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { closestExisting, listFilesTool, readFileTool } from '../../src/agent/tools/readTools';
import type { ToolEnv } from '../../src/agent/tools/env';
import type { ToolContext } from '../../src/agent/toolRegistry';
import { makeTempDir } from '../helpers/tmp';

async function setup() {
  const root = makeTempDir('dc-closest-');
  const auth = path.join(root, '.director-cut', 'auth');
  await fsp.mkdir(path.join(root, 'webview', 'src', 'components'), { recursive: true });
  await fsp.mkdir(path.join(root, 'src', 'ui'), { recursive: true });
  await fsp.mkdir(auth, { recursive: true });
  await fsp.mkdir(path.join(root, 'node_modules', 'jobs'), { recursive: true });
  for (const f of ['jobView.tsx', 'jobList.tsx', 'App.tsx', 'jobView.test.tsx']) await fsp.writeFile(path.join(root, 'webview', 'src', f), 'x');
  await fsp.writeFile(path.join(root, 'webview', 'src', '.env.local'), 'K=1');
  await fsp.writeFile(path.join(root, 'webview', 'src', 'jobSecret.tsx'), 'x');
  await fsp.writeFile(path.join(auth, 'jobs.json'), '{}');
  const env = { workspaceRoot: root, denyDirs: [auth] } as unknown as ToolEnv;
  const ctx = { actor: 'agent', role: 'scene-builder', jobId: 'j', signal: new AbortController().signal } as ToolContext;
  return { root, env, ctx };
}

describe('missing path hints', () => {
  it('read_file lists the closest siblings of a path that does not exist', async () => {
    const t = await setup();
    const err = await readFileTool(t.env).handler({ path: 'webview/src/jobView.ts' }, t.ctx).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    const msg = (err as Error).message;
    expect(msg).toContain('path: webview/src/jobView.ts does not exist.');
    expect(msg).toContain('webview/src/jobView.tsx');
    expect(msg).toContain('webview/src/jobView.test.tsx');
    expect(msg).not.toContain('.env');
    expect(msg).not.toContain('jobSecret');
  });

  it('gives at most 5 names', async () => {
    const t = await setup();
    for (let i = 0; i < 9; i++) await fsp.writeFile(path.join(t.root, 'webview', 'src', `jobView${i}.tsx`), 'x');
    const text = await closestExisting(t.env, path.join(t.root, 'webview', 'src', 'jobView.ts'));
    expect(text.split(', ')).toHaveLength(5);
  });

  it('a missing folder in the middle points at the nearest folder that exists', async () => {
    const t = await setup();
    const err = (await listFilesTool(t.env).handler({ path: 'webview/src/ui/deep' }, t.ctx).catch((e: Error) => e)) as Error;
    expect(err.message).toContain('does not exist.');
    expect(err.message).toContain('"ui" is missing');
    expect(err.message).toContain('webview/src/components/');
  });

  it('never shows deny folders, build output or secrets', async () => {
    const t = await setup();
    const rootText = await closestExisting(t.env, path.join(t.root, 'jobs'));
    expect(rootText).not.toContain('node_modules');
    expect(rootText).not.toContain('.director-cut');
    const text = await closestExisting(t.env, path.join(t.root, '.director-cut', 'auth', 'jobs.js'));
    expect(text).not.toContain('jobs.json');
  });

  it('still refuses paths outside the workspace without hints', async () => {
    const t = await setup();
    const err = (await readFileTool(t.env).handler({ path: '../outside.txt' }, t.ctx).catch((e: Error) => e)) as Error;
    expect(err.message).not.toContain('Closest');
    expect(err.message).toMatch(/outside|resolve|escape|inside/i);
  });
});
