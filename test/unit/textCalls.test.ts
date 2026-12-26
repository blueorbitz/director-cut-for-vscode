import { describe, expect, it } from 'vitest';
import { ContextBuilder } from '../../src/agent/contextBuilder';
import { AgentRunner } from '../../src/agent/runner';
import { cutOffNote, scanTextCalls } from '../../src/agent/textCalls';
import { ToolRegistry } from '../../src/agent/toolRegistry';
import { lastWordsOf } from '../../src/app/sceneBuild';
import type { ToolDef } from '../../src/agent/toolRegistry';
import { JobStore } from '../../src/core/jobStore';
import { FakeModelClient, makeModel, say } from '../helpers/fakeModel';
import { makeBrief } from '../helpers/fixtures';
import { makeTempDir } from '../helpers/tmp';

const names = ['write_scene', 'read_file'];
const code = 'import React from "react";\nexport default function Scene() { return <div style={{ color: "red" }} />; }';

describe('scanTextCalls', () => {
  it('reads a whole call written as text, with or without words around it', () => {
    const json = JSON.stringify({ name: 'write_scene', arguments: { sceneId: 's1', sceneHtml: code } });
    expect(scanTextCalls(json, names)).toEqual({ calls: [{ name: 'write_scene', input: { sceneId: 's1', sceneHtml: code } }] });
    expect(scanTextCalls(`Here it is:\n\`\`\`json\n${json}\n\`\`\``, names).calls).toHaveLength(1);
  });

  it('reads string arguments and the function wrapper', () => {
    const t = JSON.stringify({ type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'a.ts' }) } });
    expect(scanTextCalls(t, names).calls).toEqual([{ name: 'read_file', input: { path: 'a.ts' } }]);
  });

  it('reports a call that was cut off, and ignores unknown names and plain words', () => {
    const cut = JSON.stringify({ name: 'write_scene', arguments: { sceneId: 's1', sceneHtml: code } }).slice(0, 90);
    expect(scanTextCalls(cut, names)).toEqual({ calls: [], cutOff: 'write_scene' });
    expect(scanTextCalls('{"name":"rm_rf","arguments":{}}', names)).toEqual({ calls: [] });
    expect(scanTextCalls('Done. The scene is ready.', names)).toEqual({ calls: [] });
  });
});

describe('lastWordsOf', () => {
  it('drops thinking, closed or not', () => {
    expect(lastWordsOf('<think>long plan</think> I will write it now.')).toBe('I will write it now.');
    expect(lastWordsOf('<think> The user wants me to write the scene')).toBe('');
    expect(lastWordsOf('plain  words\nhere')).toBe('plain words here');
  });
});

describe('AgentRunner with text calls', () => {
  const log = { debug() {}, info() {}, warn() {}, error() {} };
  function setup() {
    const store = new JobStore({ dataRoot: makeTempDir() });
    const client = new FakeModelClient();
    const registry = new ToolRegistry({ jobStatus: async () => 'building', redact: (t) => t });
    const got: Array<Record<string, unknown>> = [];
    const tool: ToolDef = {
      name: 'write_scene',
      description: 'write',
      inputSchema: { type: 'object', properties: { sceneId: { type: 'string' }, sceneHtml: { type: 'string' } }, required: ['sceneId', 'sceneHtml'], additionalProperties: false },
      roles: ['scene-builder'],
      handler: async (i) => {
        got.push(i);
        return 'ok';
      }
    };
    registry.register(tool);
    const runner = new AgentRunner({ client, registry, context: new ContextBuilder(client), store, log, redact: (t) => t });
    return { store, client, runner, got };
  }
  const base = async (store: JobStore, done: () => boolean) => ({
    role: 'scene-builder' as const,
    task: 'task',
    jobId: (await store.create({ title: 'Demo', brief: makeBrief() })).id,
    model: makeModel(),
    signal: new AbortController().signal,
    rolePrompt: 'ROLE',
    mustFinish: { done, nudge: 'save it', nudges: 2 }
  });

  it('runs a whole text call as a real tool call', async () => {
    const t = setup();
    t.client.enqueue(say(JSON.stringify({ name: 'write_scene', arguments: { sceneId: 's1', sceneHtml: code } })), say('saved'));
    const r = await t.runner.run(await base(t.store, () => t.got.length > 0));
    expect(t.got).toEqual([{ sceneId: 's1', sceneHtml: code }]);
    expect(r).toMatchObject({ status: 'done', toolCalls: 1, text: 'saved' });
    expect(t.client.violations).toEqual([]);
    // The recovered call replaces its text: the file is not sent twice.
    const assistant = t.client.calls[1]!.messages[1]!;
    expect(assistant.parts.map((p) => p.type)).toEqual(['toolCall']);
  });

  it('asks again with a clear note when the text call was cut off', async () => {
    const t = setup();
    const cut = JSON.stringify({ name: 'write_scene', arguments: { sceneId: 's1', sceneHtml: code } }).slice(0, 90);
    t.client.enqueue(say(cut), say(JSON.stringify({ name: 'write_scene', arguments: { sceneId: 's1', sceneHtml: code } })), say('saved'));
    await t.runner.run(await base(t.store, () => t.got.length > 0));
    const second = t.client.calls[1]!.messages;
    const last = second[second.length - 1]!.parts[0] as { text: string };
    expect(last.text).toBe(cutOffNote('write_scene'));
    expect(t.got).toHaveLength(1);
  });
});
