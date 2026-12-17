// C-1: the model in the status bar is the model the build runs on.
import { describe, expect, it } from 'vitest';
import type { ChatModel } from '../../src/agent/modelClient';
import { ModelPicker, REMEMBERED_MODEL_KEY as AGENT_KEY } from '../../src/agent/modelPicker';
import type { KeyValueStore } from '../../src/core/ports';
import { loadSelectedModel, REMEMBERED_MODEL_KEY, saveSelectedModel, SELECTED_MODEL_KEY, syncRememberedModel } from '../../src/ui/modelKeys';
import { FakeModelClient } from '../helpers/fakeModel';

const log = { debug() {}, info() {}, warn() {}, error() {} };

function memory(): KeyValueStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return { data, get: <T>(k: string) => data.get(k) as T | undefined, set: (k, v) => Promise.resolve(void data.set(k, v)) };
}

const model = (id: string): ChatModel => ({ id, vendor: 'copilot', name: id.toUpperCase(), family: 'f', maxInputTokens: 1000, toolCalling: true });

describe('model keys', () => {
  it('the UI key for the agent picker equals the key the agent reads', () => {
    expect(REMEMBERED_MODEL_KEY).toBe(AGENT_KEY);
  });

  it('saving the picked model writes both keys', async () => {
    const store = memory();
    await saveSelectedModel(store, model('a'));
    expect(loadSelectedModel(store)).toEqual(model('a'));
    expect(store.data.get(SELECTED_MODEL_KEY)).toEqual(model('a'));
    expect(store.data.get(REMEMBERED_MODEL_KEY)).toEqual({ id: 'a', vendor: 'copilot' });
  });

  it('a build picks the model of the last Pick Model, even after @director used another one earlier', async () => {
    const store = memory();
    const client = new FakeModelClient();
    client.models = [model('a'), model('b')];
    const pickUi = async () => {
      throw new Error('a build must not open a Quick Pick');
    };
    const picker = new ModelPicker({ client, storage: store, pickUi, log });
    // Chat picked model a earlier (the picker remembers a request model) ...
    expect((await picker.pick({ requestModel: model('a') })).id).toBe('a');
    // ... then the user ran Pick Model and chose b (ModelState.set -> saveSelectedModel).
    await saveSelectedModel(store, model('b'));
    expect((await picker.pick()).id).toBe('b');
  });

  it('start-up makes the agent key match the model the status bar shows', async () => {
    const store = memory();
    store.data.set(SELECTED_MODEL_KEY, model('b'));
    store.data.set(REMEMBERED_MODEL_KEY, { id: 'a', vendor: 'copilot' });
    expect(await syncRememberedModel(store)).toBe(true);
    expect(store.data.get(REMEMBERED_MODEL_KEY)).toEqual({ id: 'b', vendor: 'copilot' });
    expect(await syncRememberedModel(store)).toBe(false);
  });

  it('start-up leaves the agent key alone when the user never picked in the UI', async () => {
    const store = memory();
    store.data.set(REMEMBERED_MODEL_KEY, { id: 'a', vendor: 'copilot' });
    expect(await syncRememberedModel(store)).toBe(false);
    expect(store.data.get(REMEMBERED_MODEL_KEY)).toEqual({ id: 'a', vendor: 'copilot' });
  });
});
