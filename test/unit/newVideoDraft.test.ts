// New Video opens the brief form at once: the draft starts with a placeholder title and is named when the brief is saved.
import { describe, expect, it } from 'vitest';
import { createJobService } from '../../src/app/jobService';
import { DRAFT_TITLE } from '../../src/core/schemas';
import { makeHarness } from '../helpers/appHarness';
import { makeBrief } from '../helpers/fixtures';

describe('New Video draft', () => {
  it('is named from the first line of the brief when the brief is saved', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    const id = await svc.createDraft({ title: DRAFT_TITLE, brief: makeBrief({ text: '', source: { type: 'none', value: '' } }) });
    expect((await h.store.get(id)).title).toBe(DRAFT_TITLE);
    await svc.saveBrief(id, makeBrief({ text: 'Show the new checkout\nIt has one page.', source: { type: 'none', value: '' } }));
    expect((await h.store.get(id)).title).toBe('Show the new checkout');
  });

  it('keeps a title the user already has', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    const id = await svc.createDraft({ title: 'My own name', brief: makeBrief({ text: '', source: { type: 'none', value: '' } }) });
    await svc.saveBrief(id, makeBrief({ text: 'Something else', source: { type: 'none', value: '' } }));
    expect((await h.store.get(id)).title).toBe('My own name');
  });

  it('does not rename on an empty brief text', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    const id = await svc.createDraft({ title: DRAFT_TITLE, brief: makeBrief({ text: '', source: { type: 'none', value: '' } }) });
    await svc.saveBrief(id, makeBrief({ text: '   ', source: { type: 'none', value: '' } }));
    expect((await h.store.get(id)).title).toBe(DRAFT_TITLE);
  });
});
