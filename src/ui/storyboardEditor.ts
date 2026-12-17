// Custom editor for storyboard.json. The webview edits a real TextDocument through WorkspaceEdit, so undo, redo,
// dirty state, save and Git diff are VS Code's own (T6.2). Validation problems go to the Problems panel.
import path from 'node:path';
import * as vscode from 'vscode';
import { parseScenes, type Scene } from '../core/schemas';
import { mergeFormScenes } from '../core/storyboardOps';
import type { JobView } from '../shared/protocol';
import { samePath, storyboardSpans } from './diagnosticsModel';
import { renderWebviewHtml, WebviewSession, webviewOptions, type PanelDeps } from './jobPanels';
import { jobIdFromStoryboardPath } from './storyboardPaths';
import type { StoryboardSync } from './storyboardSync';

export const STORYBOARD_EDITOR_TYPE = 'directorscut.storyboard';

/** Job id of `<data>/jobs/<id>/storyboard.json`, or undefined when the file is somewhere else. */
export function jobIdOfStoryboard(file: string, jobDirOf: (id: string) => string): string | undefined {
  if (path.basename(file) !== 'storyboard.json') return undefined;
  const id = path.basename(path.dirname(file));
  try {
    return samePath(jobDirOf(id), path.dirname(file)) ? id : undefined;
  } catch {
    return undefined;
  }
}

function page(text: string): string {
  const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!DOCTYPE html><html><body><p>${safe}</p></body></html>`;
}

function readDoc(doc: vscode.TextDocument): { raw: Record<string, unknown>; scenes: Scene[] } | undefined {
  try {
    const raw = JSON.parse(doc.getText()) as Record<string, unknown>;
    return { raw, scenes: parseScenes(raw.scenes) };
  } catch {
    return undefined;
  }
}

/** Overlays the document's scenes on the job view, so unsaved edits show in the form. */
function overlay(job: JobView, doc: vscode.TextDocument): JobView {
  const parsed = readDoc(doc);
  if (!parsed || !job.storyboard) return job;
  const byId = new Map(job.storyboard.scenes.map((s) => [s.id, s]));
  const scenes = parsed.scenes.map((s) => ({
    ...(byId.get(s.id) ?? { status: 'pending' as const, version: 0, versions: [] }),
    id: s.id,
    title: s.title,
    kind: s.kind,
    seconds: s.seconds,
    narration: s.narration,
    ...(s.roadmap ? { roadmap: true } : {})
  }));
  return { ...job, storyboard: { ...job.storyboard, scenes, totalSeconds: scenes.reduce((a, s) => a + s.seconds, 0) } };
}

export class StoryboardEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection('directorscut-storyboard');
  private readonly subs: vscode.Disposable[] = [];
  private readonly sessions = new Map<string, WebviewSession>();

  constructor(
    private readonly deps: PanelDeps,
    private readonly sync: StoryboardSync
  ) {
    this.subs.push(
      this.diagnostics,
      vscode.workspace.onDidChangeTextDocument((e) => this.validate(e.document)),
      vscode.workspace.onDidOpenTextDocument((d) => this.validate(d)),
      vscode.workspace.onDidCloseTextDocument((d) => this.diagnostics.delete(d.uri))
    );
  }

  private isOurs(doc: vscode.TextDocument): boolean {
    return jobIdOfStoryboard(doc.uri.fsPath, (id) => this.deps.api.jobDir(id)) !== undefined;
  }

  validate(doc: vscode.TextDocument): void {
    if (doc.uri.scheme !== 'file' || !this.isOurs(doc)) return;
    const spans = storyboardSpans(doc.getText());
    this.diagnostics.set(
      doc.uri,
      spans.map((s) => {
        const d = new vscode.Diagnostic(new vscode.Range(s.startLine, s.startColumn, s.endLine, s.endColumn), s.message, vscode.DiagnosticSeverity.Error);
        d.source = "Director's Cut";
        return d;
      })
    );
  }

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    // The job comes from the file's path, so a restore at start-up (while the service is still starting) knows it too (D-5).
    const jobId = jobIdFromStoryboardPath(document.uri.fsPath);
    panel.webview.options = { enableScripts: false };
    if (!jobId) {
      panel.webview.html = page("This storyboard.json is not inside a Director's Cut job folder (jobs/<id>/storyboard.json). Use Open as JSON.");
      return;
    }
    let disposed = false;
    panel.onDidDispose(() => (disposed = true));
    this.validate(document);
    panel.webview.html = page("Director's Cut is starting. The storyboard opens here as soon as it is ready.");
    void this.attachWhenReady(document, panel, jobId, () => disposed);
  }

  /** Waits for the service (it may still be starting), then shows the form. Never leaves a permanent error page. */
  private async attachWhenReady(document: vscode.TextDocument, panel: vscode.WebviewPanel, jobId: string, gone: () => boolean): Promise<void> {
    let expected: string | undefined;
    let lastError = '';
    for (;;) {
      if (gone()) return;
      try {
        expected = this.deps.api.jobDir(jobId);
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message !== lastError) {
          lastError = message;
          panel.webview.html = page(`${message} The storyboard opens here when Director's Cut is running.`);
        }
      }
      await this.nextChange(5000);
    }
    if (!samePath(expected, path.dirname(document.uri.fsPath))) {
      panel.webview.html = page("This storyboard.json belongs to a different Director's Cut data folder than the one this window uses. Use Open as JSON.");
      return;
    }
    panel.webview.options = webviewOptions(this.deps, jobId);
    panel.webview.html = renderWebviewHtml(this.deps, panel.webview, 'storyboard', jobId, 'Storyboard');
    const session = new WebviewSession(this.deps, panel.webview, jobId, {
      transform: (job) => overlay(job, document),
      saveStoryboard: (scenes) => this.saveScenes(document, scenes, jobId)
    });
    session.onGone = () => panel.dispose();
    this.sessions.set(jobId, session);
    const change = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() === document.uri.toString()) void session.pushState();
    });
    panel.onDidDispose(() => {
      change.dispose();
      session.dispose();
      if (this.sessions.get(jobId) === session) this.sessions.delete(jobId);
    });
    // The webview posts 'ready' when it loads; a state push here covers a webview that was faster than this code.
    void session.pushState();
  }

  /** Resolves when the service says something changed (it was replaced or started), or after `ms`. */
  private nextChange(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        off();
        resolve();
      };
      const timer: NodeJS.Timeout = setTimeout(done, ms);
      const off = this.deps.api.onDidChange(done);
    });
  }

  /**
   * The form's Save: puts the scenes into the document (one undoable edit), saves the file, and has the store take it as a new
   * version (lock, redaction, rebuild of changed scenes). The store rewrites storyboard.json, and VS Code reloads it.
   */
  async saveScenes(document: vscode.TextDocument, scenes: Scene[], jobId: string): Promise<void> {
    const job = await this.deps.api.getJobView(jobId, { toWebviewUri: (p) => p });
    if (job.storyboardLocked) throw new Error('The storyboard is locked while the final cut renders.');
    await this.applyScenes(document, scenes);
    if (document.isDirty && !(await document.save())) throw new Error('VS Code could not save storyboard.json.');
    await this.sync.syncNow(jobId, true);
  }

  /** The webview session of an open storyboard editor (integration tests). */
  sessionOf(jobId: string): WebviewSession | undefined {
    return this.sessions.get(jobId);
  }

  /** Replaces the scenes in the document with one WorkspaceEdit, keeping every other field. */
  async applyScenes(document: vscode.TextDocument, input: Scene[]): Promise<void> {
    const parsed = readDoc(document);
    if (!parsed) throw new Error('The storyboard file is not valid JSON. Fix it in the JSON editor first.');
    // The form posts only the fields it shows; url, steps and notes of known scenes stay as the document has them.
    const scenes = parseScenes(mergeFormScenes(parseScenes(input), parsed.scenes));
    const text = `${JSON.stringify({ ...parsed.raw, scenes }, null, 2)}\n`;
    if (text === document.getText()) return;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
    if (!(await vscode.workspace.applyEdit(edit))) throw new Error('VS Code could not apply the edit to storyboard.json.');
  }

  dispose(): void {
    for (const s of this.subs) s.dispose();
  }
}
