import { describe, expect, it } from 'vitest';
import { ModelError } from '../../src/agent/modelClient';
import { PortError } from '../../src/core/ports';
import { FakeModelClient, call, calls, fail, hang, makeModel, say } from '../helpers/fakeModel';
import { FakePorts } from '../helpers/fakePorts';

async function drain(it: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('FakeModelClient', () => {
  it('plays scripted replies in order and records calls', async () => {
    const c = new FakeModelClient().enqueue(say('hi'), calls(call('get_job', {}, 'c1')));
    const m = makeModel();
    const ac = new AbortController();
    const a = await drain(c.send(m, [{ role: 'user', parts: [{ type: 'text', text: 'x' }] }], [], ac.signal));
    const b = await drain(c.send(m, [{ role: 'user', parts: [{ type: 'text', text: 'x' }] }], [], ac.signal));
    expect(a).toEqual([{ type: 'text', value: 'hi' }]);
    expect(b).toEqual([{ type: 'toolCall', id: 'c1', name: 'get_job', input: {} }]);
    expect(c.calls).toHaveLength(2);
  });

  it('injects errors and flags a tool result message without a text part', async () => {
    const c = new FakeModelClient().enqueue(fail('quota'));
    const ac = new AbortController();
    await expect(
      drain(c.send(makeModel(), [{ role: 'user', parts: [{ type: 'toolResult', id: 'a', text: 'r' }] }], [], ac.signal))
    ).rejects.toBeInstanceOf(ModelError);
    expect(c.violations).toHaveLength(1);
  });

  it('hangs until aborted', async () => {
    const c = new FakeModelClient().enqueue(hang());
    const ac = new AbortController();
    const p = drain(c.send(makeModel(), [{ role: 'user', parts: [{ type: 'text', text: 'x' }] }], [], ac.signal));
    setTimeout(() => ac.abort(), 5);
    await expect(p).rejects.toMatchObject({ kind: 'cancelled' });
  });
});

describe('FakePorts', () => {
  it('records calls, fails on script and honours abort while held', async () => {
    const p = new FakePorts();
    p.failNext('scene.checkScene', new PortError('X', 'boom'));
    const ac = new AbortController();
    await expect(p.scene.checkScene('d', ac.signal)).rejects.toThrow('boom');
    expect(await p.scene.checkScene('d', ac.signal)).toEqual([]);
    p.hold('render.finalCut');
    const run = p.render.finalCut({ output: 'x', fps: 30, width: 1, height: 1, scenes: [] }, ac.signal);
    setTimeout(() => ac.abort(), 5);
    await expect(run).rejects.toMatchObject({ code: 'ABORTED' });
    expect(p.count('scene.checkScene')).toBe(2);
  });
});
