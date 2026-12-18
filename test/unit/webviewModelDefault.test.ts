// A default model from settings, and a model chip on every step.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ModelPicker, REMEMBERED_MODEL_KEY } from '../../src/agent/modelPicker';
import type { ChatModel } from '../../src/agent/modelClient';
import type { KeyValueStore } from '../../src/core/ports';
import { describeModel } from '../../src/ui/modelKeys';
import { ModelBar } from '../../webview/src/components/shell';
import { reduce, initialState } from '../../webview/src/model';
import { FIXTURES } from '../webview/fixtures';
import { FakeModelClient, makeModel } from '../helpers/fakeModel';

function memStore(): KeyValueStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return { data, get: <T>(k: string) => data.get(k) as T | undefined, set: async (k, v) => void data.set(k, v) };
}
const log = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const A = makeModel({ id: 'a', vendor: 'v1', name: 'A' });
const B = makeModel({ id: 'b', vendor: 'v2', name: 'B' });

describe('ModelPicker default model', () => {
  it('uses the default when nothing is remembered, and never opens the Quick Pick', async () => {
    const pickUi = vi.fn();
    const p = new ModelPicker({ client: new FakeModelClient([A, B]), storage: memStore(), pickUi, log: log(), defaultModel: () => ({ vendor: 'v2', id: 'b' }) });
    expect((await p.pick()).id).toBe('b');
    expect(pickUi).not.toHaveBeenCalled();
  });

  it('does not remember the default, so a changed setting applies at once', async () => {
    const storage = memStore();
    let ref = { vendor: 'v1', id: 'a' };
    const p = new ModelPicker({ client: new FakeModelClient([A, B]), storage, pickUi: vi.fn(), log: log(), defaultModel: () => ref });
    expect((await p.pick()).id).toBe('a');
    expect(storage.data.get(REMEMBERED_MODEL_KEY)).toBeUndefined();
    ref = { vendor: 'v2', id: 'b' };
    expect((await p.pick()).id).toBe('b');
  });

  it('a picked model wins over the default, at any step', async () => {
    const storage = memStore();
    const p = new ModelPicker({ client: new FakeModelClient([A, B]), storage, pickUi: vi.fn(), log: log(), defaultModel: () => ({ vendor: 'v1', id: 'a' }) });
    expect((await p.pick()).id).toBe('a');
    await p.pick({ requestModel: B });
    expect((await p.pick()).id).toBe('b');
  });

  it('falls back to the Quick Pick, with one warning, when the default is not available', async () => {
    const l = log();
    const pickUi = vi.fn(async (m: ChatModel[]) => m[0]);
    const p = new ModelPicker({ client: new FakeModelClient([A]), storage: memStore(), pickUi, log: l, defaultModel: () => ({ vendor: 'x', id: 'gone' }) });
    expect((await p.pick()).id).toBe('a');
    expect(l.warn).toHaveBeenCalledTimes(1);
    const p2 = new ModelPicker({ client: new FakeModelClient([A]), storage: memStore(), pickUi, log: l, defaultModel: () => ({ vendor: 'x', id: 'gone' }) });
    await p2.pick();
    await p2.pick();
    expect(l.warn.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('still refuses a default model that cannot call tools', async () => {
    const noTools = makeModel({ id: 'n', vendor: 'v', name: 'N', toolCalling: false });
    const p = new ModelPicker({ client: new FakeModelClient([noTools]), storage: memStore(), pickUi: vi.fn(), log: log(), defaultModel: () => ({ vendor: 'v', id: 'n' }) });
    await expect(p.pick()).rejects.toThrow(/cannot call tools/);
  });
});

describe('describeModel', () => {
  it('picked, default, none', () => {
    expect(describeModel(A, { vendor: 'v2', id: 'b' })).toEqual({ label: 'A', source: 'picked' });
    expect(describeModel(undefined, { vendor: 'v2', id: 'b' })).toEqual({ label: 'v2/b', source: 'default' });
    expect(describeModel(undefined, undefined)).toEqual({ source: 'none' });
  });
});

describe('ModelBar in the panel', () => {
  const html = (model: string | undefined, source: 'picked' | 'default' | 'none' | undefined) =>
    renderToStaticMarkup(createElement(ModelBar, { model, source, post: () => undefined }));

  it('shows the picked model with a check', () => {
    const h = html('GPT 4.1', 'picked');
    expect(h).toContain('GPT 4.1');
    expect(h).toContain('codicon-check');
    expect(h).toContain('Change model');
    expect(h).not.toContain('model-none');
  });
  it('marks a default model as default', () => {
    expect(html('v2/b', 'default')).toContain('v2/b (default)');
  });
  it('asks for a model when there is none', () => {
    const h = html(undefined, 'none');
    expect(h).toContain('No model selected');
    expect(h).toContain('model-none');
    expect(h).toContain('codicon-warning');
  });
  it('shows on every step and mode of the app', async () => {
    const { App } = await import('../../webview/src/app');
    for (const step of ['brief', 'storyboard', 'scenes', 'final'] as const) {
      const job = Object.values(FIXTURES)[0]!.job;
      const state = { ...initialState(job, [], 'Model X'), modelSource: 'picked' as const };
      const api = { postMessage: () => undefined, getState: () => undefined, setState: () => undefined };
      const out = renderToStaticMarkup(createElement(App, { api, initial: state, initialStep: step, initialTab: 'job' }));
      expect(out, step).toContain('Model X');
    }
  });
  it('the reducer follows the host, including a cleared model', () => {
    const job = Object.values(FIXTURES)[0]!.job;
    let s = reduce(initialState(), { t: 'state', job, model: 'M', modelSource: 'default' });
    expect([s.model, s.modelSource]).toEqual(['M', 'default']);
    s = reduce(s, { t: 'state', job, modelSource: 'none' });
    expect(s.model).toBeUndefined();
    expect(s.modelSource).toBe('none');
  });
});
