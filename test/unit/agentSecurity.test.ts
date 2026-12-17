import { describe, expect, it } from 'vitest';
import { ContextBuilder } from '../../src/agent/contextBuilder';
import { classifyModelMessage, ModelError } from '../../src/agent/modelClient';
import { REMEMBERED_MODEL_KEY, SELECTED_MODEL_KEY, ModelPicker } from '../../src/agent/modelPicker';
import { AgentRunner, fitToWindow, type RunRow } from '../../src/agent/runner';
import { ToolRegistry, type ToolDef } from '../../src/agent/toolRegistry';
import type { Msg } from '../../src/agent/modelClient';
import { JobStore } from '../../src/core/jobStore';
import { FakeModelClient, call, calls, makeModel, say } from '../helpers/fakeModel';
import { makeBrief } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

const log = { debug() {}, info() {}, warn() {}, error() {} };

const big: ToolDef = {
  name: 'big',
  description: 'big',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  roles: ['director'],
  handler: async (_i, ctx) => {
    ctx.reads?.add('docs/readme.md');
    return 'x'.repeat(12000);
  }
};

function setup(maxSteps = 25) {
  const store = new JobStore({ dataRoot: makeTempDir() });
  const client = new FakeModelClient();
  const registry = new ToolRegistry({ jobStatus: async () => 'understanding', redact: (t) => t });
  registry.register(big);
  const rows: RunRow[] = [];
  const sleeps: number[] = [];
  const runner = new AgentRunner({ client, registry, context: new ContextBuilder(client), store, log, redact: (t) => t, onRow: (r) => rows.push(r), sleep: async (ms) => void sleeps.push(ms), maxSteps });
  return { store, client, runner, rows, sleeps };
}
const base = (jobId: string, model = makeModel()) => ({ role: 'director' as const, task: 'T', jobId, model, signal: new AbortController().signal, rolePrompt: 'ROLE' });
const newJob = async (s: JobStore) => (await s.create({ title: 'Demo', brief: makeBrief() })).id;

describe('context window (C-7)', () => {
  it('stubs old tool results so a long run stays inside the window', async () => {
    const t = setup(12);
    const id = await newJob(t.store);
    t.client.fallback = calls(call('big', {}));
    const model = makeModel({ maxInputTokens: 10_000 });
    await t.runner.run(base(id, model));
    for (const c of t.client.calls) {
      const chars = JSON.stringify(c.messages).length;
      expect(chars / 4, 'request size').toBeLessThan(10_000);
    }
    const last = t.client.calls.at(-1)!.messages;
    const texts = last.flatMap((m) => m.parts).filter((p) => p.type === 'toolResult') as Array<{ text: string }>;
    expect(texts.some((x) => x.text.includes('removed to fit'))).toBe(true);
  });

  it('fails with a clear error when the prompt and task alone do not fit', async () => {
    const t = setup();
    const id = await newJob(t.store);
    await expect(t.runner.run({ ...base(id, makeModel({ maxInputTokens: 50 })), rolePrompt: 'R'.repeat(2000) })).rejects.toMatchObject({ kind: 'contextTooLong' });
    expect(t.client.calls).toHaveLength(0);
  });

  it('fitToWindow leaves a small conversation alone', () => {
    const msgs: Msg[] = [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }];
    fitToWindow(msgs, 1000);
    expect(msgs[0]!.parts[0]).toEqual({ type: 'text', text: 'hi' });
  });
});

describe('model errors (C-8)', () => {
  it('context errors are not quota errors', () => {
    expect(classifyModelMessage('context length exceeded')).toBe('contextTooLong');
    expect(classifyModelMessage('Maximum context length is 128000 tokens')).toBe('contextTooLong');
    expect(classifyModelMessage('Quota exceeded for this month')).toBe('quota');
    expect(classifyModelMessage('HTTP 429 too many requests')).toBe('quota');
    expect(classifyModelMessage('something else exceeded')).toBeUndefined();
  });
});

describe('retries (C-9)', () => {
  it('does not retry after text was streamed, so the chat never shows it twice', async () => {
    const t = setup();
    const id = await newJob(t.store);
    t.client.enqueue({ kind: 'error', error: new ModelError('provider', 'boom'), afterEvents: [{ type: 'text', value: 'partial answer' }] }, say('second try'));
    const seen: string[] = [];
    await expect(t.runner.run({ ...base(id), onText: (s) => seen.push(s) })).rejects.toMatchObject({ kind: 'provider' });
    expect(seen).toEqual(['partial answer']);
    expect(t.client.calls).toHaveLength(1);
    expect(t.sleeps).toEqual([]);
  });
});

describe('run log and rows (C-16, C-18)', () => {
  it('rows name the model and the log lists what tools read', async () => {
    const t = setup();
    const id = await newJob(t.store);
    t.client.enqueue(calls(call('big', {})), say('ok'));
    await t.runner.run(base(id, makeModel({ name: 'Big Brain' })));
    expect(t.rows.every((r) => r.model === 'Big Brain')).toBe(true);
    const logged = (await t.store.readLog(id, 'agent-runs.jsonl')) as Array<Record<string, unknown>>;
    expect(logged[0]).toMatchObject({ toolReads: ['docs/readme.md'] });
  });
});

describe('one model choice (C-1)', () => {
  const store = (init: Record<string, unknown> = {}) => {
    const data = new Map(Object.entries(init));
    return { data, get: <T>(k: string) => data.get(k) as T | undefined, set: async (k: string, v: unknown) => void data.set(k, v) };
  };
  const A = makeModel({ id: 'a', name: 'A' });
  const B = makeModel({ id: 'b', name: 'B' });

  it('a build with no explicit model uses the model picked by Pick Model, not an older @director choice', async () => {
    const s = store({ [REMEMBERED_MODEL_KEY]: { id: 'a', vendor: A.vendor }, [SELECTED_MODEL_KEY]: B });
    const p = new ModelPicker({ client: new FakeModelClient([A, B]), storage: s, pickUi: async () => undefined, log });
    expect((await p.pick({ role: 'scene-builder' })).id).toBe('b');
    expect((await p.currentIfKnown())?.id).toBe('b');
  });

  it('remembering writes both keys', async () => {
    const s = store();
    const p = new ModelPicker({ client: new FakeModelClient([A, B]), storage: s, pickUi: async (m) => m[1], log });
    await p.pick();
    expect(s.data.get(SELECTED_MODEL_KEY)).toMatchObject({ id: 'b' });
    expect(s.data.get(REMEMBERED_MODEL_KEY)).toEqual({ id: 'b', vendor: B.vendor });
  });
});
