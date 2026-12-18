// One webview panel per job. Host side only: the React app lives in webview/ and talks through src/shared/protocol.ts.
import { existsSync } from 'node:fs';
import * as vscode from 'vscode';
import type { JobEvent, JobServiceApi, UriMapper } from '../app/jobServiceApi';
import type { Logger } from '../core/ports';
import type { Scene } from '../core/schemas';
import type { HostToView, JobView, StepName } from '../shared/protocol';
import type { ModelState } from './modelState';
import { routeViewMessage, type PanelActions } from './panelRouter';
import { jobFolderGone } from './refreshModel';
import { appHtml, makeNonce, type WebviewMode } from './webviewHtml';

export const JOB_PANEL_TYPE = 'directorscut.jobPanel';

export interface PanelDeps {
  extensionUri: vscode.Uri;
  api: JobServiceApi;
  actions: PanelActions;
  log: Logger;
  modelState: ModelState;
  /** Settles when the service has had its first start-up attempt. Restored panels wait for it. */
  ready?: Promise<void>;
}

/** Everything one webview host needs, shared by the job panel and the storyboard editor. */
export function webviewOptions(deps: Pick<PanelDeps, 'extensionUri' | 'api'>, jobId: string): vscode.WebviewOptions {
  return {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.file(deps.api.jobDir(jobId)), vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview')]
  };
}

export function uriMapper(webview: vscode.Webview): UriMapper {
  return { toWebviewUri: (p) => webview.asWebviewUri(vscode.Uri.file(p)).toString() };
}

export function renderWebviewHtml(deps: Pick<PanelDeps, 'extensionUri'>, webview: vscode.Webview, mode: WebviewMode, jobId: string, title: string): string {
  const built = existsSync(vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview', 'index.js').fsPath);
  const css = existsSync(vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview', 'index.css').fsPath);
  const at = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(deps.extensionUri, 'dist', 'webview', f)).toString();
  return appHtml({
    cspSource: webview.cspSource,
    nonce: makeNonce(),
    mode,
    jobId,
    title,
    scriptUri: built ? at('index.js') : undefined,
    styleUri: built && css ? at('index.css') : undefined,
    test: TEST_DUMP
  });
}

/** The test-only 'dc:dump' exchange exists only when the extension host runs with DC_TEST=1. */
const TEST_DUMP = process.env.DC_TEST === '1';

export interface WebviewDump {
  text: string;
  html: string;
  /** Uncaught errors the page saw (newest last). */
  errors: string[];
}

function isDumpReply(raw: unknown): raw is { t: 'dc:dump'; id: string; text: string; html: string; errors?: unknown[] } {
  const m = raw as { t?: unknown; id?: unknown; text?: unknown; html?: unknown } | null;
  return !!m && m.t === 'dc:dump' && typeof m.id === 'string' && typeof m.text === 'string' && typeof m.html === 'string';
}

/** Sends state and events to one webview and routes what it sends back. Used by the panel and the storyboard editor. */
export class WebviewSession implements vscode.Disposable {
  private readonly subs: vscode.Disposable[] = [];
  private off: (() => void) | undefined;
  private pushing = false;
  private dirty = false;
  private streamN = 0;
  onGone: (() => void) | undefined;
  onTitle: ((title: string) => void) | undefined;

  constructor(
    private readonly deps: PanelDeps,
    private readonly webview: vscode.Webview,
    readonly jobId: string,
    private readonly extra: { saveStoryboard?: (scenes: Scene[]) => Promise<void>; transform?: (job: JobView) => JobView } = {}
  ) {
    this.subs.push(
      webview.onDidReceiveMessage((raw: unknown) => {
        if (TEST_DUMP && isDumpReply(raw)) {
          this.dumps.get(raw.id)?.({ text: raw.text, html: raw.html, errors: Array.isArray(raw.errors) ? raw.errors.map(String) : [] });
          this.dumps.delete(raw.id);
          return;
        }
        void this.receive(raw);
      }),
      deps.modelState.onDidChange(() => void this.pushState())
    );
    this.off = deps.api.onDidChange((e) => this.onEvent(e));
  }

  /** Validates and routes one message from the webview (integration tests call it as the webview would). */
  receive(raw: unknown): Promise<boolean> {
    return routeViewMessage(
      {
        api: this.deps.api,
        actions: this.deps.actions,
        log: this.deps.log,
        jobId: this.jobId,
        pushState: () => this.pushState(),
        chat: (t) => this.chat(t),
        ...(this.deps.modelState.current ? { model: this.deps.modelState.current } : {}),
        saveStoryboard: this.extra.saveStoryboard
      },
      raw
    );
  }

  /** The last messages sent to the webview. Read by integration tests and when debugging. */
  readonly sent: HostToView[] = [];
  private readonly dumps = new Map<string, (d: WebviewDump) => void>();
  private dumpN = 0;

  /** Integration tests only (DC_TEST=1): asks the webview app for its rendered text and HTML. */
  dump(timeoutMs = 5000): Promise<WebviewDump> {
    if (!TEST_DUMP) return Promise.reject(new Error('dc:dump is available only when DC_TEST=1.'));
    const id = `dump-${++this.dumpN}`;
    return new Promise<WebviewDump>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.dumps.delete(id);
        reject(new Error('The webview did not answer dc:dump.'));
      }, timeoutMs);
      this.dumps.set(id, (d) => {
        clearTimeout(timer);
        resolve(d);
      });
      void this.webview.postMessage({ t: 'dc:dump', id });
    });
  }

  post(msg: HostToView): Thenable<boolean> {
    this.sent.push(msg);
    if (this.sent.length > 100) this.sent.shift();
    return this.webview.postMessage(msg);
  }

  private onEvent(e: JobEvent): void {
    if (e.jobId !== '' && e.jobId !== this.jobId) return;
    if (e.kind === 'removed') {
      this.onGone?.();
      return;
    }
    if (e.message) void this.post({ t: 'announce', text: e.message });
    switch (e.kind) {
      case 'chat':
        void this.pushChat();
        return;
      case 'aiChange':
        void this.post({ t: 'storyboardChangedByCrew' });
        break;
      case 'needSignIn':
        void this.post({ t: 'toast', level: 'warn', text: e.message ?? 'Sign in to continue the recording.' });
        break;
      case 'error':
        void this.post({ t: 'toast', level: 'error', text: e.message ?? 'Something went wrong. See the log.' });
        break;
      case 'warning':
        void this.post({ t: 'toast', level: 'warn', text: e.message ?? 'Something did not work as planned. See the chat.' });
        break;
      case 'finished':
        void this.post({ t: 'toast', level: 'info', text: e.message ?? 'Finished.' });
        break;
      case 'notice':
      case 'queued':
        void this.post({ t: 'toast', level: 'info', text: e.message ?? 'Queued.' });
        break;
      default:
        break;
    }
    void this.pushState();
  }

  /** Coalesces bursts of events: while one push is running, further requests set a flag and run once more. */
  async pushState(): Promise<void> {
    if (this.pushing) {
      this.dirty = true;
      return;
    }
    this.pushing = true;
    try {
      do {
        this.dirty = false;
        try {
          const job = this.extra.transform ? this.extra.transform(await this.deps.api.getJobView(this.jobId, uriMapper(this.webview))) : await this.deps.api.getJobView(this.jobId, uriMapper(this.webview));
          this.onTitle?.(job.title);
          const ms = this.deps.modelState.status();
          await this.post({ t: 'state', job, ...(ms.label ? { model: ms.label } : {}), modelSource: ms.source });
          await this.pushChat();
        } catch (err) {
          const text = err instanceof Error ? err.message : String(err);
          this.deps.log.warn(`Could not read job ${this.jobId}: ${text}`);
          // A half-written or invalid state.json (the user is editing it) must not close the panel and lose its view.
          // Close only when the job folder itself is gone; a 'removed' event closes it too.
          if (jobFolderGone(this.deps.api, this.jobId)) {
            this.onGone?.();
            return;
          }
          void this.post({ t: 'toast', level: 'error', text: `Could not read this job right now: ${text}` });
          return;
        }
      } while (this.dirty);
    } finally {
      this.pushing = false;
    }
  }

  private async pushChat(): Promise<void> {
    try {
      await this.post({ t: 'chat', entries: await this.deps.api.getChat(this.jobId) });
    } catch {
      // A job with no chat file yet is fine.
    }
  }

  async chat(text: string): Promise<void> {
    const id = `stream-${++this.streamN}`;
    try {
      await this.deps.api.chatSend(this.jobId, text, {
        model: this.deps.modelState.current,
        onDelta: (d) => void this.post({ t: 'chatDelta', id, text: d })
      });
    } finally {
      await this.post({ t: 'chatDone', id });
      await this.pushChat();
    }
  }

  dispose(): void {
    this.off?.();
    this.off = undefined;
    for (const s of this.subs) s.dispose();
  }
}

export class JobPanels implements vscode.WebviewPanelSerializer, vscode.Disposable {
  private readonly panels = new Map<string, { panel: vscode.WebviewPanel; session: WebviewSession }>();

  constructor(private readonly deps: PanelDeps) {}

  has(jobId: string): boolean {
    return this.panels.has(jobId);
  }

  /** Opens (or reveals) the panel of a job, optionally at a step. */
  async open(jobId: string, step?: StepName): Promise<void> {
    const existing = this.panels.get(jobId);
    if (existing) existing.panel.reveal(undefined, false);
    else {
      const panel = vscode.window.createWebviewPanel(JOB_PANEL_TYPE, jobId, vscode.ViewColumn.Active, {
        ...webviewOptions(this.deps, jobId),
        retainContextWhenHidden: false
      });
      this.attach(panel, jobId);
    }
    if (step) {
      try {
        await this.deps.api.setStep(jobId, step);
      } catch (err) {
        this.deps.log.warn(`Could not switch job ${jobId} to ${step}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  private attach(panel: vscode.WebviewPanel, jobId: string): void {
    panel.iconPath = vscode.Uri.joinPath(this.deps.extensionUri, 'resources', 'panel.svg');
    panel.webview.options = webviewOptions(this.deps, jobId);
    panel.webview.html = renderWebviewHtml(this.deps, panel.webview, 'panel', jobId, panel.title);
    const session = new WebviewSession(this.deps, panel.webview, jobId);
    session.onTitle = (t) => {
      panel.title = t || jobId;
    };
    session.onGone = () => panel.dispose();
    this.panels.set(jobId, { panel, session });
    panel.onDidDispose(() => {
      session.dispose();
      this.panels.delete(jobId);
    });
  }

  /** Restores panels after a window reload. The webview app stores {jobId} with setState. */
  async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
    const jobId = typeof state === 'object' && state !== null && typeof (state as { jobId?: unknown }).jobId === 'string' ? (state as { jobId: string }).jobId : undefined;
    if (!jobId) {
      panel.dispose();
      return;
    }
    // The extension may still be starting: wait, or jobDir() would throw on the stand-in service.
    await this.deps.ready;
    if (this.panels.has(jobId)) {
      panel.dispose();
      return;
    }
    try {
      this.deps.api.jobDir(jobId);
    } catch {
      panel.dispose();
      return;
    }
    this.attach(panel, jobId);
  }

  /** The webview session of an open job panel (integration tests). */
  sessionOf(jobId: string): WebviewSession | undefined {
    return this.panels.get(jobId)?.session;
  }

  /** Messages recently sent to the webview of a job panel. */
  messagesOf(jobId: string): readonly HostToView[] {
    return this.panels.get(jobId)?.session.sent ?? [];
  }

  close(jobId: string): void {
    this.panels.get(jobId)?.panel.dispose();
  }

  dispose(): void {
    for (const { panel } of [...this.panels.values()]) panel.dispose();
  }
}
