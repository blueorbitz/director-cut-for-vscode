// Extension lifecycle: picks the folder, loads config, builds the stack, registers every UI piece.
// Activation never throws: when the stack cannot start, commands stay registered and explain why (R1).
import * as vscode from 'vscode';
import type { ModelClient } from '../agent/modelClient';
import type { JobServiceApi } from '../app/jobServiceApi';
import type { Scene } from '../core/schemas';
import type { HostToView } from '../shared/protocol';
import { Redactor } from '../core/redact';
import { Actions } from './actions';
import { registerChatParticipant } from './chatParticipant';
import { registerCommands } from './commands';
import { buildStack, type Factories, type Stack } from './composition';
import { DeferredRestart, hasLiveWork } from './deferredRestart';
import { ConfigHost } from './configHost';
import { mementoStore, pickModelUi, secretStore, taskHost } from './hostServices';
import { setVisionLogger } from './visionLabel';
import { JOB_PANEL_TYPE, JobPanels, type WebviewDump } from './jobPanels';
import { JobsTree } from './jobsTree';
import type { TreeNode } from './jobsTreeModel';
import { createLogger, parseLogLevel } from './logger';
import { ModelState } from './modelState';
import { SetupView } from './setupView';
import { StatusBar } from './statusBar';
import { STORYBOARD_EDITOR_TYPE, StoryboardEditorProvider } from './storyboardEditor';
import { StoryboardSync } from './storyboardSync';
import { SwitchableService, unavailableService } from './switchableService';
import { resolveRunSettings } from './briefChecks';
import { askRunChoice } from './runChoice';
import { isTrusted, requireTrust } from './trust';
import { pickWorkspaceFolder, forgetWorkspaceFolder } from './workspaceFolder';
import { TypeDiagnostics } from './typeDiagnostics';
import { suggestYamlExtension } from './yamlHint';
import { parseModelRef, roleOverridesReader } from './roleOverrides';
import { readSceneSettings } from './sceneSettings';
import { refreshSecrets } from './workspaceSecrets';

/** Settings that are read when the stack starts. The role overrides and the log level are read on every use. */
const RESTART_SETTINGS = ['directorsCut.ffmpegPath', 'directorsCut.ffprobePath', 'directorsCut.voice.piperPath'];

/** Returned from activate() in Test mode only, so integration tests can drive the UI with a fake service. */
export interface TestApi {
  setService(service: JobServiceApi): void;
  reason(): string | undefined;
  modelState: ModelState;
  treeRoots(): Promise<TreeNode[]>;
  treeChildren(node: TreeNode): Promise<TreeNode[]>;
  panelMessages(jobId: string): readonly HostToView[];
  applyScenes(doc: vscode.TextDocument, scenes: Scene[]): Promise<void>;
  chatHandler: vscode.ChatRequestHandler;
  models(): ModelClient | undefined;
  /** Rendered text and HTML of the real webview app of a job panel or storyboard editor (needs DC_TEST=1). */
  dumpWebview(jobId: string, where?: 'panel' | 'storyboard'): Promise<WebviewDump>;
  /** Routes a message as if the job panel's webview had posted it. Resolves true when it was accepted. */
  viewMessage(jobId: string, raw: unknown): Promise<boolean>;
  /** Routes a message as if the storyboard editor's webview had posted it. Resolves true when it was accepted. */
  editorMessage(jobId: string, raw: unknown): Promise<boolean>;
  /** Syncs a job's storyboard.json with the store now (what a save or a file change triggers). */
  syncStoryboard(jobId: string): Promise<unknown>;
  /** Sends the current state to an open job panel now. */
  pushPanelState(jobId: string): Promise<void>;
  /** Expands a job in the Jobs view (for screenshots). */
  revealJob(jobId: string): Promise<void>;
}

export async function activateHost(context: vscode.ExtensionContext, factories: Factories): Promise<{ test?: TestApi }> {
  const channel = vscode.window.createOutputChannel("Director's Cut", { log: true });
  const redactor = new Redactor();
  const settings = () => vscode.workspace.getConfiguration('directorsCut');
  const log = createLogger(channel, redactor, () => parseLogLevel(settings().get<unknown>('logLevel')));
  context.subscriptions.push(channel);
  setVisionLogger(log);
  log.info(`Director's Cut active (VS Code ${vscode.version}).`);

  const storage = mementoStore(context.workspaceState);
  const defaultModel = () => {
    const raw = vscode.workspace.getConfiguration('directorsCut').get<unknown>('model.default');
    return typeof raw === 'string' ? parseModelRef(raw) : undefined;
  };
  const modelState = new ModelState(storage, defaultModel);
  const switchable = new SwitchableService(unavailableService('it is still starting'));
  let stack: Stack | undefined;
  let reason: string | undefined = 'it is still starting';
  let configHost: ConfigHost | undefined;
  let fallbackModels: ReturnType<Factories['createModelClient']> | undefined;
  let lastNotified: string | undefined;
  let running = Promise.resolve();
  /** Settles once the first start-up attempt ended (service or the unavailable stand-in is in place). Restored panels wait for it. */
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  /** Set when an integration test injected its own service; start-ups then leave it in place. */
  let testService: JobServiceApi | undefined;

  const models = () => {
    if (stack) return stack.modelClient;
    try {
      fallbackModels ??= factories.createModelClient();
      return fallbackModels;
    } catch {
      return undefined;
    }
  };

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('directorsCut.model.default')) modelState.refresh();
    })
  );
  const roleOverrides = roleOverridesReader(() => vscode.workspace.getConfiguration('directorsCut').get<unknown>('model.roleOverrides'), (m) => log.warn(m));
  const sceneSettings = () => readSceneSettings((key) => vscode.workspace.getConfiguration('directorsCut').get<unknown>(key));
  const actions = new Actions({ api: switchable, log, models, modelState });
  const panelDeps = { extensionUri: context.extensionUri, api: switchable, actions, log, modelState, ready };
  const panels = new JobPanels(panelDeps);
  const tree = new JobsTree(switchable);
  const statusBar = new StatusBar(switchable, modelState);
  const storyboardSync = new StoryboardSync(switchable, log, (level, text) => void (level === 'error' ? vscode.window.showErrorMessage(text) : vscode.window.showWarningMessage(text)));
  const editor = new StoryboardEditorProvider(panelDeps, storyboardSync);
  const typeDiagnostics = new TypeDiagnostics(switchable, log);
  const setupView = new SetupView({
    setup: () => stack?.ports.setup,
    runtimeRelative: () => (configHost ? vscode.workspace.asRelativePath(configHost.current.config.runtime.folder || `${configHost.current.config.folder}/runtime`, false) : '.director-cut/runtime'),
    log,
    unavailableReason: () => reason
  });

  const chatParticipant = registerChatParticipant({ api: switchable, log, modelState, isTrusted, selectedJobId: () => tree.selectedJobId });

  context.subscriptions.push(
    modelState,
    switchable,
    tree,
    statusBar,
    storyboardSync,
    editor,
    typeDiagnostics,
    panels,
    setupView,
    vscode.window.registerWebviewPanelSerializer(JOB_PANEL_TYPE, panels),
    vscode.window.registerCustomEditorProvider(STORYBOARD_EDITOR_TYPE, editor, { supportsMultipleEditorsPerDocument: false, webviewOptions: { retainContextWhenHidden: false } }),
    chatParticipant,
    { dispose: () => stack?.dispose() },
    ...registerCommands({
      context,
      api: switchable,
      actions,
      panels,
      tree,
      log,
      channel,
      redactor,
      modelState,
      setupView,
      config: () => configHost,
      loaded: () => configHost?.current ?? { config: undefined as never, diagnostics: [], source: 'defaults', hasErrors: false },
      workspaceRoot: () => configHost?.root,
      ports: () => stack?.ports,
      models,
      unavailable: () => reason,
      restart: async () => {
        await forgetWorkspaceFolder(context.workspaceState);
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
      }
    })
  );
  tree.view = vscode.window.createTreeView('directorscut.jobs', { treeDataProvider: tree, showCollapseAll: true });
  context.subscriptions.push(tree.view);

  async function start(): Promise<void> {
    if (testService) return;
    stack?.dispose();
    stack = undefined;
    const host = configHost;
    if (!host) {
      reason = 'open a folder first';
      switchable.set(unavailableService(reason));
      return;
    }
    try {
      stack = await buildStack({
        workspaceRoot: host.root,
        extensionPath: context.extensionPath,
        loaded: host.current,
        factories,
        log,
        redactor,
        storage,
        secrets: secretStore(context.secrets),
        taskHost: taskHost(() => host.folder),
        isTrusted,
        pickModelUi: async (models) => {
          // A Quick Pick the service opens (nothing remembered yet) updates the status bar like Pick Model does.
          const picked = await pickModelUi(models);
          if (picked?.toolCalling) await modelState.set(picked);
          return picked;
        },
        roleOverrides,
        defaultModel,
        settings: sceneSettings,
        tools: toolPaths(),
        resolveRun: (brief) => resolveRunSettings(brief, () => askRunChoice()),
        onBlocked: (b) => {
          if (b.kind === 'untrusted') requireTrust(b.feature);
          else if (b.kind === 'config') void vscode.window.showErrorMessage(b.message, 'Show Problems').then((pick) => (pick ? vscode.commands.executeCommand('workbench.actions.view.problems') : undefined));
          else void vscode.window.showWarningMessage(b.message, 'Check Setup').then((pick) => (pick ? vscode.commands.executeCommand('directorsCut.checkSetup') : undefined));
        }
      });
      reason = stack.configError;
      switchable.set(stack.service);
      if (stack.configError) {
        log.error(stack.configError);
        if (lastNotified !== stack.configError) {
          lastNotified = stack.configError;
          void vscode.window.showErrorMessage(`Director's Cut: ${stack.configError}`, 'Show Problems').then((p) => (p ? vscode.commands.executeCommand('workbench.actions.view.problems') : undefined));
        }
      } else lastNotified = undefined;
      void announceInterrupted();
    } catch (err) {
      reason = err instanceof Error ? err.message : String(err);
      log.error(`Start-up failed: ${reason}`);
      switchable.set(unavailableService(reason));
      if (lastNotified !== reason) {
        lastNotified = reason;
        void vscode.window.showErrorMessage(`Director's Cut could not start: ${reason}`, 'Show Log').then((p) => {
          if (p) channel.show(true);
        });
      }
    }
  }

  const announced = new Set<string>();
  async function announceInterrupted(): Promise<void> {
    try {
      // Once per interrupted job: a config edit or a trust grant restarts the stack but is no news to the user.
      const all = await switchable.findInterrupted();
      for (const id of [...announced]) if (!all.includes(id)) announced.delete(id);
      const ids = all.filter((id) => !announced.has(id));
      if (ids.length === 0) return;
      for (const id of ids) announced.add(id);
      const pick = await vscode.window.showWarningMessage(
        ids.length === 1 ? 'A job was interrupted when VS Code closed.' : `${ids.length} jobs were interrupted when VS Code closed.`,
        'Resume',
        'Show Jobs'
      );
      if (pick === 'Resume') await vscode.commands.executeCommand('directorsCut.resume', ids[0]);
      else if (pick === 'Show Jobs') await vscode.commands.executeCommand('directorscut.jobs.focus');
    } catch (err) {
      log.warn(`Interrupted-job check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Tool paths from the user's settings (D-6). Empty means: look in the runtime, then on PATH. */
  const toolPaths = (): { ffmpegPath?: string; ffprobePath?: string; piperPath?: string } => {
    const ffmpegPath = settings().get<string>('ffmpegPath', '').trim();
    const ffprobePath = settings().get<string>('ffprobePath', '').trim();
    const piperPath = settings().get<string>('voice.piperPath', '').trim();
    return { ...(ffmpegPath ? { ffmpegPath } : {}), ...(ffprobePath ? { ffprobePath } : {}), ...(piperPath ? { piperPath } : {}) };
  };

  /** Re-masks .env values and stored keys when a .env file or a stored key changes. */
  const watchSecrets = (folder: vscode.WorkspaceFolder): vscode.Disposable[] => {
    let timer: NodeJS.Timeout | undefined;
    const run = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        refreshSecrets({ root: folder.uri.fsPath, redactor, secrets: secretStore(context.secrets), trusted: isTrusted(), log }).catch((err: unknown) =>
          log.warn(`Could not refresh the masked secrets: ${err instanceof Error ? err.message : String(err)}`)
        );
      }, 200);
    };
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*.env*'));
    return [watcher, watcher.onDidChange(run), watcher.onDidCreate(run), watcher.onDidDelete(run), context.secrets.onDidChange(run), { dispose: () => clearTimeout(timer) }];
  };
  /** Serialises start-ups so two config saves in a row cannot build two stacks. */
  const restartStack = (): Promise<void> => (running = running.then(start, start));

  // A config edit or a trust grant must not abort a running build or render (D-7): the restart waits for the work to end.
  const deferred = new DeferredRestart({
    isBusy: () => hasLiveWork(switchable),
    restart: restartStack,
    onDeferred: () => void vscode.window.showInformationMessage('The new settings apply when the running job stops. It keeps the settings it started with.')
  });
  context.subscriptions.push({ dispose: switchable.onDidChange(() => void deferred.recheck()) });

  try {
    const folder = await pickWorkspaceFolder(context.workspaceState);
    if (folder) {
      configHost = new ConfigHost(folder);
      context.subscriptions.push(configHost);
      const first = await configHost.reload();
      void vscode.commands.executeCommand('setContext', 'directorsCut.hasConfig', first.source === 'file');
      if (first.source === 'file') void suggestYamlExtension(context.globalState);
      let applied = JSON.stringify(first);
      context.subscriptions.push(
        configHost.onDidChange((next) => {
          void vscode.commands.executeCommand('setContext', 'directorsCut.hasConfig', next.source === 'file');
          const now = JSON.stringify(next);
          if (now === applied) return;
          applied = now;
          // A running job keeps its frozen copy and is not stopped. New jobs use the new config once the stack restarts (R2).
          void deferred.request();
        }),
        vscode.workspace.onDidGrantWorkspaceTrust(() => void deferred.request()),
        // New .env values and newly stored API keys are masked at once, without a restart (A-11).
        ...watchSecrets(folder),
        // Tool paths are read when the stack starts, so a change restarts it, once the running job is done (D-6, D-7).
        vscode.workspace.onDidChangeConfiguration((e) => {
          if (RESTART_SETTINGS.some((k) => e.affectsConfiguration(k))) void deferred.request();
        })
      );
    }
    await restartStack();
  } catch (err) {
    reason = err instanceof Error ? err.message : String(err);
    log.error(`Activation problem: ${reason}`);
    switchable.set(unavailableService(reason));
    void vscode.window.showErrorMessage(`Director's Cut could not start: ${reason}`);
  } finally {
    markReady();
  }

  if (context.extensionMode !== vscode.ExtensionMode.Test) return {};
  return {
    test: {
      setService: (service) => {
        testService = service;
        reason = undefined;
        switchable.set(service);
      },
      reason: () => reason,
      modelState,
      treeRoots: () => tree.getChildren(),
      treeChildren: (n) => tree.getChildren(n),
      panelMessages: (id) => panels.messagesOf(id),
      applyScenes: (doc, scenes) => editor.applyScenes(doc, scenes),
      chatHandler: chatParticipant.handler,
      models,
      dumpWebview: (jobId, where = 'panel') => {
        const s = where === 'panel' ? panels.sessionOf(jobId) : editor.sessionOf(jobId);
        return s ? s.dump() : Promise.reject(new Error(`No open ${where} for ${jobId}.`));
      },
      viewMessage: (jobId, raw) => panels.sessionOf(jobId)?.receive(raw) ?? Promise.resolve(false),
      editorMessage: (jobId, raw) => editor.sessionOf(jobId)?.receive(raw) ?? Promise.resolve(false),
      syncStoryboard: (jobId) => storyboardSync.syncNow(jobId, true),
      pushPanelState: async (jobId) => {
        await panels.sessionOf(jobId)?.pushState();
      },
      revealJob: async (jobId) => {
        const node = (await tree.getChildren()).find((n) => n.jobId === jobId && n.kind === 'job');
        if (node && tree.view) await tree.view.reveal(node, { expand: 2, select: true, focus: true });
      }
    }
  };
}
