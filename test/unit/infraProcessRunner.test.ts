import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProcessRunner } from '../../src/infra/processRunner';

const fx = (n: string): string => path.resolve(__dirname, '../fixtures/infra', n);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('ProcessRunner', () => {
  it('passes args without shell interpretation', async () => {
    const lines: Record<string, unknown>[] = [];
    const logs: string[] = [];
    const runner = new ProcessRunner({ debug: (m) => logs.push(m), info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) });
    const tricky = ['a & b', 'x"y', '%PATH%', '$(whoami)', 'two  spaces', '; echo hi'];
    const res = await runner.run({ cmd: process.execPath, args: [fx('echo-args.cjs'), ...tricky], onJson: (o) => lines.push(o) });
    expect(res.code).toBe(0);
    expect(lines[0]).toEqual({ type: 'argv', args: tricky });
    expect(lines[1]).toEqual({ type: 'progress', percent: 50 });
    expect(res.stderrTail).toBe('to stderr');
    expect(res.stdoutTail).toContain('not json');
  });

  it('returns the exit code and redacts secrets in logs', async () => {
    const logs: string[] = [];
    const runner = new ProcessRunner({ debug: (m) => logs.push(m), info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) });
    const res = await runner.run({
      cmd: process.execPath,
      args: [fx('echo-args.cjs'), 'hunter2hunter2'],
      env: { EXIT_CODE: '7' },
      secrets: ['hunter2hunter2']
    });
    expect(res.code).toBe(7);
    expect(logs.join('\n')).not.toContain('hunter2hunter2');
    expect(logs.join('\n')).toContain('[REDACTED]');
  });

  it('reports a missing executable as code -1', async () => {
    const res = await new ProcessRunner().run({ cmd: path.join(__dirname, 'no-such-binary'), args: [] });
    expect(res.code).toBe(-1);
    expect(res.stderrTail).toContain('spawn failed');
  });

  it('kills the child and its grandchild on abort within 5 s', async () => {
    const ac = new AbortController();
    const pids: { child: number; grandchild: number }[] = [];
    const runner = new ProcessRunner();
    const p = runner.run({
      cmd: process.execPath,
      args: [fx('grandchild.cjs')],
      signal: ac.signal,
      onJson: (o) => {
        if (o.type === 'pids') {
          pids.push({ child: o.child as number, grandchild: o.grandchild as number });
          ac.abort();
        }
      }
    });
    const t0 = Date.now();
    const res = await p;
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(res.aborted).toBe(true);
    expect(res.code).toBeNull();
    const [ids] = pids;
    expect(ids).toBeDefined();
    await new Promise((r) => setTimeout(r, 300));
    expect(alive(ids!.child)).toBe(false);
    expect(alive(ids!.grandchild)).toBe(false);
  });

  it('does not start when the signal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const res = await new ProcessRunner().run({ cmd: process.execPath, args: ['-e', '1'], signal: ac.signal });
    expect(res.aborted).toBe(true);
  });
});
