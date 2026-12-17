// FIXAPP area A, storyboard editor: D-5 (job id from the path, no service needed) and D-3 (a saved draft must not hide later
// changes such as Undo). The real-VS-Code part is in test/integration/suite/05_storyboard_sync.test.cjs.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { initialState, reduce, toEditScenes, type AppState } from '../../webview/src/model';
import { jobIdFromStoryboardPath } from '../../src/ui/storyboardPaths';
import { makeJob } from '../webview/fixtures';

describe('D-5 jobIdFromStoryboardPath', () => {
  const data = path.join('C:', 'ws', '.director-cut');
  it('finds the job of jobs/<id>/storyboard.json without a service', () => {
    expect(jobIdFromStoryboardPath(path.join(data, 'jobs', 'my-video', 'storyboard.json'))).toBe('my-video');
    expect(jobIdFromStoryboardPath(path.join('/home/u/ws/.director-cut/jobs/job-1/storyboard.json'))).toBe('job-1');
  });

  it('refuses other files: the output copy, other names, other folders, bad ids', () => {
    expect(jobIdFromStoryboardPath(path.join(data, 'jobs', 'my-video', 'out', 'storyboard.json'))).toBeUndefined();
    expect(jobIdFromStoryboardPath(path.join(data, 'jobs', 'my-video', 'state.json'))).toBeUndefined();
    expect(jobIdFromStoryboardPath(path.join(data, 'other', 'my-video', 'storyboard.json'))).toBeUndefined();
    expect(jobIdFromStoryboardPath(path.join(data, 'jobs', '..', 'storyboard.json'))).toBeUndefined();
    expect(jobIdFromStoryboardPath(path.join(data, 'jobs', 'bad id!', 'storyboard.json'))).toBeUndefined();
  });
});

describe('D-3 a saved draft does not stay on screen after the document changes', () => {
  const job = makeJob();
  const maybe = job.storyboard;
  if (!maybe) throw new Error('fixture has no storyboard');
  const sb = maybe;

  function withDraftSaving(title: string): AppState {
    let s = initialState(job);
    const scenes = toEditScenes(sb.scenes).map((x, i) => (i === 0 ? { ...x, title } : x));
    s = reduce(s, { t: 'ui/draftEdit', scenes, base: sb.version });
    return reduce(s, { t: 'ui/draftSaving' });
  }

  it('clears the draft when the host state shows the saved scenes at the same version (storyboard editor), so a later Undo shows', () => {
    let s = withDraftSaving('New');
    const saved = { ...job, storyboard: { ...sb, scenes: sb.scenes.map((x, i) => (i === 0 ? { ...x, title: 'New' } : x)) } };
    s = reduce(s, { t: 'state', job: saved });
    expect(s.draft).toBeNull();
    // Undo in the document: the host sends the old scenes. The form follows the host.
    s = reduce(s, { t: 'state', job });
    expect(s.draft).toBeNull();
    expect(s.job?.storyboard?.scenes[0]?.title).toBe(sb.scenes[0]?.title);
  });

  it('clears the draft when the version moved (the store saved it)', () => {
    let s = withDraftSaving('New');
    s = reduce(s, { t: 'state', job: { ...job, storyboard: { ...sb, version: sb.version + 1 } } });
    expect(s.draft).toBeNull();
  });

  it('keeps the draft while the save has not landed (a progress event with the old scenes)', () => {
    let s = withDraftSaving('New');
    s = reduce(s, { t: 'state', job });
    expect(s.draft?.saving).toBe(true);
  });
});
