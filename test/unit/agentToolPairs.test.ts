// Every tool call must be answered by a tool result with the same id in the next user message.
// Providers that send empty, repeated or reused ids broke this: "Tool call part must be followed by a User message
// with a LanguageModelToolResultPart with a matching callId".
import { describe, expect, it } from 'vitest';
import { ContextBuilder } from '../../src/agent/contextBuilder';
import type { Msg } from '../../src/agent/modelClient';
import { AgentRunner, normalizeCalls, RESULTS_NOTE, repairToolPairs } from '../../src/agent/runner';
import { ToolRegistry } from '../../src/agent/toolRegistry';
import type { ToolDef } from '../../src/agent/toolRegistry';
import { JobStore } from '../../src/core/jobStore';
import { FakeModelClient, call, calls, makeModel, say } from '../helpers/fakeModel';
import { makeBrief } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

const log = { debug() {}, info() {}, warn() {}, error() {} };
const echo: ToolDef = {
  name: 'echo',
  description: 'echo',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
  roles: ['director'],
  handler: async (i) => `echo:${String(i.text)}`
};

/** Checks the rule the VS Code model API enforces, for every request the runner sent. */
function pairProblems(messages: readonly Msg[]): string[] {
  const out: string[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'assistant') return;
    const ids = m.parts.flatMap((p) => (p.type === 'toolCall' ? [p.id] : []));
    if (ids.length === 0) return;
    const next = messages[i + 1];
    if (!next || next.role !== 'user') return out.push(`message ${i}: no user message after the tool calls`);
    const results = next.parts.flatMap((p) => (p.type === 'toolResult' ? [p.id] : []));
    for (const id of ids) if (!id || !results.includes(id)) out.push(`message ${i}: call "${id}" has no result`);
    if (new Set(ids).size !== ids.length) out.push(`message ${i}: repeated call id`);
  });
  return out;
}

async function run(...replies: Parameters<FakeModelClient['enqueue']>) {
  const store = new JobStore({ dataRoot: makeTempDir() });
  const client = new FakeModelClient();
  const registry = new ToolRegistry({ jobStatus: async () => 'understanding', redact: (t) => t });
  registry.register(echo);
  const runner = new AgentRunner({ client, registry, context: new ContextBuilder(client), store, log, redact: (t) => t });
  const jobId = (await store.create({ title: 'D', brief: makeBrief() })).id;
  client.enqueue(...replies);
  const r = await runner.run({ role: 'director', task: 't', jobId, model: makeModel(), signal: new AbortController().signal, rolePrompt: 'ROLE' });
  return { r, client };
}

describe('tool call ids from providers', () => {
  it('fills in empty ids so every call gets its result', async () => {
    const { r, client } = await run(calls(call('echo', { text: 'a' }, ''), call('echo', { text: 'b' }, '')), say('done'));
    expect(r.status).toBe('done');
    expect(r.toolCalls).toBe(2);
    for (const c of client.calls) expect(pairProblems(c.messages)).toEqual([]);
  });

  it('makes repeated ids in one step unique', async () => {
    const { r, client } = await run(calls(call('echo', { text: 'a' }, 'x'), call('echo', { text: 'b' }, 'x')), say('done'));
    expect(r.toolCalls).toBe(2);
    for (const c of client.calls) expect(pairProblems(c.messages)).toEqual([]);
  });

  it('makes ids reused across steps unique', async () => {
    const { client } = await run(calls(call('echo', { text: 'a' }, 'call_0')), calls(call('echo', { text: 'b' }, 'call_0')), say('done'));
    const last = client.calls[client.calls.length - 1]!.messages;
    expect(pairProblems(last)).toEqual([]);
    const ids = last.flatMap((m) => m.parts.flatMap((p) => (p.type === 'toolCall' ? [p.id] : [])));
    expect(new Set(ids).size).toBe(2);
  });

  it('runs a call the provider sent twice only once', async () => {
    const { r } = await run(calls(call('echo', { text: 'a' }, 'same'), call('echo', { text: 'a' }, 'same')), say('done'));
    expect(r.toolCalls).toBe(1);
  });

  it('keeps good provider ids as they are', () => {
    expect(normalizeCalls([{ id: 'c1', name: 'echo', input: {} }], 1).map((c) => c.id)).toEqual(['c1']);
  });
});

describe('repairToolPairs', () => {
  it('adds a missing result, drops a result with no call, and keeps a text part', () => {
    const msgs: Msg[] = [
      { role: 'user', parts: [{ type: 'text', text: 'start' }] },
      { role: 'assistant', parts: [{ type: 'toolCall', id: 'a', name: 'echo', input: {} }, { type: 'toolCall', id: 'b', name: 'echo', input: {} }] },
      { role: 'user', parts: [{ type: 'toolResult', id: 'a', text: 'ok' }, { type: 'toolResult', id: 'zzz', text: 'stray' }] }
    ];
    repairToolPairs(msgs);
    expect(pairProblems(msgs)).toEqual([]);
    expect(msgs[2]!.parts.map((p) => (p.type === 'text' ? 'text' : p.type === 'toolResult' ? p.id : '?'))).toEqual(['b', 'a', 'text']);
  });

  it('adds a user message when the tool calls are the last message', () => {
    const msgs: Msg[] = [
      { role: 'user', parts: [{ type: 'text', text: 'start' }] },
      { role: 'assistant', parts: [{ type: 'toolCall', id: 'a', name: 'echo', input: {} }] }
    ];
    repairToolPairs(msgs);
    expect(msgs).toHaveLength(3);
    expect(pairProblems(msgs)).toEqual([]);
    expect(msgs[2]!.parts.some((p) => p.type === 'text' && p.text === RESULTS_NOTE)).toBe(true);
  });

  it('drops tool results that follow no tool call', () => {
    const msgs: Msg[] = [{ role: 'user', parts: [{ type: 'toolResult', id: 'a', text: 'x' }] }];
    repairToolPairs(msgs);
    expect(msgs[0]!.parts).toEqual([{ type: 'text', text: RESULTS_NOTE }]);
  });
});
