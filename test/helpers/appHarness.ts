// Builds JobServiceDeps from fakes, for the app and orchestrator tests.
import { vi } from 'vitest';
import type { ChatModel } from '../../src/agent/modelClient';
import type { ServiceOptions } from '../../src/app/appContext';
import type { JobServiceDeps } from '../../src/app/jobServiceApi';
import { defaultLoaded, dataRootOf } from '../../src/core/config';
import type { LoadedConfig } from '../../src/core/config';
import { JobStore } from '../../src/core/jobStore';
import type { JobStoreOptions } from '../../src/core/jobStore';
import type { KeyValueStore } from '../../src/core/ports';
import type { Brief, Scene } from '../../src/core/schemas';
import { makeBrief } from './fixtures';
import { FakeModelClient, makeModel } from './fakeModel';
import { FakePorts } from './fakePorts';
import { makeTempDir } from './tmp';

export interface Harness {
  workspaceRoot: string;
  store: JobStore;
  client: FakeModelClient;
  ports: FakePorts;
  deps: JobServiceDeps;
  options: ServiceOptions;
  storage: KeyValueStore & { data: Map<string, unknown> };
  model: ChatModel;
  logs: { warn: string[]; error: string[] };
  sleeps: number[];
}

export function makeHarness(
  over: { config?: (c: LoadedConfig) => void; storeOptions?: Partial<JobStoreOptions>; workspaceRoot?: string; models?: ChatModel[] } = {}
): Harness {
  const workspaceRoot = over.workspaceRoot ?? makeTempDir('dc-app-');
  const config = defaultLoaded();
  over.config?.(config);
  const store = new JobStore({ dataRoot: dataRootOf(config.config, workspaceRoot), ...over.storeOptions });
  const model = makeModel();
  const client = new FakeModelClient(over.models ?? [model]);
  const ports = new FakePorts();
  const data = new Map<string, unknown>();
  const storage = {
    data,
    get: <T>(k: string) => data.get(k) as T | undefined,
    set: async (k: string, v: unknown) => {
      data.set(k, v);
    }
  };
  const logs = { warn: [] as string[], error: [] as string[] };
  const sleeps: number[] = [];
  const deps: JobServiceDeps = {
    store,
    config,
    workspaceRoot,
    ports: ports.asPorts(),
    modelClient: client,
    pickModelUi: vi.fn(async (models: ChatModel[]) => models[0]),
    storage,
    log: { debug() {}, info() {}, warn: (m) => logs.warn.push(m), error: (m) => logs.error.push(m) },
    secrets: []
  };
  const options: ServiceOptions = {
    sleep: async (ms) => {
      sleeps.push(ms);
    }
  };
  return { workspaceRoot, store, client, ports, deps, options, storage, model, logs, sleeps };
}

// ---------------------------------------------------------------- job helpers


export function fauxScenes(n = 3): Scene[] {
  return Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, title: `Scene ${i + 1}`, kind: 'faux' as const, seconds: 8, narration: `Idea for scene ${i + 1}.` }));
}

/** A job with a saved storyboard, still waiting for the user to confirm. */
export async function jobInReview(h: Harness, scenes: Scene[] = fauxScenes(3), brief: Brief = makeBrief({ source: { type: 'none', value: '' } })): Promise<string> {
  const job = await h.store.create({ title: 'Demo', brief });
  await h.store.transition(job.id, 'understanding', 'ui');
  await h.store.saveStoryboard(job.id, scenes, 'crew');
  await h.store.transition(job.id, 'storyboard_review', 'agent');
  return job.id;
}

/** A job the user has confirmed: status building, scenes pending, nothing running yet. */
export async function jobBuilding(h: Harness, scenes: Scene[] = fauxScenes(3), brief?: Brief): Promise<string> {
  const id = await jobInReview(h, scenes, brief);
  await h.store.transition(id, 'building', 'ui');
  return id;
}