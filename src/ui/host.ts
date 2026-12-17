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
import { ConfigHost } from './configHost';
import { mementoStore, pickModelUi, secretStore, taskHost } from './hostServices';
import { JOB_PANEL_TYPE, JobPanels, type WebviewDump } from './jobPanels';
import { JobsTree } from './jobsTree';
import type { TreeNode } from './jobsTreeModel';
import { createLogger } from './logger';
import { ModelState } from './modelState';
import { SetupView } from './setupView';
import { StatusBar } from './statusBar';
import { STORYBOARD_EDITOR_TYPE, StoryboardEditorProvider } from './storyboardEditor';
import { SwitchableService, unavailableService } from './switchableService';
import { isTrusted } from './trust';
import { pickWorkspaceFolder, forgetWorkspaceFolder } from './workspaceFolder';
import { hasLiveJob } from './refreshModel';
import { TypeDiagnostics } from './typeDiagnostics';
import { roleOverridesReader } from './roleOverrides';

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
  /** Sends the current state to an open job panel now. */
  pushPanelState(jobId: string): Promise<void>;
  /** Expands a job in the Jobs view (for screenshots). */
  revealJob(jobId: string): Promise<void>;
}

export async function activateHost(context: vscode.ExtensionContext, factories: Factories): Promise<{ test?: TestApi }> {
  const channel = vscode.window.createOutputChannel("Director's Cut", { log: true });
  const redactor = new Redactor();
  const log = createLogger(channel, redactor);
  context.subscriptions.push(channel);
  log.info(`Director's Cut active (VS Code ${vscode.version}).`);

  const storage = mementoStore(context.workspaceState);
  const modelState = new ModelState(storage);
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

  const roleOverrides = roleOverridesReader(() => vscode.workspace.getConfiguration('directorsCut').get<unknown>('model.roleOverrides'), (m) => log.warn(m));
  const actions = new Actions({ api: switchable, log, models, modelState });
  const panelDeps = { extensionUri: context.extensionUri, api: switchable, actions, log, modelState, ready };
  const panels = new JobPanels(panelDeps);
  const tree = new JobsTree(switchable);
  const statusBar = new StatusBar(switchable, modelState);
  const editor = new StoryboardEditorProvider(panelDeps);
  const typeDiagnostics = new TypeDiagnostics(switchable, log);
  const setupView = new SetupView({
    setup: () => stack?.ports.setup,
    runtimeRelative: () => (configHost ? vscode.workspace.asRelativePath(configHost.current.config.runtime.folder || `${configHost.current.config.folder}/runtime`, false) : '.director-cut/runtime'),
    log,
    unavailableReason: () => reason
  });

  const chatParticipant = registerChatParticipant({ api: switchable, log, modelState, selectedJobId: () => tree.selectedJobId });

  context.subscriptions.push(
    modelState,
    switchable,
    tree,
    statusBar,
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
        taskHost: taskHost(),
        isTrusted,
        pickModelUi,
        roleOverrides
      });
      reason = undefined;
      lastNotified = undefined;
      switchable.set(stack.service);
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

  /** Serialises start-ups so two config saves in a row cannot build two stacks. */
  const restartStack = (): Promise<void> => (running = running.then(start, start));

  /** A restart disposes the service, which cancels every running job (D-7). Wait for the jobs to stop first. */
  let restartPending = false;
  async function restartWhenIdle(): Promise<void> {
    let busy = false;
    try {
      busy = hasLiveJob((await switchable.listJobs()).jobs);
    } catch {
      busy = false;
    }
    if (!busy) {
      restartPending = false;
      await restartStack();
      return;
    }
    if (restartPending) return;
    restartPending = true;
    log.info('Settings changed while a job is running. They apply when it stops.');
    void vscode.window.showInformationMessage("Director's Cut settings changed. They apply when the running job stops.");
  }
  context.subscriptions.push({
    dispose: switchable.onDidChange((e) => {
      if (restartPending && (e.kind === 'finished' || e.kind === 'error' || e.kind === 'state')) void restartWhenIdle();
    })
  });

  try {
    const folder = await pickWorkspaceFolder(context.workspaceState);
    if (folder) {
      configHost = new ConfigHost(folder);
      context.subscriptions.push(configHost);
      const first = await configHost.reload();
      void vscode.commands.executeCommand('setContext', 'directorsCut.hasConfig', first.source === 'file');
      let applied = JSON.stringify(first);
      context.subscriptions.push(
        configHost.onDidChange((next) => {
          void vscode.commands.executeCommand('setContext', 'directorsCut.hasConfig', next.source === 'file');
          const now = JSON.stringify(next);
          if (now === applied) return;
          applied = now;
          // A running job keeps its frozen copy. New jobs use the new config (R2): the restart waits until no job is running.
          void restartWhenIdle();
        }),
        vscode.workspace.onDidGrantWorkspaceTrust(() => void restartWhenIdle())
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
