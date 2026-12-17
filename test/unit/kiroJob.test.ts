// C-5: a job folder made by the Kiro Crew app (state.json v2 with job_id, brief{brief,source,options}, narration_idea scenes)
// loads in this extension. The fixture test/fixtures/kiro/job is trimmed from a real Kiro job
// (state.json, storyboard.json, requests.json, storyboard.versions/1.json, scenes/<id>/v<n>).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { JobStore } from '../../src/core/jobStore';
import { parseJobState, parseScene } from '../../src/core/schemas';
import { makeTempDir } from '../helpers/tmp';

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'kiro', 'job');

async function copyDir(from: string, to: string): Promise<void> {
  await fsp.mkdir(to, { recursive: true });
  for (const e of await fsp.readdir(from, { withFileTypes: true })) {
    if (e.isDirectory()) await copyDir(path.join(from, e.name), path.join(to, e.name));
    else await fsp.copyFile(path.join(from, e.name), path.join(to, e.name));
  }
}

async function storeWithKiroJob() {
  const dataRoot = path.join(makeTempDir(), '.director-cut');
  await copyDir(FIXTURE, path.join(dataRoot, 'jobs', 'kiro-job'));
  return { store: new JobStore({ dataRoot, sessionId: 'A', pidAlive: () => true }), dataRoot };
}

describe('Kiro Crew job folder (C-5)', () => {
  it('is listed as a valid job, not as invalid', async () => {
    const { store } = await storeWithKiroJob();
    const { jobs, invalid } = await store.list();
    expect(invalid).toEqual([]);
    expect(jobs.map((j) => j.id)).toEqual(['kiro-job']);
  });

  it('maps the state: id, status, brief, scenes and the queued request', async () => {
    const { store } = await storeWithKiroJob();
    const s = await store.get('kiro-job');
    expect(s).toMatchObject({
      id: 'kiro-job',
      title: 'Decentralize Workload', // from storyboard.json
      status: 'scenes_review',
      storyboardVersion: 1,
      createdAt: '2026-12-13T07:03:37+00:00',
      updatedAt: '2026-12-13T10:04:24+00:00',
      lastStep: 'brief'
    });
    expect(s.brief).toMatchObject({
      text: 'Demo video of the app for the hackathon submission.',
      source: { type: 'folder', value: 'C:\\work\\decentralize-workload' },
      look: 'faux',
      lengthSeconds: 600,
      audience: 'Hackathon Judge',
      tone: 'calm',
      brand: { name: 'Acme', color: '#112233', logo: '' },
      run: { mode: 'url', url: 'http://localhost:3000' }
    });
    expect(s.scenes).toEqual({
      s1: { status: 'accepted', version: 1, acceptedVersion: 1 },
      s2: { status: 'ready', version: 2 },
      s3: { status: 'failed', version: 0, error: 'type check failed' }
    });
    expect(s.requests).toEqual([{ id: 'r3', type: 'feedback', sceneId: 's2', text: 'Zoom in on the button', storyboardVersion: 1, at: '2026-12-13T10:04:24+00:00' }]);
    expect(s.counters.request).toBe(3);
    expect(s.thirdPartyOk).toEqual([]);
  });

  it('reads the storyboard and its versions: narration_idea becomes narration, steps keep their meaning', async () => {
    const { store } = await storeWithKiroJob();
    const sb = await store.getStoryboard('kiro-job');
    expect(sb?.version).toBe(1);
    expect(sb?.scenes.map((x) => x.id)).toEqual(['s1', 's2', 's3']);
    expect(sb?.scenes[0]).toMatchObject({ title: 'Title and pitch', kind: 'faux', seconds: 15, narration: 'Decentralize Workload turns Jira into the queue for a fleet of AI coding workers.', notes: 'Name the product and the one-line idea' });
    expect(sb?.scenes[1]?.steps).toEqual([
      { action: 'goto', url: 'http://localhost:3000/board' },
      { action: 'click', selector: '#claim' },
      { action: 'type', selector: '#note', text: 'picked up' },
      { action: 'scroll', y: 400 },
      { action: 'wait', ms: 800 }
    ]);
    expect(sb?.scenes[1]?.url).toBe('http://localhost:3000/board');
    expect(await store.getStoryboard('kiro-job', 1)).toEqual(sb);
    expect((await store.listStoryboards('kiro-job')).map((m) => m.version)).toEqual([1]);
  });

  it('finds the scene folders of the Kiro layout (scenes/<id>/v<n>)', async () => {
    const { store } = await storeWithKiroJob();
    expect(await store.latestSceneVersionOnDisk('kiro-job', 's2')).toBe(2);
    await fsp.access(path.join(store.sceneDir('kiro-job', 's1', 1), 'Scene.tsx'));
  });

  it('keeps the Kiro state.json as state.kiro.json when it first writes the job, and the job still loads', async () => {
    const { store } = await storeWithKiroJob();
    const original = await fsp.readFile(store.statePath('kiro-job'), 'utf8');
    await store.acquireOwner('kiro-job');
    const backup = path.join(store.jobDir('kiro-job'), 'state.kiro.json');
    expect(await fsp.readFile(backup, 'utf8')).toBe(original);
    const again = await store.get('kiro-job');
    expect(again.id).toBe('kiro-job');
    expect(again.requests).toHaveLength(1);
    // a second write does not replace the backup
    await store.releaseOwner('kiro-job');
    expect(await fsp.readFile(backup, 'utf8')).toBe(original);
  });

  it('accepts an extension-format job unchanged and maps legacy Kiro statuses', () => {
    const base = JSON.parse(JSON.stringify({ job_id: 'old', status: 'awaiting_approval', brief: { brief: 'x', source: { type: 'none', value: '' }, options: {} }, scenes: { a: { status: 'narrated', version: 1 }, b: { status: 'done', version: 1 } } }));
    const s = parseJobState(base);
    expect(s.status).toBe('storyboard_review');
    expect(s.scenes).toEqual({ a: { status: 'pending', version: 1 }, b: { status: 'ready', version: 1 } });
    expect(parseJobState({ ...s, id: s.id }).id).toBe('old');
  });

  it('a Kiro scene with a sub-second duration and a goal only still parses', () => {
    const sc = parseScene({ id: 'x1', goal: 'Show it', kind: 'faux', duration: 0.5, narration_idea: 'Hi', steps: [] }, 'scene');
    expect(sc).toMatchObject({ id: 'x1', title: 'Show it', seconds: 1, narration: 'Hi' });
  });

  it('the first Kiro format (input instead of brief) still opens', () => {
    const s = parseJobState({ job_id: 'v1', status: 'created', input: { mode: 'record', url: 'http://localhost:3000', guidance: { features: ['Login', 'Checkout'], audience: 'devs' } } });
    expect(s.brief).toMatchObject({ source: { type: 'url', value: 'http://localhost:3000' }, audience: 'devs' });
    expect(s.brief.text).toContain('Checkout');
    expect(s.status).toBe('draft');
  });
});
