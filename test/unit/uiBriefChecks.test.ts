// R3.4 (questions when the brief has no subject or source) and R3.5 (real look without a way to run the app).
import { describe, expect, it } from 'vitest';
import type { Brief } from '../../src/core/schemas';
import {
  applySubjectAnswers,
  askSubjectQuestions,
  hasRunTarget,
  lacksSubject,
  needsRunChoice,
  resolveRunSettings,
  validAppUrl,
  type RunChoice,
  type SubjectQuestion
} from '../../src/ui/briefChecks';
import { guardService } from '../../src/ui/serviceGuard';
import { FakeJobService } from '../helpers/fakeJobService';
import { makeBrief } from '../helpers/fixtures';

const log = { debug() {}, info() {}, warn() {}, error() {} };
const real = (over: Partial<Brief> = {}): Brief => ({ ...makeBrief(), look: 'real', source: { type: 'folder', value: '.' }, ...over });

describe('R3.4 subject questions', () => {
  it('detects a brief with neither text nor source', () => {
    expect(lacksSubject({ text: '  ', source: { type: 'none', value: '' } })).toBe(true);
    expect(lacksSubject({ text: 'x', source: { type: 'none', value: '' } })).toBe(false);
    expect(lacksSubject({ text: '', source: { type: 'folder', value: '.' } })).toBe(false);
  });

  it('asks at most three questions and folds the answers into the brief', async () => {
    const asked: string[] = [];
    const answers = await askSubjectQuestions(async (q: SubjectQuestion) => {
      asked.push(q.prompt);
      return ['Show the login flow', 'new hires', 'sign in alone'][q.step - 1];
    });
    expect(asked).toHaveLength(3);
    expect(answers).toEqual({ text: 'Show the login flow', audience: 'new hires', takeaway: 'sign in alone' });
    const brief = applySubjectAnswers(makeBrief({ text: '' }), answers!);
    expect(brief.text).toBe('Show the login flow\n\nViewers should remember or do: sign in alone');
    expect(brief.audience).toBe('new hires');
  });

  it('cancels when the first question is dismissed, and skips the rest when a later one is dismissed', async () => {
    expect(await askSubjectQuestions(async () => undefined)).toBeUndefined();
    expect(await askSubjectQuestions(async () => '   ')).toBeUndefined();
    const asked: number[] = [];
    const out = await askSubjectQuestions(async (q) => {
      asked.push(q.step);
      return q.step === 1 ? 'Show the app' : undefined;
    });
    expect(out).toEqual({ text: 'Show the app' });
    expect(asked).toEqual([1, 2]);
    expect(applySubjectAnswers(makeBrief({ text: '', audience: 'devs' }), out!).audience).toBe('devs');
  });
});

describe('R3.5 real look without run settings', () => {
  it('knows when a run target exists', () => {
    expect(hasRunTarget(undefined)).toBe(false);
    expect(hasRunTarget({ mode: 'url' })).toBe(false);
    expect(hasRunTarget({ mode: 'url', url: 'http://localhost:3000' })).toBe(true);
    expect(hasRunTarget({ mode: 'task', task: '' })).toBe(false);
    expect(hasRunTarget({ mode: 'task', task: 'dev' })).toBe(true);
    expect(hasRunTarget({ mode: 'launch', launch: 'Run web' })).toBe(true);
  });

  it('only a real look with a non-URL source and no target needs a choice', () => {
    expect(needsRunChoice(real({ run: { mode: 'url' } }))).toBe(true);
    expect(needsRunChoice(real())).toBe(true);
    expect(needsRunChoice(real({ look: 'faux' }))).toBe(false);
    expect(needsRunChoice(real({ look: 'auto' }))).toBe(false);
    expect(needsRunChoice(real({ source: { type: 'url', value: 'https://example.com' } }))).toBe(false);
    expect(needsRunChoice(real({ run: { mode: 'task', task: 'dev' } }))).toBe(false);
  });

  it('does not ask when nothing is missing', async () => {
    const brief = real({ run: { mode: 'url', url: 'http://localhost:3000' } });
    let asked = 0;
    expect(
      await resolveRunSettings(brief, async () => {
        asked++;
        return undefined;
      })
    ).toBe(brief);
    expect(asked).toBe(0);
  });

  it('switches to staged, or adds the URL, only when the user says so, and stops on cancel or edit', async () => {
    const brief = real();
    const pick = (c: RunChoice | undefined) => resolveRunSettings(brief, async () => c);
    expect((await pick({ kind: 'staged' }))?.look).toBe('faux');
    expect((await pick({ kind: 'url', url: 'http://localhost:5173/' }))?.run).toEqual({ mode: 'url', url: 'http://localhost:5173/' });
    expect((await pick({ kind: 'url', url: 'http://localhost:5173/' }))?.look).toBe('real');
    expect(await pick(undefined)).toBeUndefined();
    expect(await pick({ kind: 'edit' })).toBeUndefined();
    expect(brief.look).toBe('real');
  });

  it('accepts only http and https URLs', () => {
    expect(validAppUrl('http://localhost:3000')).toBe('http://localhost:3000/');
    expect(validAppUrl('file:///etc/passwd')).toBeUndefined();
    expect(validAppUrl('javascript:alert(1)')).toBeUndefined();
    expect(validAppUrl('nope')).toBeUndefined();
  });
});

describe('R3.5 at Start (service guard)', () => {
  function setup(resolve: (b: Brief) => Promise<Brief | undefined>, brief: Brief) {
    const fake = new FakeJobService();
    fake.addJob({ id: 'j1', status: 'draft', brief });
    const guarded = guardService(fake, { isTrusted: () => true, setup: () => undefined, resolveRun: resolve, log });
    return { fake, guarded };
  }

  it('saves the chosen brief, then starts', async () => {
    const { fake, guarded } = setup((b) => Promise.resolve({ ...b, look: 'faux' }), real());
    await guarded.startUnderstanding('j1');
    const methods = fake.calls.map((c) => c.method);
    expect(methods.indexOf('saveBrief')).toBeGreaterThan(-1);
    expect(methods.indexOf('saveBrief')).toBeLessThan(methods.indexOf('startUnderstanding'));
    expect(fake.jobs.get('j1')?.brief.look).toBe('faux');
  });

  it('keeps the job a draft when the user cancels, and does not ask when a run target exists', async () => {
    const cancelled = setup(() => Promise.resolve(undefined), real());
    await expect(cancelled.guarded.startUnderstanding('j1')).rejects.toThrow(/not started/);
    expect(cancelled.fake.calls.map((c) => c.method)).not.toContain('startUnderstanding');
    let asked = 0;
    const fine = setup(() => {
      asked++;
      return Promise.resolve(undefined);
    }, real({ run: { mode: 'url', url: 'http://localhost:3000' } }));
    await fine.guarded.startUnderstanding('j1');
    expect(asked).toBe(0);
    expect(fine.fake.calls.map((c) => c.method)).toContain('startUnderstanding');
  });
});
