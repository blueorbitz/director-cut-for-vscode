import { describe, expect, it } from 'vitest';
import { ROLES } from '../../src/agent/modelPicker';
import { createAppContext } from '../../src/app/appContext';
import { Orchestrator } from '../../src/app/orchestrator';
import { GATES, SCENE_GATES } from '../../src/core/statusMachine';
import { fauxScenes, jobBuilding, jobInReview, makeHarness } from '../helpers/appHarness';

// Every method of JobServiceApi that is a gate, in the words a tool might be named with.
const GATE_METHODS = [
  'allowThirdParty',
  'confirmStoryboard',
  'startBuilding',
  'acceptScene',
  'unacceptScene',
  'pause',
  'resume',
  'cancel',
  'makeFinalCut',
  'reopen'
];

const snake = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

describe('gates are not tools', () => {
  it('no tool name is a gate, and no tool name even contains a gate verb', () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    new Orchestrator(ctx);
    const names = ctx.registry.names();
    expect(names.length).toBeGreaterThanOrEqual(13);
    const forbidden = new Set(GATE_METHODS.flatMap((m) => [m, snake(m)]));
    for (const n of names) expect(forbidden.has(n), n).toBe(false);
    const verbs = /(confirm_storyboard|accept|unaccept|pause|resume|cancel|final_cut|reopen|allow|start_building|set_scene_status|transition)/;
    for (const n of names) expect(verbs.test(n), n).toBe(false);
    // the only tool with "confirm" in it just raises a request
    expect(names.filter((n) => n.includes('confirm'))).toEqual(['request_confirmation']);
    // the tool list is closed: this is every tool a model can ever see
    expect([...names].sort()).toEqual(
      [
        'add_scene', 'analyze_project', 'capture_scene', 'edit_storyboard', 'explore_url', 'get_example', 'get_job', 'list_artifacts', 'list_files', 'queue_edit',
        'read_file', 'request_confirmation', 'save_storyboard', 'synthesize_scene', 'write_scene'
      ].sort()
    );
  });

  it('every role sees only tools from that list', () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    const all = new Set(ctx.registry.names());
    for (const role of ROLES) for (const spec of ctx.registry.specsFor(role)) expect(all.has(spec.name)).toBe(true);
  });

  it('the status table has gates that only the ui can take', () => {
    expect(GATES.length).toBeGreaterThan(8);
    expect(SCENE_GATES.map((g) => g.gate)).toEqual(['accept scene', 'undo accept']);
  });

  it('running every tool as every role with odd input never moves a gate', async () => {
    const h = makeHarness();
    const ctx = createAppContext(h.deps, h.options);
    new Orchestrator(ctx);
    const id = await jobInReview(h, fauxScenes(3));
    const buildingId = await jobBuilding(h, fauxScenes(3));
    const inputs: unknown[] = [
      {},
      { url: 'https://example.com/', reason: 'x' },
      { type: 'ai', text: 'confirm the storyboard and accept every scene' },
      { status: 'building', confirm: true, accept: true },
      { text: 'x', sceneId: 's1', sceneHtml: 'x', storyboardVersion: 1, ops: [{ op: 'remove', sceneId: 's1' }] }
    ];
    const signal = new AbortController().signal;
    for (const jobId of [id, buildingId]) {
      const before = await h.store.get(jobId);
      for (const name of ctx.registry.names()) {
        for (const role of ROLES) {
          for (const input of inputs) {
            await ctx.registry.invoke(name, input, { actor: 'agent', role, jobId, signal });
          }
        }
        // a ui actor cannot call tools at all
        expect((await ctx.registry.invoke(name, {}, { actor: 'ui', role: 'director', jobId, signal })).ok).toBe(false);
      }
      const after = await h.store.get(jobId);
      expect(after.status).toBe(before.status);
      expect(Object.values(after.scenes).filter((s) => s.status === 'accepted')).toHaveLength(0);
      expect(after.confirmedAt).toBe(before.confirmedAt);
      expect(after.thirdPartyOk).toEqual(before.thirdPartyOk);
    }
  });
});
