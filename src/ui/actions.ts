// User-facing actions shared by commands, the tree, the panel and the chat participant.
// Everything that needs a dialog, an editor or a progress notification lives here, so the router stays pure.
import path from 'node:path';
import * as vscode from 'vscode';
import type { ModelClient } from '../agent/modelClient';
import type { JobServiceApi } from '../app/jobServiceApi';
import type { Logger } from '../core/ports';
import { resolveInside } from '../core/paths';
import type { PanelActions } from './panelRouter';
import { pickModelUi } from './hostServices';
import { pickInTwoSteps } from './providerPick';
import { askVisionIfUnknown, cycleVisionLabel, readVisionOverrides, VISION_BUTTON } from './visionLabel';
import { readSceneSettings } from './sceneSettings';
import { VISION_WORDS, visionOf } from '../core/vision';
import type { ModelState } from './modelState';
import { versionFile } from './jobsTreeModel';
import { outputOpenMode, ProgressIncrements } from './progressModel';
import { requireTrust, TRUST_FEATURES } from './trust';
import { makeNonce, previewHtml } from './webviewHtml';

export interface ActionsDeps {
  api: JobServiceApi;
  log: Logger;
  models: () => ModelClient | undefined;
  modelState: ModelState;
}

const uri = (p: string): vscode.Uri => vscode.Uri.file(p);

async function exists(u: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(u);
    return true;
  } catch {
    return false;
  }
}

export class Actions implements PanelActions {
  constructor(private readonly d: ActionsDeps) {}

  notify(level: 'info' | 'warn' | 'error', text: string): void {
    const show = level === 'error' ? vscode.window.showErrorMessage : level === 'warn' ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    void show(text);
  }

  requireTrust(feature: string): boolean {
    return requireTrust(feature);
  }

  async confirmThirdParty(_jobId: string, url: string): Promise<boolean> {
    const yes = 'Allow this URL';
    const pick = await vscode.window.showWarningMessage(
      `The crew wants to open a page outside your project: ${url}`,
      { modal: true, detail: 'Only allow it if you trust the site. The crew will browse it while recording.' },
      yes
    );
    return pick === yes;
  }

  offerSignedIn(jobId: string): void {
    const label = 'I am signed in, save session';
    void vscode.window
      .showInformationMessage("A browser window opened. Sign in to your site there. Director's Cut never sees your password.", label)
      .then(async (pick) => {
        if (pick !== label) return;
        try {
          await this.d.api.confirmSignedIn(jobId);
          void vscode.window.showInformationMessage('Session saved. The recording can continue.');
        } catch (err) {
          this.notify('error', err instanceof Error ? err.message : String(err));
        }
      });
  }

  /** Runs the final cut with a progress notification that follows the job's events until it finishes. */
  async finalCut(jobId: string): Promise<void> {
    if (!requireTrust(TRUST_FEATURES.build)) return;
    const { api } = this.d;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Making the final cut', cancellable: true }, async (progress, token) => {
      let finish: () => void = () => undefined;
      const ended = new Promise<void>((resolve) => (finish = resolve));
      const increments = new ProgressIncrements();
      const onCancel = token.onCancellationRequested(() => {
        void api
          .cancel(jobId)
          .catch((err: unknown) => this.notify('error', err instanceof Error ? err.message : String(err)))
          .finally(() => finish());
      });
      const off = api.onDidChange((e) => {
        if (e.jobId !== jobId) return;
        if (e.kind === 'progress') {
          const increment = increments.next(e.percent);
          if (e.message || increment !== undefined) progress.report({ ...(e.message ? { message: e.message } : {}), ...(increment !== undefined ? { increment } : {}) });
        } else if (e.message) progress.report({ message: e.message });
        if (e.kind === 'finished' || e.kind === 'error') finish();
      });
      try {
        await api.makeFinalCut(jobId);
        // The call may return once rendering started. Wait for the job to leave `rendering`.
        const stillRendering = async (): Promise<boolean> => (await api.listJobs()).jobs.some((j) => j.id === jobId && j.status === 'rendering');
        if (await stillRendering()) await ended;
      } finally {
        off();
        onCancel.dispose();
      }
    });
  }

  async compareStoryboards(jobId: string, a: number, b: number): Promise<void> {
    const dir = this.d.api.jobDir(jobId);
    const left = uri(versionFile(dir, a));
    const right = uri(versionFile(dir, b));
    if (!(await exists(left)) || !(await exists(right))) {
      this.notify('warn', `Storyboard version ${(await exists(left)) ? b : a} is not on disk.`);
      return;
    }
    await vscode.commands.executeCommand('vscode.diff', left, right, `Storyboard v${a} \u2194 v${b}`);
  }

  async compareVersions(jobId: string, sceneId: string, a: number, b: number): Promise<void> {
    const left = uri(this.d.api.sceneFile(jobId, sceneId, a));
    const right = uri(this.d.api.sceneFile(jobId, sceneId, b));
    if (!(await exists(left)) || !(await exists(right))) {
      this.notify('warn', 'One of the scene versions is not on disk.');
      return;
    }
    await vscode.commands.executeCommand('vscode.diff', left, right, `${sceneId} v${a} \u2194 v${b}`);
  }

  async openSceneFile(jobId: string, sceneId: string): Promise<void> {
    const view = await this.d.api.getJobView(jobId, { toWebviewUri: (p) => p });
    const scene = view.storyboard?.scenes.find((s) => s.id === sceneId);
    // The version the user is looking at (selectVersion), else the latest.
    const shown = scene ? (scene.selectedVersion ?? scene.version) : 0;
    const file = uri(this.d.api.sceneFile(jobId, sceneId, shown > 0 ? shown : undefined));
    if (!(await exists(file))) {
      this.notify('info', 'This scene has no code yet.');
      return;
    }
    await vscode.window.showTextDocument(file, { preview: true });
  }

  /** The video of a scene for the large view, with a progress notification when it has to be rendered. */
  private async fullVideo(jobId: string, sceneId: string): Promise<string | undefined> {
    try {
      return await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Preparing the preview', cancellable: false }, async (progress) => {
        let last = 0;
        return this.d.api.previewVideo(jobId, sceneId, (percent, label) => {
          if (percent === undefined) return progress.report({ message: label });
          progress.report({ message: label, increment: Math.max(0, percent - last) });
          last = Math.max(last, percent);
        });
      });
    } catch (err) {
      this.notify('error', err instanceof Error ? err.message : String(err));
      return undefined;
    }
  }

  /** The video in its own editor tab, maximized, with a 1:1 pixel view. */
  async openPreviewLarge(jobId: string, sceneId: string): Promise<void> {
    const file = await this.fullVideo(jobId, sceneId);
    if (!file) return;
    const view = await this.d.api.getJobView(jobId, { toWebviewUri: (p) => p });
    const scene = view.storyboard?.scenes.find((s) => s.id === sceneId);
    const dir = path.dirname(file);
    const panel = vscode.window.createWebviewPanel('directorscut.preview', `Preview: ${scene?.title ?? sceneId}`, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.file(dir)]
    });
    const captions = path.join(dir, 'captions.vtt');
    panel.webview.html = previewHtml({
      cspSource: panel.webview.cspSource,
      nonce: makeNonce(),
      title: `Scene ${scene?.title ?? sceneId}`,
      videoUri: panel.webview.asWebviewUri(vscode.Uri.file(file)).toString(),
      ...((await exists(vscode.Uri.file(captions))) ? { captionsUri: panel.webview.asWebviewUri(vscode.Uri.file(captions)).toString() } : {})
    });
    panel.webview.onDidReceiveMessage((m: unknown) => {
      // The page's Full screen button: the window itself goes full screen (F11), and back with the same button.
      if (typeof m === 'object' && m !== null && (m as { t?: unknown }).t === 'toggleFullScreen') void vscode.commands.executeCommand('workbench.action.toggleFullScreen');
    });
    // Give the video the whole window. "View: Reset Editor Group Sizes" or the same command again brings the sidebars back.
    await vscode.commands.executeCommand('workbench.action.maximizeEditorHideSidebar');
  }

  async openOutput(jobId: string, name: string): Promise<void> {
    const outDir = path.join(this.d.api.jobDir(jobId), 'out');
    const file = uri(resolveInside(outDir, name));
    if (!(await exists(file))) {
      this.notify('warn', `${name} is not there yet.`);
      return;
    }
    const how = outputOpenMode(name);
    if (how === 'editor') await vscode.window.showTextDocument(file);
    else if (how === 'external') await vscode.env.openExternal(file);
    else this.notify('warn', `${name} is not a file Director's Cut opens. Use Reveal Output to find it.`);
  }

  async revealOutput(jobId: string): Promise<void> {
    const outDir = uri(path.join(this.d.api.jobDir(jobId), 'out'));
    const target = (await exists(outDir)) ? outDir : uri(this.d.api.jobDir(jobId));
    await vscode.commands.executeCommand('revealInExplorer', target);
  }

  async copyOutput(jobId: string): Promise<void> {
    const dest = await this.d.api.copyOutput(jobId);
    this.notify('info', dest ? `Copied the final video to ${dest}.` : 'Nothing to copy yet, or output.copyFinalTo is not set in director-cut.yaml.');
  }

  async ensureModel(): Promise<boolean> {
    if (this.d.modelState.status().source !== 'none') return true;
    await this.pickModel();
    return this.d.modelState.status().source !== 'none';
  }

  async openCriticLog(jobId: string, sceneId: string, n: number): Promise<void> {
    try {
      const { file } = await this.d.api.criticLog(jobId, sceneId, n);
      await vscode.window.showTextDocument(uri(file), { preview: true });
    } catch (err) {
      this.notify('info', err instanceof Error ? err.message : 'The critic log could not be opened.');
    }
  }

  async copyCriticPrompt(jobId: string, sceneId: string, n: number): Promise<void> {
    try {
      const { prompt } = await this.d.api.criticLog(jobId, sceneId, n);
      if (!prompt) {
        this.notify('info', 'This log has no prompt saved.');
        return;
      }
      await vscode.env.clipboard.writeText(prompt);
      this.notify('info', 'The critic prompt is copied. Paste it into any chat to try it on another model.');
    } catch (err) {
      this.notify('info', err instanceof Error ? err.message : 'The critic prompt could not be copied.');
    }
  }

  /** Models that can see come first, then the ones that say nothing. A model marked no vision is listed last and cannot be picked. */
  async pickCriticModel(jobId: string): Promise<void> {
    const client = this.d.models();
    if (!client) {
      this.notify('error', "Director's Cut did not start, so there is no model to pick. See the log.");
      return;
    }
    const overrides = readSceneSettings((k) => vscode.workspace.getConfiguration('directorsCut').get<unknown>(k)).visionOverride;
    const models = await client.list();
    const rank = { vision: 0, unknown: 1, none: 2 } as const;
    type Item = vscode.QuickPickItem & { model?: (typeof models)[number]; clear?: true };
    const rowsOf = (list: typeof models): Item[] => {
      const rows = list.map((m) => ({ m, v: visionOf(m, readVisionOverrides()) })).sort((a, b) => rank[a.v] - rank[b.v] || a.m.name.localeCompare(b.m.name));
      const items: Item[] = [];
      let sepDone = false;
      for (const { m, v } of rows) {
        if (v === 'none' && !sepDone) {
          items.push({ label: 'Not usable as critic (marked no vision)', kind: vscode.QuickPickItemKind.Separator });
          sepDone = true;
        }
        items.push({ label: m.name, description: m.family ?? '', detail: VISION_WORDS[v], model: m });
      }
      return items;
    };
    const pick = await pickInTwoSteps<Item>({
      title: 'Critic model for this video',
      placeHolder: 'Pick a model that can see images. It reviews a scene and writes the feedback for you to edit.',
      models,
      rowButton: { ...VISION_BUTTON, onClick: cycleVisionLabel },
      extra: [{ label: 'Use the setting, or the builder when it can see', description: 'Clears the pick for this video', clear: true }],
      providerDetail: (list) => {
        const seeing = list.filter((m) => visionOf(m, overrides) === 'vision').length;
        return seeing ? `${seeing} can see images` : 'None say they can see images';
      },
      items: rowsOf
    });
    if (!pick) return;
    if (pick.clear) {
      await this.d.api.setCriticModel(jobId, undefined);
      return;
    }
    if (!pick.model) return;
    if (visionOf(pick.model, overrides) === 'none') {
      this.notify('warn', `${pick.model.name} is marked "no vision", so it cannot review the picture. Pick another model, or change directorsCut.model.visionOverride.`);
      return;
    }
    await askVisionIfUnknown(pick.model);
    await this.d.api.setCriticModel(jobId, { id: pick.model.id, vendor: pick.model.vendor });
    this.notify('info', `Critic set to ${pick.model.name} for this video.`);
  }

  async pickModel(): Promise<void> {
    const client = this.d.models();
    if (!client) {
      this.notify('error', "Director's Cut did not start, so there is no model to pick. See the log.");
      return;
    }
    const models = await client.list();
    const pick = await pickModelUi(models);
    if (!pick) return;
    if (!pick.toolCalling) {
      this.notify('warn', `${pick.name} does not advertise tool calling. The crew needs it, so pick another model.`);
      return;
    }
    await this.d.modelState.set(pick);
    this.d.log.info(`Model set to ${pick.name}.`);
    this.notify('info', `Model set to ${pick.name}.`);
  }

  async deleteOldScenes(jobId: string): Promise<void> {
    const view = await this.d.api.getJobView(jobId, { toWebviewUri: (p) => p });
    const old = view.oldScenes ?? [];
    if (old.length === 0) return;
    const yes = 'Delete old scenes';
    const pick = await vscode.window.showWarningMessage(
      `Delete the old scene files of ${old.length === 1 ? '1 scene' : `${old.length} scenes`}?`,
      {
        modal: true,
        detail: `${old.join(', ')}.\n\nThese scenes were made with the old video format (Remotion) and cannot be rendered any more. Their scene code, stills and previews are deleted, and they are marked for a rebuild. The storyboard, narration, voice, recordings and chat are kept. This cannot be undone.`
      },
      yes
    );
    if (pick !== yes) return;
    const done = await this.d.api.deleteOldScenes(jobId);
    this.notify('info', `Deleted the old files of ${done.length === 1 ? '1 scene' : `${done.length} scenes`}. Rebuild them on the Scenes step.`);
  }

  async openStoryboardJson(jobId: string): Promise<void> {
    const file = uri(path.join(this.d.api.jobDir(jobId), 'storyboard.json'));
    await vscode.commands.executeCommand('vscode.openWith', file, 'default');
  }

  async openStoryboardEditor(jobId: string): Promise<void> {
    const file = uri(path.join(this.d.api.jobDir(jobId), 'storyboard.json'));
    await vscode.commands.executeCommand('vscode.openWith', file, 'directorscut.storyboard');
  }

  async revealJobFolder(jobId: string): Promise<void> {
    await vscode.commands.executeCommand('revealInExplorer', uri(this.d.api.jobDir(jobId)));
  }
}
