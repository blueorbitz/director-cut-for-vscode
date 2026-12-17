import { describe, expect, it } from 'vitest';
import { JOB_STATUSES, SCENE_STATUSES, type Actor } from '../../src/core/schemas';
import {
  assertTransition,
  can,
  canScene,
  GATES,
  SCENE_GATES,
  SCENE_TRANSITIONS,
  TRANSITIONS,
  TransitionError
} from '../../src/core/statusMachine';

const ACTORS: Actor[] = ['ui', 'agent', 'orchestrator'];

describe('job status machine', () => {
  it('has no duplicate or self transitions and only known statuses', () => {
    const seen = new Set<string>();
    for (const t of TRANSITIONS) {
      expect(t.from).not.toBe(t.to);
      expect(JOB_STATUSES).toContain(t.from);
      expect(JOB_STATUSES).toContain(t.to);
      const key = `${t.from}>${t.to}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it('accepts exactly the listed actors for every row', () => {
    for (const t of TRANSITIONS) {
      for (const a of ACTORS) expect(can(t.from, t.to, a), `${t.from}>${t.to} ${a}`).toBe(t.actors.includes(a));
    }
  });

  it('refuses every transition that is not listed', () => {
    for (const from of JOB_STATUSES) {
      for (const to of JOB_STATUSES) {
        if (TRANSITIONS.some((t) => t.from === from && t.to === to)) continue;
        for (const a of ACTORS) expect(can(from, to, a), `${from}>${to} ${a}`).toBe(false);
      }
    }
  });

  it('keeps every gate away from the agent and the orchestrator', () => {
    expect(GATES.length).toBeGreaterThan(5);
    for (const g of GATES) {
      expect(can(g.from, g.to, 'agent')).toBe(false);
      expect(can(g.from, g.to, 'orchestrator')).toBe(false);
      expect(can(g.from, g.to, 'ui')).toBe(true);
    }
  });

  it('confirm, final cut, pause, resume, cancel and URL allow are gates', () => {
    const names = new Set(GATES.map((g) => g.gate));
    for (const n of ['confirm storyboard', 'make final cut', 'pause', 'resume', 'cancel', 'allow third-party URL']) {
      expect(names.has(n), n).toBe(true);
    }
  });

  it('lets the agent do exactly one thing: finish understanding', () => {
    const agentRows = TRANSITIONS.filter((t) => t.actors.includes('agent'));
    expect(agentRows.map((t) => `${t.from}>${t.to}`)).toEqual(['understanding>storyboard_review']);
  });

  it('assertTransition throws a helpful error', () => {
    expect(() => assertTransition('storyboard_review', 'building', 'agent')).toThrow(TransitionError);
    expect(() => assertTransition('storyboard_review', 'building', 'agent')).toThrow(/Only the user/);
    expect(() => assertTransition('draft', 'done', 'ui')).toThrow(/cannot go/);
    expect(() => assertTransition('storyboard_review', 'building', 'ui')).not.toThrow();
  });
});

describe('scene status machine', () => {
  it('only the user can accept a scene', () => {
    expect(canScene('ready', 'accepted', 'ui')).toBe(true);
    expect(canScene('ready', 'accepted', 'agent')).toBe(false);
    expect(canScene('ready', 'accepted', 'orchestrator')).toBe(false);
    expect(SCENE_GATES.map((g) => g.gate)).toContain('accept scene');
  });

  it('the agent cannot change scene status at all', () => {
    for (const from of SCENE_STATUSES) for (const to of SCENE_STATUSES) expect(canScene(from, to, 'agent')).toBe(false);
  });

  it('refuses unlisted scene transitions', () => {
    for (const from of SCENE_STATUSES) {
      for (const to of SCENE_STATUSES) {
        if (SCENE_TRANSITIONS.some((t) => t.from === from && t.to === to)) continue;
        for (const a of ACTORS) expect(canScene(from, to, a)).toBe(false);
      }
    }
  });
});
