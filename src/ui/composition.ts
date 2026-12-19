// Builds the real stack: config -> JobStore -> Ports (infra) -> ModelClient -> JobService.
// The agent, infra and app factories are passed in (by src/extension.ts, which is not layer-restricted),
// so the ui layer never imports those layers' code and tests can pass fakes.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { ModelClient } from '../agent/modelClient';
import type { CreateJobService, JobServiceApi, SceneSettings } from '../app/jobServiceApi';
import { authStatePathOf, dataRootOf, defaultLoaded, runtimeRootOf, type LoadedConfig } from '../core/config';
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
  /** The setting directorsCut.model.default: the model used until the user picks one. */
  defaultModel?: () => ModelRef | undefined;
  /** Scene quality and critic settings, read on every use. */
  settings?: () => SceneSettings;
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
  /** Set when director-cut.yaml has errors: browsing works, nothing that starts work does (R2.5, D-18). */
  configError?: string;
  dispose(): void;
}

/**
 * Wires the layers. A project that already has a data folder gets its .gitignore refreshed on every start (R1, R2, A-09,
 * A-25). A project that has none gets nothing: the folder, its .gitignore and the root block are made just before the
 * first job is created or the runtime is installed, so a project that never uses Director's Cut never sees a
 * `.director-cut` folder. Throws when the config has errors, so the caller can show one clear message.
 */
export async function buildStack(input: StackInput): Promise<Stack> {
  const { workspaceRoot, factories } = input;
  // A bad director-cut.yaml does not stop the stack (D-18): the jobs stay visible on the default paths, the guard refuses
  // everything that starts work, and the caller shows the reason.
  let configError: string | undefined;
  if (input.loaded.hasErrors) {
    const first = input.loaded.diagnostics.find((d) => d.severity === 'error');
    configError = `director-cut.yaml has errors (line ${(first?.line ?? 0) + 1}: ${first?.message ?? 'see Problems'}). Fix them and it restarts by itself.`;
  }
  const loaded = configError ? defaultLoaded() : input.loaded;
  const config = loaded.config;
  const dataRoot = dataRootOf(config, workspaceRoot);
  const runtimeRoot = runtimeRootOf(config, workspaceRoot);
  const authStatePath = authStatePathOf(config, workspaceRoot);
  const trusted = input.isTrusted();
  let dataReady = false;
  const prepareData = async (): Promise<void> => {
    if (dataReady || !input.isTrusted()) return;
    await refreshGitignores({ workspaceRoot, dataRoot, authStatePath, runtimeRoot, config, warn: (m) => input.log.warn(m) });
    dataReady = true;
  };
  // Only a project that already uses Director's Cut is touched at start-up.
  if (trusted && (await fsp.stat(dataRoot).then((s) => s.isDirectory(), () => false))) await prepareData();
  // Masked everywhere (R20, A-11): .env values, and the stored OpenAI and ElevenLabs keys (read only in a trusted workspace).
  const secrets = await refreshSecrets({ root: workspaceRoot, redactor: input.redactor, secrets: input.secrets, trusted, log: input.log });

  const store = new JobStore({ dataRoot, beforeCreate: prepareData });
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
    isTrusted: input.isTrusted,
    prepareData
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
    ...(input.roleOverrides ? { roleOverrides: input.roleOverrides } : {}),
    ...(input.defaultModel ? { defaultModel: input.defaultModel } : {}),
    ...(input.settings ? { settings: input.settings } : {})
  });

  // One guard for every entry point (commands, panel, chat): Workspace Trust and the setup preflight (A-06, A-07).
  const service = guardService(rawService, {
    isTrusted: input.isTrusted,
    configError: () => configError,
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
    ...(configError ? { configError } : {}),
    dispose: () => {
      offStore();
      rawService.dispose();
    }
  };
}
