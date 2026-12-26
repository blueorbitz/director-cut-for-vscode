import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { priorStills, projectShots, rankShots } from '../../src/app/sceneVisuals';

let dir = '';
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = '';
});

describe('pictures for a builder that can see', () => {
  it('ranks the file that matches the scene title first', () => {
    expect(rankShots(['a/board.png', 'a/pull-request.png'], 'The pull request page')[0]).toBe('a/pull-request.png');
  });

  it('takes up to three stills of the previous version, spread over its length', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'dc-vis-'));
    await mkdir(path.join(dir, 'check'));
    for (const n of ['1', '2', '3', '4', '5']) await writeFile(path.join(dir, 'check', `f${n}.jpg`), 'x');
    const got = (await priorStills(dir)).map((f) => path.basename(f));
    expect(got).toEqual(['f1.jpg', 'f3.jpg', 'f5.jpg']);
    expect(await priorStills(path.join(dir, 'none'))).toEqual([]);
  });

  it('finds project screenshots in docs/demo, skips big and non-image files', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'dc-vis-'));
    await mkdir(path.join(dir, 'docs', 'demo'), { recursive: true });
    await writeFile(path.join(dir, 'docs', 'demo', 'jira-board.png'), 'x');
    await writeFile(path.join(dir, 'docs', 'demo', 'notes.txt'), 'x');
    await writeFile(path.join(dir, 'docs', 'demo', 'huge.png'), Buffer.alloc(1_600_000));
    const got = (await projectShots(dir, 'Jira board')).map((f) => path.basename(f));
    expect(got).toEqual(['jira-board.png']);
  });

  it('puts the user reference screenshots before the project ones', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'dc-vis-'));
    await mkdir(path.join(dir, 'docs', 'demo'), { recursive: true });
    await mkdir(path.join(dir, 'ref'));
    await writeFile(path.join(dir, 'docs', 'demo', 'jira-board.png'), 'x');
    await writeFile(path.join(dir, 'ref', 'my-shot.png'), 'x');
    const got = (await projectShots(dir, 'Jira board', 3, [path.join(dir, 'ref')])).map((f) => path.basename(f));
    expect(got).toEqual(['my-shot.png', 'jira-board.png']);
  });
});
