const assert = require('node:assert');
const vscode = require('vscode');
const { activated, fakeModel } = require('./helpers.cjs');

const TOOL = {
  name: 'add_numbers',
  description: 'Adds two numbers.',
  inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] }
};

async function collect(iter) {
  const out = [];
  for await (const e of iter) out.push(e);
  return out;
}

async function listed(api, id) {
  const client = api.models();
  assert.ok(client, 'no model client');
  const all = await client.list();
  const m = all.find((x) => x.vendor === 'dc-fake' && x.id === id);
  assert.ok(m, `model ${id} missing from list(): ${all.map((x) => x.vendor + '/' + x.id).join(', ')}`);
  return { client, model: m, all };
}

const userText = (text) => [{ role: 'user', parts: [{ type: 'text', text }] }];

module.exports = {
  async 'selectChatModels includes the fake model'() {
    const m = await fakeModel('tools');
    assert.strictEqual(m.vendor, 'dc-fake');
    const unfiltered = await vscode.lm.selectChatModels();
    assert.ok(unfiltered.some((x) => x.vendor === 'dc-fake' && x.id === 'plain'));
  },

  async 'VsCodeModelClient.list has no vendor filter and maps tool calling'() {
    const { api } = await activated();
    const { all, model } = await listed(api, 'tools');
    assert.strictEqual(model.toolCalling, true);
    assert.strictEqual(all.find((x) => x.vendor === 'dc-fake' && x.id === 'plain').toolCalling, false);
    assert.strictEqual(model.name, 'DC Fake Tools');
  },

  async 'plain text round trip'() {
    const { api } = await activated();
    const { client, model } = await listed(api, 'tools');
    const events = await collect(client.send(model, userText('hello there'), [], new AbortController().signal));
    assert.strictEqual(events.map((e) => e.value).join(''), 'fake says: hello there');
  },

  async 'tool call, then tool result keeps its text part'() {
    const { api } = await activated();
    const { client, model } = await listed(api, 'tools');
    const signal = new AbortController().signal;
    const first = userText('Please add 17 and 25 with the tool.')[0];
    const events = await collect(client.send(model, [first], [TOOL], signal));
    const call = events.find((e) => e.type === 'toolCall');
    assert.ok(call, JSON.stringify(events));
    assert.strictEqual(call.name, 'add_numbers');
    assert.deepStrictEqual(call.input, { a: 17, b: 25 });
    // A user message carrying only a tool result: the client must add a text part (Copilot Auto needs it).
    const messages = [
      first,
      { role: 'assistant', parts: [{ type: 'toolCall', id: call.id, name: call.name, input: call.input }] },
      { role: 'user', parts: [{ type: 'toolResult', id: call.id, text: '42' }] }
    ];
    const second = await collect(client.send(model, messages, [TOOL], signal));
    assert.strictEqual(second.map((e) => e.value).join(''), 'RESULT:42 hasText:true');
    // An explicit text part is kept.
    messages[2].parts.push({ type: 'text', text: 'Thanks.' });
    const third = await collect(client.send(model, messages, [TOOL], signal));
    assert.match(third.map((e) => e.value).join(''), /^RESULT:42 hasText:true/);
  },

  async 'a provider that wants tool results only (like AWS Bedrock) works, and the shape is remembered'() {
    const { api } = await activated();
    const { client, model } = await listed(api, 'strict');
    const signal = new AbortController().signal;
    const first = userText('Please add 17 and 25 with the tool.')[0];
    const call = (await collect(client.send(model, [first], [TOOL], signal))).find((e) => e.type === 'toolCall');
    assert.ok(call);
    const messages = [
      first,
      { role: 'assistant', parts: [{ type: 'toolCall', id: call.id, name: call.name, input: call.input }] },
      { role: 'user', parts: [{ type: 'toolResult', id: call.id, text: '42' }, { type: 'text', text: 'Tool results above. Continue.' }] }
    ];
    const second = await collect(client.send(model, messages, [TOOL], signal));
    assert.strictEqual(second.map((e) => e.value).join(''), 'RESULT:42 hasText:false');
    const third = await collect(client.send(model, messages, [TOOL], signal));
    assert.strictEqual(third.map((e) => e.value).join(''), 'RESULT:42 hasText:false');
    // Copilot-like models keep the text part.
    const tools = await listed(api, 'tools');
    const fourth = await collect(tools.client.send(tools.model, messages, [TOOL], signal));
    assert.strictEqual(fourth.map((e) => e.value).join(''), 'RESULT:42 hasText:true');
  },

  async 'asks the provider for enough output tokens for a whole Scene.tsx'() {
    const { api } = await activated();
    const { client, model } = await listed(api, 'opts');
    const out = await collect(client.send(model, userText('hi'), [TOOL], new AbortController().signal));
    const opts = JSON.parse(out.map((e) => e.value).join('').replace(/^OPTS:/, ''));
    assert.strictEqual(opts.max_tokens, 32768);
  },

  async 'a model without tool calling is refused when tools are sent'() {
    const { api } = await activated();
    const { client, model } = await listed(api, 'plain');
    await assert.rejects(collect(client.send(model, userText('x'), [TOOL], new AbortController().signal)), (e) => e.kind === 'noTools');
  },

  async 'a blocked request maps to a ModelError'() {
    const { api } = await activated();
    const { client, model } = await listed(api, 'blocked');
    await assert.rejects(
      collect(client.send(model, userText('x'), [], new AbortController().signal)),
      (e) => e.name === 'ModelError' && ['policy', 'provider', 'unknown'].includes(e.kind)
    );
  },

  async 'aborting the signal cancels the request'() {
    const { api } = await activated();
    const { client, model } = await listed(api, 'slow');
    const ac = new AbortController();
    const seen = [];
    let kind = 'none';
    try {
      for await (const e of client.send(model, userText('go'), [], ac.signal)) {
        seen.push(e);
        if (seen.length === 2) ac.abort();
      }
    } catch (e) {
      kind = e.kind;
    }
    assert.ok(seen.length >= 2 && seen.length < 20, `saw ${seen.length} chunks`);
    assert.ok(kind === 'none' || kind === 'cancelled', kind);
  }
};
