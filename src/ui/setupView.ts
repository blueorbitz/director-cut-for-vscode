// Check Setup: a webview report of SetupReport items with Install and Copy buttons (T3.5).
import * as vscode from 'vscode';
import type { Logger, ProgressFn, SetupPort } from '../core/ports';
import { requireTrust, TRUST_FEATURES } from './trust';
import { makeNonce, setupHtml, SETUP_FIX_ACTIONS } from './webviewHtml';

export interface SetupDeps {
  /** Undefined when the stack did not start. */
  setup: () => SetupPort | undefined;
  /** Runtime folder relative to the workspace, for the exclude offer. */
  runtimeRelative: () => string;
  log: Logger;
  unavailableReason: () => string | undefined;
}

export class SetupView implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;

  constructor(private readonly d: SetupDeps) {}

  async show(): Promise<void> {
    if (this.panel) this.panel.reveal();
    else {
      this.panel = vscode.window.createWebviewPanel('directorscut.setup', "Director's Cut setup", vscode.ViewColumn.Active, { enableScripts: true });
      this.panel.onDidDispose(() => (this.panel = undefined));
      this.panel.webview.onDidReceiveMessage((m: unknown) => void this.onMessage(m));
    }
    await this.render();
  }

  private async render(): Promise<void> {
    const panel = this.panel;
    if (!panel) return;
    const nonce = makeNonce();
    const port = this.d.setup();
    if (!port) {
      panel.webview.html = setupHtml(undefined, this.d.unavailableReason() ?? "Director's Cut did not start.", panel.webview.cspSource, nonce);
      return;
    }
    panel.webview.html = setupHtml(undefined, undefined, panel.webview.cspSource, nonce);
    try {
      const report = await port.check();
      panel.webview.html = setupHtml(report, undefined, panel.webview.cspSource, makeNonce());
    } catch (err) {
      panel.webview.html = setupHtml(undefined, err instanceof Error ? err.message : String(err), panel.webview.cspSource, makeNonce());
    }
  }

  private async onMessage(raw: unknown): Promise<void> {
    if (typeof raw !== 'object' || raw === null) return;
    const m = raw as { t?: unknown; action?: unknown; text?: unknown };
    if (m.t === 'recheck') return this.render();
    if (m.t === 'copy' && typeof m.text === 'string') {
      await vscode.env.clipboard.writeText(m.text);
      void vscode.window.showInformationMessage('Command copied.');
      return;
    }
    if (m.t === 'fix' && typeof m.action === 'string' && SETUP_FIX_ACTIONS.includes(m.action)) {
      try {
        await this.fix(m.action);
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        this.d.log.error(`Setup action ${m.action} failed: ${text}`);
        void vscode.window.showErrorMessage(`Setup failed: ${text}`);
      }
      await this.render();
    } else {
      this.d.log.warn('Rejected a message from the setup page.');
    }
  }

  private async fix(action: string): Promise<void> {
    const port = this.d.setup();
    if (action === 'pickModel') return void (await vscode.commands.executeCommand('directorsCut.pickModel'));
    if (action === 'trustWorkspace') return void (await vscode.commands.executeCommand('workbench.trust.manage'));
    if (!port || !requireTrust(TRUST_FEATURES.install)) return;
    const run = (title: string, fn: (p: ProgressFn, s: AbortSignal) => Promise<void>) =>
      vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, async (progress, token) => {
        const abort = new AbortController();
        token.onCancellationRequested(() => abort.abort());
        let last = 0;
        await fn((p) => {
          const inc = p.percent === undefined ? undefined : Math.max(0, p.percent - last);
          if (p.percent !== undefined) last = p.percent;
          progress.report({ message: p.label, increment: inc });
        }, abort.signal);
      });
    if (action === 'installRuntime') {
      await run('Installing the Director\'s Cut runtime', (p, s) => port.installRuntime(p, s));
      await offerExcludes(this.d.runtimeRelative());
    } else if (action === 'installPlaywright') await run('Installing the recording browser', (p, s) => port.installPlaywright(p, s));
    else if (action === 'installPiper') await run('Installing the Piper voice', (p, s) => port.installPiper(p, s));
  }

  dispose(): void {
    this.panel?.dispose();
  }
}

/** Offers (never silently) to hide the runtime folder from the file watcher and search. */
export async function offerExcludes(runtimeRel: string): Promise<void> {
  const glob = `${runtimeRel.replace(/\\/g, '/').replace(/^\.\//, '')}/**`;
  const cfg = vscode.workspace.getConfiguration();
  const watch = { ...(cfg.get<Record<string, boolean>>('files.watcherExclude') ?? {}) };
  const search = { ...(cfg.get<Record<string, boolean>>('search.exclude') ?? {}) };
  if (watch[`**/${glob}`] && search[`**/${glob}`]) return;
  const yes = 'Add to workspace settings';
  const pick = await vscode.window.showInformationMessage(
    `The runtime folder (${runtimeRel}) holds thousands of files. Hide it from the file watcher and search so VS Code stays fast?`,
    yes,
    'Not now'
  );
  if (pick !== yes) return;
  watch[`**/${glob}`] = true;
  search[`**/${glob}`] = true;
  await cfg.update('files.watcherExclude', watch, vscode.ConfigurationTarget.Workspace);
  await cfg.update('search.exclude', search, vscode.ConfigurationTarget.Workspace);
}
