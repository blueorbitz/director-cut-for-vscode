import { describe, expect, it } from 'vitest';
import { childrenOf, jobContext, versionFile, type TreeNode } from '../../src/ui/jobsTreeModel';
import { FakeJobService } from '../helpers/fakeJobService';

async function data(fake: FakeJobService) {
  return fake.listJobs();
}

describe('jobs tree model', () => {
  it('lists jobs newest first with status text and icon', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'a', status: 'building' });
    fake.addJob({ id: 'b', status: 'done' });
    const roots = childrenOf(await data(fake));
    expect(roots.map((n) => n.jobId)).toEqual(['a', 'b']);
    expect(roots[0]?.icon).toBe('sync~spin');
    expect(roots[0]?.description).toBe('Building scenes');
    expect(roots[1]?.icon).toBe('pass');
    expect(roots.every((n) => n.collapsible === 'collapsed')).toBe(true);
  });

  it('shows invalid jobs as non-expandable warnings', async () => {
    const fake = new FakeJobService();
    fake.invalid = [{ id: 'broken', error: 'bad state.json' }];
    const roots = childrenOf(await data(fake));
    expect(roots[0]).toMatchObject({ kind: 'invalid', icon: 'warning', collapsible: 'none', tooltip: 'bad state.json' });
  });

  it('builds Storyboard, Scenes, Output, History under a job, lazily', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'a' });
    const d = await data(fake);
    const job = childrenOf(d)[0] as TreeNode;
    const steps = childrenOf(d, job);
    expect(steps.map((s) => s.label)).toEqual(['Storyboard', 'Scenes', 'Output', 'History']);
    const scenes = childrenOf(d, steps[1]);
    expect(scenes).toHaveLength(3);
    expect(scenes[0]).toMatchObject({ kind: 'scene', icon: 'eye', sceneId: 's1' });
    expect(scenes[1]?.icon).toBe('circle-outline');
    expect(childrenOf(d, scenes[0])).toEqual([]);
  });

  it('lists storyboard versions newest first under History', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'a', storyboardVersion: 3 });
    const d = await data(fake);
    const history = childrenOf(d, childrenOf(d)[0])[3] as TreeNode;
    const versions = childrenOf(d, history);
    expect(versions.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(versions[0]?.description).toBe('current');
    expect(versions[1]?.command?.id).toBe('directorsCut.openStoryboardVersion');
    expect(versionFile('/j/a', 2)).toMatch(/storyboard\.versions[\\/]2\.json$/);
  });

  it('flags actions in the context value', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'run', status: 'building' });
    fake.addJob({ id: 'paused', status: 'paused' });
    fake.addJob({ id: 'int', status: 'building', interrupted: true });
    fake.addJob({ id: 'done', status: 'done' });
    const { jobs } = await data(fake);
    const ctx = (id: string) => jobContext(jobs.find((j) => j.id === id)!).split(' ');
    expect(ctx('run')).toEqual(expect.arrayContaining(['canPause', 'canCancel', 'live']));
    expect(ctx('run')).not.toContain('canResume');
    expect(ctx('paused')).toEqual(expect.arrayContaining(['canResume', 'canCancel']));
    expect(ctx('int')).toEqual(expect.arrayContaining(['canResume', 'interrupted']));
    expect(ctx('int')).not.toContain('canPause');
    expect(ctx('done')).toEqual(expect.arrayContaining(['hasOutput']));
    expect(ctx('done')).not.toContain('canCancel');
  });

  it('marks interrupted jobs with a warning icon and a resume hint', async () => {
    const fake = new FakeJobService();
    fake.addJob({ id: 'int', status: 'building', interrupted: true });
    const node = childrenOf(await data(fake))[0];
    expect(node).toMatchObject({ icon: 'warning' });
    expect(node?.description).toContain('Resume');
  });
});
