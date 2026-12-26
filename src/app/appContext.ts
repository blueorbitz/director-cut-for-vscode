// Shared wiring for the app layer: one place that builds the model picker, tool registry, agent
// runner, chat thread and event bus from JobServiceDeps. The orchestrator and the service both use it.
import path from 'node:path';
import type { ChatModel } from '../agent/modelClient';
import { ModelError } from '../agent/modelClient';
import { ContextBuilder } from '../agent/contextBuilder';
import { ModelPicker, type Role } from '../agent/modelPicker';
import { rolePromptFor } from '../agent/prompts';
import { AgentRunner, type RunResult } from '../agent/runner';
import { ToolRegistry } from '../agent/toolRegistry';
import { registerAllTools } from '../agent/tools';
import type { AgentEvent, Fetcher, ToolEnv } from '../agent/tools/env';
import { defaultFetcher } from '../agent/tools/exploreUrl';
import { systemClock, type Clock } from '../core/clock';
import { authStatePathOf, dataRootOf, runtimeRootOf, type LoadedConfig } from '../core/config';
import type { JobStore } from '../core/jobStore';
import type { Logger } from '../core/ports';
import { Redactor } from '../core/redact';
import { classifyUrl } from '../core/urlSafety';
import { DEFAULT_SCENE_SETTINGS, type JobEvent, type JobServiceDeps, type SceneSettings, type Unsubscribe } from './jobServiceApi';
import { ChatThread } from './chatThread';

/** Extras for tests. The extension passes none of them. */
export interface ServiceOptions {
  fetcher?: Fetcher;
  /** Backoff sleep for model retries. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  clock?: Clock;
  /** Per-scene wait after a type error loop, for tests that want it instant. */
  maxTypecheckRetries?: number;
}

export class EventBus {
  private readonly listeners = new Set<(e: JobEvent) => void>();

  on(listener: (e: JobEvent) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(e: JobEvent): void {
    for (const l of [...this.listeners]) {
      try {
        l(e);
      } catch {
        // a listener must never break the pipeline
      }
    }
  }
}

export interface AppContext {
  readonly deps: JobServiceDeps;
  readonly store: JobStore;
  readonly log: Logger;
  readonly clock: Clock;
  readonly redactor: Redactor;
  readonly picker: ModelPicker;
  readonly registry: ToolRegistry;
  readonly runner: AgentRunner;
  readonly toolEnv: ToolEnv;
  readonly chat: ChatThread;
  readonly bus: EventBus;
  readonly options: ServiceOptions;
  /** The scene quality and critic settings as they are now. */
  readonly settings: () => SceneSettings;
  /** Events raised by tools while a run is going: used to learn that a URL needs confirmation. */
  readonly agentEvents: Array<(e: AgentEvent) => void>;
  /**
   * The configuration for work on a job. A job that is running keeps the copy taken when its run started (D-7): editing
   * director-cut.yaml or granting trust changes only what starts afterwards. Jobs that are not running see the newest.
   */
  configOf(jobId: string): LoadedConfig;
  /** Takes the copy for a run that starts now. Does nothing when the job already has one. */
  freezeConfig(jobId: string): void;
  /** Drops the copy when nothing runs for the job any more. */
  releaseConfig(jobId: string): void;
  /** The newest configuration, for work that starts from now on. */
  setConfig(next: LoadedConfig): void;
  emit(jobId: string, kind: JobEvent['kind'], message?: string, percent?: number): void;
}

/**
 * The run URLs that may skip the third-party confirmation: loopback only (A-26). director-cut.yaml can come from a
 * cloned repo, so a run.url on another host must be allowed by the user like any other site.
 */
export function trustedRunUrls(urls: ReadonlyArray<string | undefined>): string[] {
  return urls.filter((u): u is string => !!u && classifyUrl(u).kind === 'local');
}

/** Hosts the user's own config names: the app under test and the sign-in page. Never filled from a model (A-01, A-26). */
function ownHostsOfConfig(config: LoadedConfig): string[] {
  return [config.config.run.url, config.config.auth.site].filter((u): u is string => !!u);
}

/** Paths the tools never read: the sign-in file itself, the auth folder, and the runtime (A-19). */
function denyDirsOf(config: LoadedConfig, workspaceRoot: string): string[] {
  const c = config.config;
  return [authStatePathOf(c, workspaceRoot), path.join(dataRootOf(c, workspaceRoot), 'auth'), runtimeRootOf(c, workspaceRoot)];
}

export function describeModelError(err: unknown): string {
  if (err instanceof ModelError) {
    switch (err.kind) {
      case 'consent':
        return `The model needs your permission before it can be used. ${err.message}`;
      case 'quota':
        return `The model's quota or rate limit was reached. ${err.message} Wait, or pick another model, then resume.`;
      case 'provider':
        return `The model provider had a problem. ${err.message}`;
      case 'policy':
        return `The model refused the request. ${err.message}`;
      case 'contextTooLong':
        return `The request is longer than the model's context window. Pick a model with a larger window or shorten the brief, then resume. ${err.message}`;
      case 'noModel':
        return err.message;
      case 'noTools':
        return err.message;
      case 'cancelled':
        return 'Cancelled.';
      default:
        return err.message;
    }
  }
  return (err as Error)?.message ?? String(err);
}

export function createAppContext(deps: JobServiceDeps, options: ServiceOptions = {}): AppContext {
  const clock = options.clock ?? systemClock;
  const redactor = new Redactor();
  redactor.addLiterals(deps.secrets ?? []);
  const bus = new EventBus();
  const emit = (jobId: string, kind: JobEvent['kind'], message?: string, percent?: number): void =>
    bus.emit({ jobId, kind, ...(message ? { message } : {}), ...(percent !== undefined ? { percent } : {}) });
  const agentEvents: Array<(e: AgentEvent) => void> = [];

  const picker = new ModelPicker({
    client: deps.modelClient,
    storage: deps.storage,
    pickUi: deps.pickModelUi,
    log: deps.log,
    ...(deps.roleOverrides ? { roleOverrides: deps.roleOverrides } : {}),
    ...(deps.defaultModel ? { defaultModel: deps.defaultModel } : {})
  });

  const toolEnv: ToolEnv = {
    store: deps.store,
    workspaceRoot: deps.workspaceRoot,
    redactor,
    fetcher: options.fetcher ?? defaultFetcher,
    denyDirs: denyDirsOf(deps.config, deps.workspaceRoot),
    ownHosts: ownHostsOfConfig(deps.config),
    emit: (e) => {
      if (e.kind === 'needUrlConfirm') emit(e.jobId, 'needUrlConfirm', e.url ?? e.message);
      else if (e.kind === 'aiChange') emit(e.jobId, 'aiChange', e.message);
      else if (e.kind === 'storyboard') emit(e.jobId, 'storyboard', e.message);
      else if (e.kind === 'queued') emit(e.jobId, 'progress', e.message);
      for (const l of [...agentEvents]) l(e);
    }
  };

  const registry = new ToolRegistry({ jobStatus: async (id) => (await deps.store.get(id)).status, redact: (t) => redactor.redact(t) });
  registerAllTools(registry, toolEnv);

  const chat = new ChatThread(deps.store, clock, (t) => redactor.redact(t), (jobId) => emit(jobId, 'chat'));

  const runner = new AgentRunner({
    client: deps.modelClient,
    registry,
    context: new ContextBuilder(deps.modelClient),
    store: deps.store,
    log: deps.log,
    redact: (t) => redactor.redact(t),
    clock,
    onActivity: (jobId, line) => {
      // The same line goes to the Output channel, so what runs at the back is visible there too.
      deps.log.info(`[${jobId}${line.sceneId ? `/${line.sceneId}` : ''}] ${line.role}: ${line.text}`);
      void deps.store.appendLog(jobId, 'activity.jsonl', { at: clock.iso(), ...line }).catch(() => undefined);
    },
    onRow: (row) => {
      void chat.appendRun(row).catch((err: Error) => deps.log.warn(`Could not write a chat row: ${err.message}`));
    },
    ...(options.sleep ? { sleep: options.sleep } : {})
  });

  let current = deps.config;
  const frozen = new Map<string, LoadedConfig>();
  const configOf = (jobId: string): LoadedConfig => frozen.get(jobId) ?? current;
  const freezeConfig = (jobId: string): void => {
    if (!frozen.has(jobId)) frozen.set(jobId, structuredClone(current));
  };
  const releaseConfig = (jobId: string): void => {
    frozen.delete(jobId);
  };
  const setConfig = (next: LoadedConfig): void => {
    current = next;
    // New paths are denied to the tools at once; the old ones stay denied while a job still runs on them.
    for (const d of denyDirsOf(next, deps.workspaceRoot)) {
      if (!toolEnv.denyDirs.includes(d)) toolEnv.denyDirs.push(d);
    }
    toolEnv.ownHosts = ownHostsOfConfig(next);
  };

  const settings = (): SceneSettings => deps.settings?.() ?? DEFAULT_SCENE_SETTINGS;
  return { deps, store: deps.store, log: deps.log, clock, redactor, picker, registry, runner, toolEnv, chat, bus, options, settings, agentEvents, configOf, freezeConfig, releaseConfig, setConfig, emit };
}

export interface RoleRun {
  role: Role;
  task: string;
  jobId: string;
  sceneId?: string;
  signal: AbortSignal;
  /** The model the user picked in the UI, when there is one. */
  model?: ChatModel;
  label?: string;
  /** The kind of the scene being built (record, faux, card): the scene builder gets a prompt that fits it. */
  sceneKind?: string;
  snapshot?: string;
  sceneFiles?: Array<{ path: string; text: string }>;
  chatLines?: string[];
  onText?: (t: string) => void;
  mustFinish?: { done: () => boolean | Promise<boolean>; nudge: string; nudges?: number };
  readBudget?: number;
  /**
   * Runs once the model is picked, before the first call: adds text to the task and pictures to the first message. The
   * scene builder uses it to send the user's screenshots to a model that sees, or notes on them to one that does not.
   */
  prepare?: (model: ChatModel) => Promise<{ task?: string; images?: Array<{ mime: 'image/jpeg' | 'image/png'; base64: string }> }>;
}

/** Picks the model for the role and runs it. */
export async function runRole(ctx: AppContext, r: RoleRun): Promise<RunResult> {
  const model = await ctx.picker.pick({ ...(r.model ? { requestModel: r.model } : {}), role: r.role });
  const extra = r.prepare ? await r.prepare(model) : {};
  return ctx.runner.run({
    role: r.role,
    task: extra.task ? `${r.task}\n${extra.task}` : r.task,
    ...(extra.images?.length ? { images: extra.images } : {}),
    jobId: r.jobId,
    ...(r.sceneId ? { sceneId: r.sceneId } : {}),
    model,
    signal: r.signal,
    rolePrompt: rolePromptFor(r.role, r.sceneKind ? { kind: r.sceneKind } : {}),
    ...(r.label ? { label: r.label } : {}),
    ...(r.onText ? { onText: r.onText } : {}),
    ...(r.mustFinish ? { mustFinish: r.mustFinish } : {}),
    ...(r.readBudget !== undefined ? { readBudget: r.readBudget } : {}),
    context: {
      ...(r.snapshot ? { snapshot: r.snapshot } : {}),
      ...(r.sceneFiles ? { sceneFiles: r.sceneFiles } : {}),
      ...(r.chatLines ? { chat: r.chatLines } : {})
    }
  });
}
