// Seams between the app layer and the UI found during integration: each block is one fix.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import type { JobService } from '../../src/app/jobService';
import type { JobEvent } from '../../src/app/jobServiceApi';
import { autoPilot } from '../helpers/fakeModel';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import type { Harness } from '../helpers/appHarness';

function boot(h: Harness = makeHarness()): { h: Harness; svc: JobService; events: JobEvent[] } {
  const svc = createJobService(h.deps, h.options);
  const events: JobEvent[] = [];
  svc.onDidChange((e) => events.push(e));
  return { h, svc, events };
}

async function readJson(p: string): Promise<unknown> {
  return JSON.parse(await fsp.readFile(p, 'utf8'));
}

describe('scene type diagnostics (R11.5)', () => {
  it('reports the issues of each check, writes typecheck.json into the version and clears after the fix', async () => {
    const t = boot();
    autoPilot(t.h.client);
    t.h.ports.typecheckResults = [[{ file: 'Scene.tsx', line: 3, column: 5, message: 'Type error one' }], []];
    const id = await jobBuilding(t.h, fauxScenes(3));
    const seen: string[][] = [];
    t.svc.onDidChange((e) => {
      if (e.kind === 'typeIssues' && e.sceneId === 's1') void t.svc.getTypeIssues(id, 's1').then((x) => seen.push(x.map((i) => `${path.basename(path.dirname(i.file))}/${path.basename(i.file)}:${i.line}:${i.column} ${i.message}`)));
    });
    await t.svc.startBuilding(id);
    await t.svc.whenIdle(id);
    await new Promise((r) => setTimeout(r, 20));
    expect(t.events.filter((e) => e.kind === 'typeIssues' && e.sceneId === 's1').length).toBeGreaterThanOrEqual(3);
    expect(seen[0]).toEqual(['.building/Scene.tsx:3:5 Type error one']);
    expect(seen.at(-1)).toEqual([]);
    const rec = (await readJson(path.join(t.h.store.sceneDir(id, 's1', 1), 'typecheck.json'))) as { checks: number; issues: unknown[] };
    expect(rec).toEqual({ checks: 2, issues: [] });
    expect(await t.svc.getTypeIssues(id, 's1')).toEqual([]);
  });

  it('keeps a failed build Scene.tsx with its issues, also across a restart, and clears it when a rebuild passes', async () => {
    const h = makeHarness();
    const t = boot(h);
    autoPilot(t.h.client);
    const bad = { file: 'Scene.tsx', line: 2, column: 7, message: "Cannot find name 'x'." };
    t.h.ports.typecheckResults = [[bad], [bad], [bad], [bad]];
    const id = await jobBuilding(t.h, fauxScenes(3));
    await t.svc.startBuilding(id);
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('failed');
    const failedDir = path.join(t.h.store.sceneRoot(id, 's1'), 'failed');
    const issues = await t.svc.getTypeIssues(id, 's1');
    expect(issues).toEqual([{ file: path.join(failedDir, 'Scene.tsx'), line: 2, column: 7, message: "Cannot find name 'x'." }]);
    expect(await fsp.readFile(path.join(failedDir, 'Scene.tsx'), 'utf8')).toContain('export');

    // A new service (VS Code restarted) reads the record from disk.
    const again = createJobService(h.deps, h.options);
    expect(await again.getTypeIssues(id, 's1')).toEqual(issues);
    again.dispose();

    await t.svc.rebuild(id, 's1');
    await t.svc.whenIdle(id);
    expect((await t.h.store.get(id)).scenes.s1?.status).toBe('ready');
    expect(await t.svc.getTypeIssues(id, 's1')).toEqual([]);
    await expect(fsp.stat(failedDir)).rejects.toThrow();
  });

  it('returns no issues for a scene that never ran a check', async () => {
    const t = boot();
    const id = await jobBuilding(t.h, fauxScenes(3));
    expect(await t.svc.getTypeIssues(id, 's2')).toEqual([]);
  });
});
