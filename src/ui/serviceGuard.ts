// One guard around the JobServiceApi, applied once in composition (A-06, A-07).
//  - Workspace Trust: in an untrusted workspace nothing that calls a model, runs <runtime>/*.mjs or runs a task starts.
//    Browsing existing jobs, editing a draft and pausing or cancelling stay allowed.
//  - Preflight (R1.5): a build, resume or rebuild does not start while a required setup item fails.
// No `vscode` import: the toasts come in through `onBlocked`, so every rule is unit tested.
import type { JobServiceApi } from '../app/jobServiceApi';
import type { Logger, SetupItem, SetupPort } from '../core/ports';
import type { Brief } from '../core/schemas';
import { needsRunChoice } from './briefChecks';
import { TRUST_FEATURES, untrustedText } from './trustText';

/** Why a call did not start. `reported` is true when `onBlocked` already showed the reason, so callers must not show it again. */
export class BlockedError extends Error {
  constructor(
    message: string,
    readonly reported: boolean
  ) {
    super(message);
    this.name = 'BlockedError';
  }
}

export type Blocked = { kind: 'untrusted'; feature: string; message: string } | { kind: 'setup'; message: string; item: SetupItem } | { kind: 'config'; message: string };

export interface GuardDeps {
  isTrusted(): boolean;
  /** The text of the director-cut.yaml problem while the file has errors. Nothing that starts work runs then (R2.5). */
  configError?(): string | undefined;
  /** Undefined when the stack has no setup port (the check is then skipped). */
  setup(): SetupPort | undefined;
  /** Shows the reason to the user (one toast). When absent the BlockedError carries the text for the caller to show. */
  onBlocked?(blocked: Blocked): void;
  log: Logger;
  /**
   * R3.5: called with a draft's brief when look is eal and nothing says how to run the app. Returns the brief to use,
   * or undefined when the user cancelled (the job stays a draft).
   */
  resolveRun?(brief: Brief): Promise<Brief | undefined>;
}

/** Methods that call a model, run a runtime script or run a task, and the feature name the user reads. */
export const TRUST_GATED: Readonly<Record<string, string>> = {
  createJob: TRUST_FEATURES.model,
  startUnderstanding: TRUST_FEATURES.model,
  askAi: TRUST_FEATURES.model,
  chatSend: TRUST_FEATURES.model,
  confirmStoryboard: TRUST_FEATURES.build,
  startBuilding: TRUST_FEATURES.build,
  resume: TRUST_FEATURES.build,
  rebuild: TRUST_FEATURES.build,
  feedback: TRUST_FEATURES.build,
  editNarration: TRUST_FEATURES.build,
  reviewScene: TRUST_FEATURES.model,
  makeFinalCut: TRUST_FEATURES.build,
  signIn: TRUST_FEATURES.signIn
};

/** Methods that start scene work or a render, which needs the runtime. */
export const PREFLIGHT_GATED: ReadonlySet<string> = new Set(['confirmStoryboard', 'startBuilding', 'resume', 'rebuild', 'feedback', 'editNarration', 'makeFinalCut']);

/** The text shown for a failing required item: what is wrong and the exact fix. */
export function setupBlockedText(item: SetupItem): string {
  const fix = item.fixCommand ? ` Fix: ${item.fixCommand}` : item.fixAction ? ' Open Check Setup to fix it.' : '';
  return `The build cannot start: ${item.label} is not ready. ${item.detail}${fix}`.replace(/\s+/g, ' ').trim();
}

export function guardService(target: JobServiceApi, deps: GuardDeps): JobServiceApi {
  const block = (b: Blocked): never => {
    deps.onBlocked?.(b);
    throw new BlockedError(b.message, deps.onBlocked !== undefined);
  };

  async function preflight(method: string, args: unknown[]): Promise<void> {
    const port = deps.setup();
    if (!port) return;
    if (method === 'resume') {
      // A job that is still writing its storyboard needs no runtime.
      const id = typeof args[0] === 'string' ? args[0] : '';
      const job = (await target.listJobs()).jobs.find((j) => j.id === id);
      if (job && (job.status === 'understanding' || job.status === 'draft')) return;
    }
    let first: SetupItem | undefined;
    try {
      first = (await port.check()).items.find((i) => i.required && i.state === 'fail');
    } catch (err) {
      deps.log.warn(`Setup check failed before ${method}: ${err instanceof Error ? err.message : String(err)}. Continuing.`);
      return;
    }
    if (first) block({ kind: 'setup', message: setupBlockedText(first), item: first });
  }

  async function chooseRun(id: string): Promise<void> {
    if (!deps.resolveRun) return;
    const { brief } = await target.getJobView(id, { toWebviewUri: (p) => p });
    if (!needsRunChoice(brief)) return;
    const next = await deps.resolveRun(brief);
    if (!next) throw new BlockedError('The video was not started. Add run settings or switch to staged screens, then press Start.', false);
    if (next !== brief) await target.saveBrief(id, next);
  }

  return new Proxy(target, {
    get(t, prop) {
      const value: unknown = Reflect.get(t, prop, t);
      if (typeof prop !== 'string' || typeof value !== 'function') return value;
      const call = (value as (...a: unknown[]) => unknown).bind(t);
      const feature = TRUST_GATED[prop];
      const needsSetup = PREFLIGHT_GATED.has(prop);
      if (!feature && !needsSetup) return call;
      return async (...args: unknown[]): Promise<unknown> => {
        const configError = deps.configError?.();
        if (configError) block({ kind: 'config', message: configError });
        if (feature && !deps.isTrusted()) block({ kind: 'untrusted', feature, message: untrustedText(feature) });
        if (needsSetup) await preflight(prop, args);
        if (prop === 'startUnderstanding') await chooseRun(typeof args[0] === 'string' ? args[0] : '');
        return call(...args);
      };
    }
  });
}
