import { describe, expect, it, vi } from 'vitest';
import { ModelPicker, REMEMBERED_MODEL_KEY } from '../../src/agent/modelPicker';
import type { ChatModel } from '../../src/agent/modelClient';
import type { KeyValueStore } from '../../src/core/ports';
import { FakeModelClient, makeModel } from '../helpers/fakeModel';

function memStore(): KeyValueStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: <T>(k: string) => data.get(k) as T | undefined,
    set: async (k, v) => {
      data.set(k, v);
    }
  };
}
const log = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const A = makeModel({ id: 'a', vendor: 'v1', name: 'A' });
const B = makeModel({ id: 'b', vendor: 'v2', name: 'B' });
const C = makeModel({ id: 'c', vendor: 'v1', name: 'C', toolCalling: false });

describe('ModelPicker', () => {
  it('uses the request model and remembers it', async () => {
    const storage = memStore();
    const pickUi = vi.fn();
    const p = new ModelPicker({ client: new FakeModelClient([A, B]), storage, pickUi, log: log() });
    expect(await p.pick({ requestModel: B })).toBe(B);
    expect(storage.data.get(REMEMBERED_MODEL_KEY)).toEqual({ id: 'b', vendor: 'v2' });
    expect(pickUi).not.toHaveBeenCalled();
  });

  it('uses the remembered model, then asks once and remembers', async () => {
    const storage = memStore();
    const pickUi = vi.fn(async (m: ChatModel[]) => m[1]);
    const p = new ModelPicker({ client: new FakeModelClient([A, B]), storage, pickUi, log: log() });
    expect((await p.pick()).id).toBe('b');
    expect((await p.pick()).id).toBe('b');
    expect(pickUi).toHaveBeenCalledTimes(1);
  });

  it('asks again when the remembered model is gone', async () => {
    const storage = memStore();
    await storage.set(REMEMBERED_MODEL_KEY, { id: 'gone', vendor: 'x' });
    const pickUi = vi.fn(async (m: ChatModel[]) => m[0]);
    const p = new ModelPicker({ client: new FakeModelClient([A]), storage, pickUi, log: log() });
    expect((await p.pick()).id).toBe('a');
    expect(pickUi).toHaveBeenCalledTimes(1);
  });

  it('fails with noModel when there is none or the user dismisses the pick', async () => {
    const none = new ModelPicker({ client: new FakeModelClient([]), storage: memStore(), pickUi: async () => undefined, log: log() });
    await expect(none.pick()).rejects.toMatchObject({ kind: 'noModel' });
    const dismiss = new ModelPicker({ client: new FakeModelClient([A]), storage: memStore(), pickUi: async () => undefined, log: log() });
    await expect(dismiss.pick()).rejects.toMatchObject({ kind: 'noModel' });
  });

  it('rejects a model without tool calling', async () => {
    const p = new ModelPicker({ client: new FakeModelClient([C]), storage: memStore(), pickUi: async (m) => m[0], log: log() });
    await expect(p.pick()).rejects.toMatchObject({ kind: 'noTools' });
    await expect(p.pick({ requestModel: C })).rejects.toMatchObject({ kind: 'noTools' });
  });

  it('applies a per-role override matched on id and vendor, and warns once when missing', async () => {
    const l = log();
    let overrides: Record<string, { id: string; vendor: string }> = { 'scene-builder': { id: 'b', vendor: 'v2' } };
    const p = new ModelPicker({
      client: new FakeModelClient([A, B]),
      storage: memStore(),
      pickUi: async (m) => m[0],
      log: l,
      roleOverrides: () => overrides
    });
    expect((await p.pick({ role: 'scene-builder' })).id).toBe('b');
    expect((await p.pick({ role: 'director' })).id).toBe('a');
    overrides = { 'scene-builder': { id: 'b', vendor: 'other' } };
    expect((await p.pick({ role: 'scene-builder' })).id).toBe('a');
    await p.pick({ role: 'scene-builder' });
    expect(l.warn).toHaveBeenCalledTimes(1);
  });
});
