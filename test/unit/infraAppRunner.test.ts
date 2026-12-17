import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { TaskHandle, TaskHost } from '../../src/core/ports';
import { AppRunner } from '../../src/infra/appRunner';

const log = { debug() {}, info() {}, warn() {}, error() {} };
const sig = (): AbortSignal => new AbortController().signal;

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(undefined)))));
});

async function listen(handler: http.RequestListener): Promise<{ url: string; server: http.Server }> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

class FakeHost implements TaskHost {
  trusted = true;
  started: string[] = [];
  stops = 0;
  isTrusted(): boolean {
    return this.trusted;
  }
  private handle(label: string): TaskHandle {
    this.started.push(label);
    return { stop: () => Promise.resolve(void this.stops++) };
  }
  runTask(label: string): Promise<TaskHandle> {
    return Promise.resolve(this.handle(`task:${label}`));
  }
  startLaunch(name: string): Promise<TaskHandle> {
    return Promise.resolve(this.handle(`launch:${name}`));
  }
}

const make = (host: FakeHost, trusted = true) => new AppRunner({ taskHost: host, isTrusted: () => trusted, log, pollMs: 30 });

describe('AppRunner', () => {
  it('url mode makes one request and stops nothing', async () => {
    let hits = 0;
    const { url } = await listen((_q, r) => {
      hits++;
      r.end('ok');
    });
    const host = new FakeHost();
    const app = await make(host).start({ mode: 'url', url }, sig());
    expect(app.baseUrl).toBe(url);
    expect(hits).toBe(1);
    await app.stop();
    expect(host.started).toEqual([]);
    expect(host.stops).toBe(0);
  });

  it('url mode fails when nothing answers', async () => {
    const { url, server } = await listen((_q, r) => r.end());
    await new Promise((r) => server.close(r));
    await expect(make(new FakeHost()).start({ mode: 'url', url }, sig())).rejects.toMatchObject({ code: 'APP_NOT_READY' });
  });

  it('task mode starts the task, polls readyWhen until it answers and stops only its own task', async () => {
    let hits = 0;
    const { url } = await listen((q, r) => {
      if (q.url === '/health') {
        hits++;
        r.statusCode = hits < 4 ? 503 : 200;
      }
      r.end();
    });
    const host = new FakeHost();
    const app = await make(host).start({ mode: 'task', task: 'dev', url, readyWhen: `${url}/health`, timeoutSeconds: 10 }, sig());
    expect(host.started).toEqual(['task:dev']);
    expect(hits).toBeGreaterThanOrEqual(4);
    expect(app.baseUrl).toBe(url);
    await app.stop();
    await app.stop();
    expect(host.stops).toBe(1);
  });

  it('launch mode uses the launch configuration and derives baseUrl from readyWhen', async () => {
    const { url } = await listen((_q, r) => r.end());
    const host = new FakeHost();
    const app = await make(host).start({ mode: 'launch', launch: 'Run app', readyWhen: `${url}/x` }, sig());
    expect(host.started).toEqual(['launch:Run app']);
    expect(app.baseUrl).toBe(url);
  });

  it('times out, stops what it started and reports', async () => {
    const { url, server } = await listen((_q, r) => r.end());
    await new Promise((r) => server.close(r));
    const host = new FakeHost();
    const t0 = Date.now();
    await expect(make(host).start({ mode: 'task', task: 'dev', url, timeoutSeconds: 1 }, sig())).rejects.toMatchObject({ code: 'APP_NOT_READY' });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(host.stops).toBe(1);
  });

  it('abort stops the task', async () => {
    const { url, server } = await listen((_q, r) => r.end());
    await new Promise((r) => server.close(r));
    const host = new FakeHost();
    const ac = new AbortController();
    const p = make(host).start({ mode: 'task', task: 'dev', url, timeoutSeconds: 30 }, ac.signal);
    setTimeout(() => ac.abort(), 100);
    await expect(p).rejects.toMatchObject({ code: 'ABORTED' });
    expect(host.stops).toBe(1);
  });

  it('refuses in an untrusted workspace and starts nothing', async () => {
    const host = new FakeHost();
    await expect(make(host, false).start({ mode: 'task', task: 'dev', url: 'http://127.0.0.1:1' }, sig())).rejects.toMatchObject({ code: 'UNTRUSTED' });
    const host2 = new FakeHost();
    host2.trusted = false;
    await expect(make(host2).start({ mode: 'url', url: 'http://127.0.0.1:1' }, sig())).rejects.toMatchObject({ code: 'UNTRUSTED' });
    expect(host.started).toEqual([]);
  });

  it('needs a task name and a URL', async () => {
    await expect(make(new FakeHost()).start({ mode: 'task', url: 'http://127.0.0.1:1' }, sig())).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(make(new FakeHost()).start({ mode: 'task', task: 'x' }, sig())).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });
});

describe('AppRunner bad input (A-16)', () => {
  it('reports a bad readyWhen as BAD_INPUT, not a TypeError', async () => {
    const r = new AppRunner({ taskHost: new FakeHost(), isTrusted: () => true, log });
    await expect(r.start({ mode: 'url', url: '', readyWhen: 'not a url' }, sig())).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });
});