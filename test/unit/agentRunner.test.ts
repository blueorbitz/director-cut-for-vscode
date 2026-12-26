import { describe, expect, it } from 'vitest';
import { ContextBuilder } from '../../src/agent/contextBuilder';
import { validateInput } from '../../src/agent/jsonSchema';
import { AgentRunner, MAX_STEPS, RESULTS_NOTE, runReport } from '../../src/agent/runner';
import type { RunRow } from '../../src/agent/runner';
import { ToolError, ToolRegistry } from '../../src/agent/toolRegistry';
import type { ToolDef } from '../../src/agent/toolRegistry';
import type { JobStatus } from '../../src/core/schemas';
import { JobStore } from '../../src/core/jobStore';
import { FakeModelClient, call, calls, fail, hang, makeModel, say } from '../helpers/fakeModel';
import { makeBrief } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

const log = { debug() {}, info() {}, warn() {}, error() {} };

function setup(opts: { status?: JobStatus; maxSteps?: number } = {}) {
  const store = new JobStore({ dataRoot: makeTempDir() });
  const client = new FakeModelClient();
  const registry = new ToolRegistry({ jobStatus: async () => opts.status ?? 'understanding', redact: (t) => t.replaceAll('SECRET123', '[REDACTED]') });
  const rows: RunRow[] = [];
  const sleeps: number[] = [];
  const runner = new AgentRunner({
    client,
    registry,
    context: new ContextBuilder(client),
    store,
    log,
    redact: (t) => t,
    onRow: (r) => rows.push(r),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    maxSteps: opts.maxSteps
  });
  return { store, client, registry, runner, rows, sleeps };
}

const echo: ToolDef = {
  name: 'echo',
  description: 'echo',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
  roles: ['director'],
  handler: async (i) => `echo:${String(i.text)}`
};

async function newJob(store: JobStore) {
  return (await store.create({ title: 'Demo', brief: makeBrief() })).id;
}

describe('json schema subset', () => {
  const schema = {
    type: 'object',
    properties: {
      scenes: { type: 'array', items: { type: 'object', properties: { kind: { enum: ['faux', 'card'] }, seconds: { type: 'integer', minimum: 1 } }, required: ['kind'] } }
    },
    required: ['scenes'],
    additionalProperties: false
  };
  it('names the field path of each problem', () => {
    expect(validateInput(schema, { scenes: [{ kind: 'faux' }, { kind: 'x', seconds: 0 }], extra: 1 })).toEqual([
      'scenes[1].kind: must be one of faux, card',
      'scenes[1].seconds: must be at least 1',
      'extra: is not a known field'
    ]);
    expect(validateInput(schema, {})).toEqual(['scenes: is required']);
    expect(validateInput(schema, { scenes: [] })).toEqual([]);
  });
});

describe('ToolRegistry', () => {
  const ctx = (over = {}) => ({ actor: 'agent' as const, role: 'director' as const, jobId: 'j', signal: new AbortController().signal, ...over });

  it('lists tools per role only', () => {
    const { registry } = setup();
    registry.register(echo);
    registry.register({ ...echo, name: 'other', roles: ['chat'] });
    expect(registry.specsFor('director').map((t) => t.name)).toEqual(['echo']);
    expect(registry.specsFor('chat').map((t) => t.name)).toEqual(['other']);
    expect(registry.specsFor('capture')).toEqual([]);
  });

  it('refuses a wrong role, a ui actor, bad input and a wrong job status, with readable text', async () => {
    const { registry } = setup({ status: 'building' });
    registry.register({ ...echo, statuses: ['understanding'] });
    expect((await registry.invoke('echo', { text: 'x' }, ctx({ role: 'chat' }))).text).toContain('not available to role chat');
    expect((await registry.invoke('echo', { text: 'x' }, ctx({ actor: 'ui' }))).text).toContain('may not call tools');
    expect((await registry.invoke('echo', {}, ctx())).text).toContain('text: is required');
    const r = await registry.invoke('echo', { text: 'x' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.text).toContain('while the job is building');
    expect((await registry.invoke('nope', {}, ctx())).text).toContain('Unknown tool nope');
  });

  it('redacts and reports handler errors as text', async () => {
    const { registry } = setup();
    registry.register({ ...echo, handler: async (i) => `v=${String(i.text)}` });
    registry.register({
      ...echo,
      name: 'bad',
      handler: async () => {
        throw new ToolError('scenes[0].kind: wrong');
      }
    });
    registry.register({
      ...echo,
      name: 'crash',
      handler: async () => {
        throw new Error('disk gone');
      }
    });
    expect((await registry.invoke('echo', { text: 'SECRET123' }, ctx())).text).toBe('v=[REDACTED]');
    expect(await registry.invoke('bad', { text: 'a' }, ctx())).toEqual({ ok: false, text: 'scenes[0].kind: wrong' });
    expect((await registry.invoke('crash', { text: 'a' }, ctx())).text).toBe('crash failed: disk gone');
  });
});

describe('ContextBuilder', () => {
  it('puts the prompt first, keeps the prompt and task, and cuts low priority sections first', async () => {
    const client = new FakeModelClient();
    const builder = new ContextBuilder(client);
    const model = makeModel({ maxInputTokens: 1000 });
    const big = 'x'.repeat(8000);
    const out = await builder.build(model, {
      rolePrompt: 'ROLE PROMPT',
      task: 'DO THE TASK',
      snapshot: 'SNAPSHOT',
      sceneFiles: [{ path: 'scene/scene.html', text: 'const a = 1;' }],
      chat: ['u: hi', 'a: hello'],
      extraFiles: [{ path: 'src/big.ts', text: big }]
    });
    expect(out.text.startsWith('ROLE PROMPT')).toBe(true);
    expect(out.text).toContain('DO THE TASK');
    expect(out.text).toContain('SNAPSHOT');
    expect(out.text).toContain('const a = 1;');
    expect(out.text).not.toContain(big);
    expect(out.trimmed.some((t) => t.includes('src/big.ts'))).toBe(true);
    expect(out.tokens).toBeLessThanOrEqual(600);
    expect(out.files).toContain('scene/scene.html');
  });

  it('never trims the prompt or task even when they alone are too big', async () => {
    const builder = new ContextBuilder(new FakeModelClient());
    const out = await builder.build(makeModel({ maxInputTokens: 10 }), { rolePrompt: 'P'.repeat(400), task: 'T'.repeat(400), snapshot: 'S'.repeat(400) });
    expect(out.text).toContain('P'.repeat(400));
    expect(out.text).toContain('T'.repeat(400));
    expect(out.text).not.toContain('S'.repeat(400));
  });

  it('records which files were used', async () => {
    const builder = new ContextBuilder(new FakeModelClient());
    const out = await builder.build(makeModel(), { rolePrompt: 'p', task: 't', extraFiles: [{ path: 'a.ts', text: 'a' }, { path: 'b.ts', text: 'b' }] });
    expect(out.files).toEqual(['a.ts', 'b.ts']);
  });
});

describe('AgentRunner', () => {
  const base = (jobId: string, model = makeModel(), signal = new AbortController().signal) => ({
    role: 'director' as const,
    task: 'task',
    jobId,
    model,
    signal,
    rolePrompt: 'ROLE'
  });

  it('runs tool calls, always sends a text part with tool results, logs the run', async () => {
    const t = setup();
    t.registry.register(echo);
    const id = await newJob(t.store);
    t.client.enqueue(calls(call('echo', { text: 'a' }, 'c1'), call('echo', { text: 'b' }, 'c2')), say('finished'));
    const r = await t.runner.run({ ...base(id), label: 'Writing' });
    expect(r).toMatchObject({ status: 'done', text: 'finished', steps: 2, toolCalls: 2, toolFailures: 0 });
    expect(t.client.violations).toEqual([]);
    const second = t.client.calls[1]!.messages;
    expect(second.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(second[2]!.parts).toEqual([
      { type: 'toolResult', id: 'c1', text: 'echo:a' },
      { type: 'toolResult', id: 'c2', text: 'echo:b' },
      { type: 'text', text: RESULTS_NOTE }
    ]);
    expect(t.client.firstPrompt()).toMatch(/^ROLE/);
    expect(t.client.calls[0]!.tools.map((x) => x.name)).toEqual(['echo']);
    // Live events repeat the running row with news; the run ends with one done row.
    const states = t.rows.map((x) => x.status);
    expect(states[0]).toBe('running');
    expect(states.at(-1)).toBe('done');
    expect(states.slice(0, -1).every((s) => s === 'running')).toBe(true);
    expect(t.rows.some((x) => /waiting for/.test(x.detail ?? ''))).toBe(true);
    const logged = (await t.store.readLog(id, 'agent-runs.jsonl')) as Array<Record<string, unknown>>;
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ role: 'director', steps: 2, toolCalls: 2, result: 'done' });
  });

  it('returns invalid tool input to the model as text and continues', async () => {
    const t = setup();
    t.registry.register(echo);
    const id = await newJob(t.store);
    t.client.enqueue(calls(call('echo', {}, 'c1')), say('ok'));
    const r = await t.runner.run(base(id));
    expect(r.toolFailures).toBe(1);
    const res = t.client.calls[1]!.messages[2]!.parts[0];
    expect(res).toMatchObject({ type: 'toolResult' });
    expect((res as { text: string }).text).toContain('text: is required');
  });

  it('stops at maxSteps (default 25)', async () => {
    const t = setup({ maxSteps: 3 });
    t.registry.register(echo);
    const id = await newJob(t.store);
    t.client.fallback = calls(call('echo', { text: 'a' }));
    const r = await t.runner.run(base(id));
    expect(r.status).toBe('maxSteps');
    expect(r.steps).toBe(3);
    expect(t.rows.at(-1)?.status).toBe('failed');
    expect(MAX_STEPS).toBe(25);
  });

  it('retries provider errors with 1s, 2s, 4s backoff then gives up', async () => {
    const t = setup();
    const id = await newJob(t.store);
    t.client.enqueue(fail('provider'), fail('provider'), say('recovered'));
    expect((await t.runner.run(base(id))).text).toBe('recovered');
    expect(t.sleeps).toEqual([1000, 2000]);

    const t2 = setup();
    const id2 = await newJob(t2.store);
    t2.client.enqueue(fail('provider'), fail('provider'), fail('provider'), fail('provider'));
    await expect(t2.runner.run(base(id2))).rejects.toMatchObject({ kind: 'provider' });
    expect(t2.sleeps).toEqual([1000, 2000, 4000]);
    expect(t2.client.calls).toHaveLength(4);
    const logged = (await t2.store.readLog(id2, 'agent-runs.jsonl')) as Array<Record<string, unknown>>;
    expect(logged[0]).toMatchObject({ result: 'error' });
  });

  it('does not retry consent, quota or policy errors', async () => {
    for (const kind of ['consent', 'quota', 'policy'] as const) {
      const t = setup();
      const id = await newJob(t.store);
      t.client.enqueue(fail(kind));
      await expect(t.runner.run(base(id))).rejects.toMatchObject({ kind });
      expect(t.client.calls).toHaveLength(1);
      expect(t.sleeps).toEqual([]);
    }
  });

  it('cancels through the abort signal', async () => {
    const t = setup();
    const id = await newJob(t.store);
    t.client.enqueue(hang());
    const ac = new AbortController();
    const p = t.runner.run(base(id, makeModel(), ac.signal));
    setTimeout(() => ac.abort(), 5);
    await expect(p).rejects.toMatchObject({ kind: 'cancelled' });
    expect(t.rows.at(-1)?.status).toBe('failed');
  });

  it('warns a run that must finish when 3 steps are left, and logs what failed', async () => {
    const t = setup({ maxSteps: 6 });
    t.registry.register(echo);
    const id = await newJob(t.store);
    for (let i = 0; i < 6; i++) t.client.enqueue(calls(call('echo', {}, `c${i}`)));
    const r = await t.runner.run({ ...base(id), mustFinish: { done: async () => false, nudge: 'Save now.' } });
    expect(r.status).toBe('maxSteps');
    const notes = t.client.calls.map((c) => {
      const last = c.messages[c.messages.length - 1]!;
      const p = last.parts.find((x) => x.type === 'text');
      return p && p.type === 'text' ? p.text : '';
    });
    // Request 4 carries the results of step 3: 3 steps left.
    expect(notes[3]).toBe('Only 3 steps left. Save now.');
    expect(notes[5]).toBe('Only 1 step left. Save now.');
    expect(notes[1]).toBe(RESULTS_NOTE);
    const logged = (await t.store.readLog(id, 'agent-runs.jsonl')) as Array<{ failures?: string[] }>;
    expect(logged.at(-1)?.failures?.[0]).toContain('echo: ');
    expect(logged.at(-1)?.failures?.[0]).toContain('text: is required');
    // The chat run row tells why it failed.
    const last = t.rows.at(-1)!;
    expect(last.status).toBe('failed');
    expect(last.detail).toContain('Stopped after 6 steps without finishing.');
    expect(last.detail).toContain('Steps 6 of 6. Tool calls 6, 6 failed.');
    expect(last.detail).toContain('Failed calls:\n- echo: ');
    expect(last.detail).toContain('Full log: agent-runs.jsonl');
  });

  it('runReport: says the read limit and the last words without thinking', () => {
    const text = runReport({ headline: 'Finished.', steps: 3, maxSteps: 25, toolCalls: 4, toolFailures: 0, reads: 2, readBudget: 14, failures: [], lastText: '<think>hmm</think> Saved it.', runId: 'r1' });
    expect(text).toBe('Finished.\nSteps 3 of 25. Tool calls 4. Files read 2 (limit 14).\n\nLast thing it said: Saved it.\n\nFull log: agent-runs.jsonl, run r1.');
  });
});
