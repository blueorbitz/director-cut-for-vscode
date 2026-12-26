// Routes one validated webview message to the right JobServiceApi call. No `vscode` import: the
// dialogs and editors it needs come in through PanelActions, so every route is unit tested.
// Gate messages (confirm, accept, pause, resume, cancel, finalCut, allowUrl) reach the service only from here,
// and here is reached only from a webview this extension created (R14).
import type { ChatModel } from '../agent/modelClient';
import type { JobServiceApi } from '../app/jobServiceApi';
import type { Logger } from '../core/ports';
import { ProtocolError, parseViewMessage, type ViewToHost } from '../shared/protocol';
import { BlockedError } from './serviceGuard';
import { TRUST_FEATURES } from './trustText';

export interface PanelActions {
  /** Modal warning for a third-party URL. Resolves true only when the user allows. */
  confirmThirdParty(jobId: string, url: string): Promise<boolean>;
  /** After a sign-in browser opened: shows 'I am signed in, save session'. */
  offerSignedIn(jobId: string): void;
  finalCut(jobId: string): Promise<void>;
  /** Asks, then deletes the scene files of the old video format so the scenes can be rebuilt. */
  deleteOldScenes(jobId: string): Promise<void>;
  compareStoryboards(jobId: string, a: number, b: number): Promise<void>;
  compareVersions(jobId: string, sceneId: string, a: number, b: number): Promise<void>;
  openSceneFile(jobId: string, sceneId: string): Promise<void>;
  openPreviewLarge(jobId: string, sceneId: string): Promise<void>;
  /** Opens critic-<n>.json of the shown version in the editor. */
  openCriticLog(jobId: string, sceneId: string, n: number): Promise<void>;
  /** Copies the prompt the critic was given (system text and checklist) to the clipboard. */
  copyCriticPrompt(jobId: string, sceneId: string, n: number): Promise<void>;
  /** Lets the user pick the critic model for this job. Models marked no vision are listed last and cannot be picked. */
  pickCriticModel(jobId: string): Promise<void>;
  /**
   * True when the crew has a model: the picked one or the default. Otherwise asks the user now, while they are
   * looking, so a background run never waits on a model picker nobody sees.
   */
  ensureModel?(): Promise<boolean>;
  openOutput(jobId: string, name: string): Promise<void>;
  revealOutput(jobId: string): Promise<void>;
  copyOutput(jobId: string): Promise<void>;
  pickModel(): Promise<void>;
  openStoryboardJson(jobId: string): Promise<void>;
  notify(level: 'info' | 'warn' | 'error', text: string): void;
  /** True when the workspace is trusted. Otherwise shows the one message that says why the feature is off (R18.7). */
  requireTrust(feature: string): boolean;
}

export interface RouterContext {
  api: JobServiceApi;
  actions: PanelActions;
  log: Logger;
  jobId: string;
  /** Sends the current JobView to the webview. */
  pushState(): Promise<void>;
  /** Streams a chat turn to the webview. */
  chat(text: string): Promise<void>;
  /** The model the user picked, if any (passed to the first storyboard run). */
  model?: ChatModel;
  /** Replaces saveStoryboard (the storyboard editor writes the document instead). */
  saveStoryboard?: (scenes: Parameters<JobServiceApi['saveStoryboard']>[1]) => Promise<void>;
}

/** Webview messages that start model calls, scene builds or sign-in. In an untrusted workspace they stop here with one message (A-06, D-9). */
export const TRUST_BY_MESSAGE: Readonly<Record<string, string>> = {
  startUnderstanding: TRUST_FEATURES.model,
  retry: TRUST_FEATURES.model,
  askAi: TRUST_FEATURES.model,
  chatSend: TRUST_FEATURES.model,
  confirm: TRUST_FEATURES.build,
  startBuilding: TRUST_FEATURES.build,
  buildAll: TRUST_FEATURES.build,
  runQueue: TRUST_FEATURES.model,
  resume: TRUST_FEATURES.build,
  rebuild: TRUST_FEATURES.build,
  feedback: TRUST_FEATURES.build,
  editNarration: TRUST_FEATURES.build,
  reviewScene: TRUST_FEATURES.model,
  signIn: TRUST_FEATURES.signIn
};

/** Messages that start model work. */
const NEEDS_MODEL: ReadonlySet<string> = new Set(['startUnderstanding', 'retry', 'askAi', 'confirm', 'startBuilding', 'buildAll', 'runQueue', 'feedback', 'rebuild', 'editNarration', 'chatSend', 'resume']);

const SCENE_MESSAGES: readonly string[] = ['accept', 'unaccept', 'feedback', 'addRefs', 'removeRef', 'rebuild', 'editNarration', 'selectVersion', 'compareVersions', 'openSceneFile', 'openPreviewLarge', 'reviewScene', 'cancelReview', 'reviewApplied', 'openCriticLog', 'copyCriticPrompt'];

/**
 * Validates `raw` and routes it. Never throws: a bad message or a failed call is logged and reported to the user.
 * Returns true when the message was accepted and routed.
 */
export async function routeViewMessage(ctx: RouterContext, raw: unknown): Promise<boolean> {
  let msg: ViewToHost;
  try {
    msg = parseViewMessage(raw);
  } catch (err) {
    const why = err instanceof ProtocolError ? err.message : String(err);
    ctx.log.warn(`Rejected a message from the webview of job ${ctx.jobId}: ${why}`);
    return false;
  }
  try {
    if ('sceneId' in msg && typeof msg.sceneId === 'string' && SCENE_MESSAGES.includes(msg.t) && !(await sceneBelongs(ctx, msg.sceneId))) {
      ctx.log.warn(`Rejected ${msg.t}: scene ${msg.sceneId} is not in job ${ctx.jobId}.`);
      return false;
    }
    const feature = TRUST_BY_MESSAGE[msg.t];
    if (feature && !ctx.actions.requireTrust(feature)) {
      await ctx.pushState().catch(() => undefined);
      return false;
    }
    if (NEEDS_MODEL.has(msg.t) && ctx.actions.ensureModel && !(await ctx.actions.ensureModel())) {
      ctx.actions.notify('warn', 'Pick a model first: click the model chip at the top of the panel.');
      return false;
    }
    await dispatch(ctx, msg);
    return true;
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    ctx.log.error(`${msg.t} failed for job ${ctx.jobId}: ${text}`);
    // A guard that already showed its reason (untrusted workspace, setup check) is not shown twice.
    if (!(err instanceof BlockedError && err.reported)) ctx.actions.notify('error', text);
    await ctx.pushState().catch(() => undefined);
    return false;
  }
}

async function sceneBelongs(ctx: RouterContext, sceneId: string): Promise<boolean> {
  const view = await ctx.api.getJobView(ctx.jobId, { toWebviewUri: (p) => p });
  return view.storyboard?.scenes.some((s) => s.id === sceneId) ?? false;
}

async function dispatch(ctx: RouterContext, msg: ViewToHost): Promise<void> {
  const { api, actions, jobId } = ctx;
  switch (msg.t) {
    case 'ready':
    case 'refresh':
      return ctx.pushState();
    case 'setStep':
      return api.setStep(jobId, msg.step);
    case 'saveBrief':
      return api.saveBrief(jobId, msg.brief);
    case 'startUnderstanding':
      // Start saves the form first, so the user never has to press Save and then Start.
      if (msg.brief) await api.saveBrief(jobId, msg.brief);
      return api.startUnderstanding(jobId, ctx.model ? { model: ctx.model } : undefined);
    // A failed or cancelled job: save the edited brief, if any, then start again with the model the chip shows.
    case 'retry':
      if (msg.brief) await api.saveBrief(jobId, msg.brief);
      return api.reopen(jobId);
    case 'saveStoryboard':
      return ctx.saveStoryboard ? ctx.saveStoryboard(msg.scenes) : api.saveStoryboard(jobId, msg.scenes);
    case 'askAi':
      return api.askAi(jobId, msg.text, msg.sceneId);
    case 'keepAiChange':
      return api.keepAiChange(jobId);
    case 'undoAiChange':
      return api.undoAiChange(jobId);
    case 'restoreStoryboard':
      return api.restoreStoryboard(jobId, msg.version);
    case 'compareStoryboards':
      return actions.compareStoryboards(jobId, msg.a, msg.b);
    case 'confirm':
      return api.confirmStoryboard(jobId);
    case 'startBuilding':
      return api.startBuilding(jobId);
    case 'buildAll':
      return api.buildAll(jobId);
    case 'runQueue':
      return api.runQueue(jobId);
    case 'stopAi':
      return api.stopAi(jobId);
    case 'accept':
      return api.acceptScene(jobId, msg.sceneId);
    case 'unaccept':
      return api.unacceptScene(jobId, msg.sceneId);
    case 'feedback':
      return msg.images?.length ? api.feedback(jobId, msg.sceneId, msg.text, msg.images) : api.feedback(jobId, msg.sceneId, msg.text);
    case 'addRefs':
      return api.addRefs(jobId, msg.sceneId, msg.images);
    case 'removeRef':
      return api.removeRef(jobId, msg.sceneId, msg.name);
    case 'refsFromFolder':
      await api.refsFromFolder(jobId);
      return;
    case 'rebuild':
      return api.rebuild(jobId, msg.sceneId);
    case 'editNarration':
      return api.editNarration(jobId, msg.sceneId, msg.text);
    case 'selectVersion':
      // The host then sends that version's preview, still, captions and audio URIs.
      await api.selectSceneVersion(jobId, msg.sceneId, msg.version);
      return ctx.pushState();
    case 'compareVersions':
      return actions.compareVersions(jobId, msg.sceneId, msg.a, msg.b);
    case 'openSceneFile':
      return actions.openSceneFile(jobId, msg.sceneId);
    case 'openPreviewLarge':
      return actions.openPreviewLarge(jobId, msg.sceneId);
    case 'reviewScene':
      return api.reviewScene(jobId, msg.sceneId);
    case 'cancelReview':
      return api.cancelReview(jobId, msg.sceneId);
    case 'reviewApplied':
      return api.reviewApplied(jobId, msg.sceneId, msg.n);
    case 'openCriticLog':
      return actions.openCriticLog(jobId, msg.sceneId, msg.n);
    case 'copyCriticPrompt':
      return actions.copyCriticPrompt(jobId, msg.sceneId, msg.n);
    case 'pickCriticModel':
      await actions.pickCriticModel(jobId);
      return ctx.pushState();
    case 'stopCriticLoop':
      return api.stopCriticLoop(jobId);
    case 'pause':
      return api.pause(jobId);
    case 'resume':
      return api.resume(jobId);
    case 'cancel':
      return api.cancel(jobId);
    case 'finalCut':
      return actions.finalCut(jobId);
    case 'openOutput':
      return actions.openOutput(jobId, msg.name);
    case 'revealOutput':
      return actions.revealOutput(jobId);
    case 'copyOutput':
      return actions.copyOutput(jobId);
    case 'chatSend':
      return ctx.chat(msg.text);
    case 'chatStop':
      return api.chatStop(jobId);
    case 'pickModel':
      await actions.pickModel();
      return ctx.pushState();
    case 'signIn':
      await api.signIn(jobId);
      actions.offerSignedIn(jobId);
      return;
    case 'allowUrl': {
      // The URL comes from the job, never from the message, so a webview cannot allow a URL of its choice.
      const view = await api.getJobView(jobId, { toWebviewUri: (p) => p });
      const url = view.run.needsUrlConfirm;
      if (!url) {
        ctx.log.warn(`allowUrl ignored for job ${jobId}: no URL is waiting.`);
        return;
      }
      if (await actions.confirmThirdParty(jobId, url)) await api.allowThirdParty(jobId, url);
      return;
    }
    case 'denyUrl':
      actions.notify('info', 'The URL stays blocked. Change the scene URL or the brief to continue.');
      return;
    case 'openStoryboardJson':
      return actions.openStoryboardJson(jobId);
    case 'deleteOldScenes':
      return actions.deleteOldScenes(jobId);
  }
}
