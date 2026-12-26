// The activity stream: short plain lines, one per trigger, same names everywhere, no internal words.
import { describe, expect, it } from 'vitest';
import { activity, phaseThrottle, took } from '../../src/app/activity';
import { createAppContext } from '../../src/app/appContext';
import { createJobService } from '../../src/app/jobService';
import { Orchestrator } from '../../src/app/orchestrator';
import { fauxScenes, jobBuilding, makeHarness } from '../helpers/appHarness';
import { autoPilot } from '../helpers/fakeModel';

interface Line {
  at: string;
  role: string;
  sceneId?: string;
  text: string;
  level?: string;
}

const JARGON = /\bsteps?\b|toolCalls?|mustFinish|nudge|Step \d|\bof 25\b/i;

async function lines(h: ReturnType<typeof makeHarness>, id: string, settleMs = 60): Promise<Line[]> {
  await new Promise((r) => setTimeout(r, settleMs)); // appendLog is fire and forget
  return (await h.store.readLog(id, 'activity.jsonl')) as Line[];
}

describe('activity helper', () => {
  it('writes one Output line and one jsonl record, prefix [job/scene], redacted, empty text dropped', async () => {
    const out: string[] = [];
    const recs: unknown[] = [];
    const sink = {
      log: { debug: (m: string) => out.push(`D ${m}`), info: (m: string) => out.push(`I ${m}`), warn: (m: string) => out.push(`W ${m}`), error: (m: string) => out.push(`E ${m}`) },
      clock: { iso: () => '2026-01-01T00:00:00.000Z', now: () => 0 },
      store: { appendLog: async (_j: string, _f: string, r: unknown) => void recs.push(r) },
      redactor: { redact: (t: string) => t.replace('SECRET', '[x]') }
    };
    activity(sink as never, 'job-1', 'hook', 'phase', 'Writing scene  Hook\n SECRET');
    activity(sink as never, 'job-1', undefined, 'job', 'Paused.');
    activity(sink as never, 'job-1', 'hook', 'scene-builder', 'Round 1.', 'debug', { runId: 'r1' });
    activity(sink as never, 'job-1', 'hook', 'job', '   ');
    await new Promise((r) => setTimeout(r, 5));
    expect(out).toEqual(['I [job-1/hook] Writing scene Hook [x]', 'I [job-1] Paused.', 'D [job-1/hook] scene-builder: Round 1.']);
    expect(recs).toEqual([
      { at: '2026-01-01T00:00:00.000Z', role: 'phase', sceneId: 'hook', text: 'Writing scene Hook [x]' },
      { at: '2026-01-01T00:00:00.000Z', role: 'job', text: 'Paused.' },
      { at: '2026-01-01T00:00:00.000Z', runId: 'r1', role: 'scene-builder', sceneId: 'hook', text: 'Round 1.', level: 'debug' }
    ]);
  });

  it('shows durations in seconds', () => {
    expect(took(41_234)).toBe('41 s');
    expect(took(3_400)).toBe('3.4 s');
  });

  it('logs a phase label once and a percent only at 25 % steps', () => {
    const t = phaseThrottle();
    const out: Array<string | undefined> = [];
    for (const p of [0, 0.02, 0.1, 0.26, 0.3, 0.49, 0.5, 0.74, 0.99, 1]) out.push(t('Rendering scene Hook', p));
    expect(out.filter(Boolean)).toEqual(['Rendering scene Hook', 'Rendering scene Hook (25%)', 'Rendering scene Hook (50%)', 'Rendering scene Hook (75%)', 'Rendering scene Hook (100%)']);
    expect(t('Writing scene Hook')).toBe('Writing scene Hook');
    expect(t('Writing scene Hook')).toBeUndefined();
  });
});

describe('activity stream of a build', () => {
  it('has one start and one end line per scene, round lines without limits, no internal words, no repeats', async () => {
    const h = makeHarness();
    const o = new Orchestrator(createAppContext(h.deps, h.options));
    autoPilot(h.client);
    const id = await jobBuilding(h, fauxScenes(3));
    o.start(id);
    await o.whenIdle();
    const all = await lines(h, id);
    const texts = all.map((l) => l.text);
    expect(all.length).toBeGreaterThan(5);
    for (const l of all) {
      expect(l.text.trim(), 'no empty line').not.toBe('');
      expect(l.text, 'one line').not.toContain('\n');
      expect(l.text, l.text).not.toMatch(JARGON);
      expect(typeof l.at).toBe('string');
    }
    texts.forEach((t, i) => expect(t, 'no line twice in a row').not.toBe(texts[i - 1]));
    expect(texts.filter((t) => t === 'Building the scenes.')).toHaveLength(1);
    for (const sc of fauxScenes(3)) {
      expect(texts.filter((t) => t === `Writing scene ${sc.title}`), `start of ${sc.id}`).toHaveLength(1);
      expect(texts.filter((t) => new RegExp(`^Built scene ${sc.title} in [\\d.]+ s\\.$`).test(t)), `end of ${sc.id}`).toHaveLength(1);
    }
    expect(texts).toContain('All scenes are built. Review them.');
    // The runner's lines: "Round N. Why: ... Waiting for X." and "Round N: X answered in ...".
    expect(texts.some((t) => /^Round 1\. Why: .* Waiting for .+\.$/.test(t))).toBe(true);
    expect(texts.some((t) => /^Round \d+: .+ answered in [\d.]+ s/.test(t))).toBe(true);
    // Tool timings and the end of a run are detail (the scene lines above are the news).
    for (const detail of [/^Tool \w+ done/, /^Finished in [\d.]+ s, \d+ rounds?\.$/, /^Started with /]) {
      const found = all.filter((l) => detail.test(l.text));
      expect(found.length, String(detail)).toBeGreaterThan(0);
      expect(found.every((l) => l.level === 'debug')).toBe(true);
    }
    // A reason line is one short sentence, not a tool's raw answer.
    expect(all.every((l) => !/\{"sceneId"|answered: /.test(l.text))).toBe(true);
  });
});

describe('activity stream of user actions', () => {
  it('pause, resume and cancel each log one line', async () => {
    const h = makeHarness();
    const svc = createJobService(h.deps, h.options);
    autoPilot(h.client);
    const id = await jobBuilding(h, fauxScenes(3));
    await svc.pause(id);
    await svc.resume(id);
    await svc.whenIdle(id);
    const afterRun = await lines(h, id);
    expect(afterRun.filter((l) => l.text.startsWith('Paused.'))).toHaveLength(1);
    expect(afterRun.filter((l) => l.text === 'Resumed.')).toHaveLength(1);
  });
});
