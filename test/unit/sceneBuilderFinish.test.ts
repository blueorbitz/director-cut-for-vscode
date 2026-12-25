// The scene builder must write Scene.tsx. It used to read 40+ files and stop without writing.
import { describe, expect, it } from 'vitest';
import { ContextBuilder } from '../../src/agent/contextBuilder';
import { AgentRunner } from '../../src/agent/runner';
import { ToolRegistry } from '../../src/agent/toolRegistry';
import type { ToolDef } from '../../src/agent/toolRegistry';
import { JobStore } from '../../src/core/jobStore';
import { FakeModelClient, call, calls, makeModel, say } from '../helpers/fakeModel';
import { makeBrief } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

const log = { debug() {}, info() {}, warn() {}, error() {} };

async function setup() {
  const store = new JobStore({ dataRoot: makeTempDir() });
  const client = new FakeModelClient();
  const registry = new ToolRegistry({ jobStatus: async () => 'building', redact: (t) => t });
  let written = false;
  let reads = 0;
  const read: ToolDef = { name: 'read_file', description: 'r', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, roles: ['scene-builder'], handler: async () => `file ${++reads}` };
  const write: ToolDef = {
    name: 'write_scene',
    description: 'w',
    inputSchema: { type: 'object', properties: { sceneHtml: { type: 'string' } }, required: ['sceneHtml'] },
    roles: ['scene-builder'],
    handler: async () => {
      written = true;
      return 'ok';
    }
  };
  registry.register(read);
  registry.register(write);
  const runner = new AgentRunner({ client, registry, context: new ContextBuilder(client), store, log, redact: (t) => t });
  const jobId = (await store.create({ title: 'D', brief: makeBrief() })).id;
  const run = (over: Partial<Parameters<AgentRunner['run']>[0]> = {}) =>
    runner.run({ role: 'scene-builder', task: 't', jobId, model: makeModel(), signal: new AbortController().signal, rolePrompt: 'ROLE', ...over });
  return { client, run, isWritten: () => written, reads: () => reads };
}

describe('mustFinish', () => {
  it('tells the model to go on when it stops before writing, then it writes', async () => {
    const t = await setup();
    t.client.enqueue(say('I have read enough, I will now think.'), calls(call('write_scene', { sceneHtml: 'x' })), say('done'));
    const r = await t.run({ mustFinish: { done: t.isWritten, nudge: 'Call write_scene now.' } });
    expect(t.isWritten()).toBe(true);
    expect(r.status).toBe('done');
    const nudged = t.client.calls[1]!.messages;
    expect(nudged[nudged.length - 1]).toEqual({ role: 'user', parts: [{ type: 'text', text: 'Call write_scene now.' }] });
  });

  it('gives up after the allowed nudges', async () => {
    const t = await setup();
    t.client.enqueue(say('a'), say('b'), say('c'), say('d'));
    await t.run({ mustFinish: { done: t.isWritten, nudge: 'write', nudges: 2 } });
    expect(t.client.calls).toHaveLength(3);
    expect(t.isWritten()).toBe(false);
  });
});

describe('readBudget', () => {
  it('stops reads past the budget with a note, and the write still runs', async () => {
    const t = await setup();
    const many = Array.from({ length: 5 }, (_, i) => call('read_file', { path: `f${i}` }));
    t.client.enqueue(calls(...many), calls(call('write_scene', { sceneHtml: 'x' })), say('done'));
    await t.run({ readBudget: 3 });
    expect(t.reads()).toBe(3);
    const results = t.client.calls[1]!.messages[2]!.parts.filter((p) => p.type === 'toolResult');
    expect(results).toHaveLength(5);
    expect(results.slice(3).every((p) => p.type === 'toolResult' && p.text.startsWith('Read limit reached'))).toBe(true);
    expect(t.isWritten()).toBe(true);
  });
});
