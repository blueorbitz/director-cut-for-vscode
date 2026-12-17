// Builds the real stack: config -> JobStore -> Ports (infra) -> ModelClient -> JobService.
// The agent, infra and app factories are passed in (by src/extension.ts, which is not layer-restricted),
// so the ui layer never imports those layers' code and tests can pass fakes.
import path from 'node:path';
import type { ModelClient } from '../agent/modelClient';
import type { CreateJobService, JobServiceApi } from '../app/jobServiceApi';
import { authStatePathOf, dataRootOf, runtimeRootOf, type LoadedConfig } from '../core/config';
import { writeJsonAtomic } from '../core/fsAtomic';
import { JobStore } from '../core/jobStore';
import type { KeyValueStore, Logger, Ports, SecretStore, TaskHost } from '../core/ports';
import type { Brief } from '../core/schemas';
import type { Redactor } from '../core/redact';
import type { ChatModel } from '../agent/modelClient';
import type { ModelRef, Role } from '../agent/modelPicker';
import type { InfraOptions } from '../infra';
import { refreshGitignores } from './rootGitignore';
import { guardService, type Blocked } from './serviceGuard';
import { refreshSecrets } from './workspaceSecrets';

export interface Factories {
  createInfra(opts: InfraOptions): Ports;
  createJobService: CreateJobService;
  createModelClient(): ModelClient;
}

export interface StackInput {
  workspaceRoot: string;
  extensionPath: string;
  loaded: LoadedConfig;
  factories: Factories;
  log: Logger;
  redactor: Redactor;
  storage: KeyValueStore;
  secrets: SecretStore;
  taskHost: TaskHost;
  isTrusted: () => boolean;
  pickModelUi: (models: ChatModel[]) => Promise<ChatModel | undefined>;
  /** Per-role models from the setting directorsCut.model.roleOverrides, read on every run (R16.6). */
  roleOverrides?: () => Partial<Record<Role, ModelRef>>;
  /** Shows why a call did not start (untrusted workspace, failed setup check). Without it the thrown BlockedError carries the text. */
  onBlocked?: (blocked: Blocked) => void;
  /** R3.5: asks what to do when look is real and there is no way to run the app. */
  resolveRun?: (brief: Brief) => Promise<Brief | undefined>;
  /** Tool paths from the settings directorsCut.ffmpegPath and directorsCut.voice.piperPath. Empty values are ignored. */
  tools?: { ffmpegPath?: string; ffprobePath?: string; piperPath?: string };
}

export interface Stack {
  service: JobServiceApi;
  ports: Ports;
  store: JobStore;
  modelClient: ModelClient;
  dataRoot: string;
  dispose(): void;
}

/**
 * Wires the layers. In a trusted workspace it first creates the data folder and refreshes its .gitignore on every start
 * (R1, R2, A-09, A-25). Throws when the config has errors, so the caller can show one clear message.
 */
export async function buildStack(input: StackInput): Promise<Stack> {
  const { loaded, workspaceRoot, factories } = input;
  if (loaded.hasErrors) {
    const first = loaded.diagnostics.find((d) => d.severity === 'error');
    throw new Error(`director-cut.yaml has errors (line ${(first?.line ?? 0) + 1}: ${first?.message ?? 'see Problems'}). Fix them and it restarts by itself.`);
  }
  const config = loaded.config;
  const dataRoot = dataRootOf(config, workspaceRoot);
  const runtimeRoot = runtimeRootOf(config, workspaceRoot);
  const authStatePath = authStatePathOf(config, workspaceRoot);
  const trusted = input.isTrusted();
  if (trusted) {
    await refreshGitignores({ workspaceRoot, dataRoot, authStatePath, runtimeRoot, config, warn: (m) => input.log.warn(m) });
  }
  // Masked everywhere (R20, A-11): .env values, and the stored OpenAI and ElevenLabs keys (read only in a trusted workspace).
  const secrets = await refreshSecrets({ root: workspaceRoot, redactor: input.redactor, secrets: input.secrets, trusted, log: input.log });

  const store = new JobStore({ dataRoot });
  const tools = input.tools ?? {};
  const ports = factories.createInfra({
    workspaceRoot,
    extensionPath: input.extensionPath,
    runtimeRoot,
    authStatePath,
    config,
    ...(tools.ffmpegPath ? { ffmpegPath: tools.ffmpegPath } : {}),
    ...(tools.ffprobePath ? { ffprobePath: tools.ffprobePath } : {}),
    ...(tools.piperPath ? { piperPath: tools.piperPath } : {}),
    taskHost: input.taskHost,
    secrets: input.secrets,
    log: input.log,
    isTrusted: input.isTrusted
  });
  const modelClient = factories.createModelClient();
  const rawService = factories.createJobService({
    store,
    config: loaded,
    workspaceRoot,
    ports,
    modelClient,
    pickModelUi: input.pickModelUi,
    storage: input.storage,
    log: input.log,
    secrets,
    ...(input.roleOverrides ? { roleOverrides: input.roleOverrides } : {})
  });

  // One guard for every entry point (commands, panel, chat): Workspace Trust and the setup preflight (A-06, A-07).
  const service = guardService(rawService, {
    isTrusted: input.isTrusted,
    setup: () => ports.setup,
    log: input.log,
    ...(input.onBlocked ? { onBlocked: input.onBlocked } : {}),
    ...(input.resolveRun ? { resolveRun: input.resolveRun } : {})
  });

  // Frozen copy: each job keeps the config it was created with, whatever happens to director-cut.yaml later (R2).
  const offStore = store.onDidChange((e) => {
    if (e.kind !== 'created') return;
    writeJsonAtomic(path.join(store.jobDir(e.jobId), 'config.frozen.json'), config).catch((err: unknown) =>
      input.log.warn(`Could not save the frozen config for ${e.jobId}: ${err instanceof Error ? err.message : String(err)}`)
    );
  });
  return {
    service,
    ports,
    store,
    modelClient,
    dataRoot,
    dispose: () => {
      offStore();
      rawService.dispose();
    }
  };
}
