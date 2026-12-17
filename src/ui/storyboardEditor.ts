// Custom editor for storyboard.json. The webview edits a real TextDocument through WorkspaceEdit, so undo, redo,
// dirty state, save and Git diff are VS Code's own (T6.2). Validation problems go to the Problems panel.
import path from 'node:path';
import * as vscode from 'vscode';
import { parseScenes, type Scene } from '../core/schemas';
import { mergeFormScenes } from '../core/storyboardOps';
import type { JobView } from '../shared/protocol';
import { samePath, storyboardSpans } from './diagnosticsModel';
import { renderWebviewHtml, WebviewSession, webviewOptions, type PanelDeps } from './jobPanels';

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

  constructor(private readonly deps: PanelDeps) {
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
    const jobId = jobIdOfStoryboard(document.uri.fsPath, (id) => this.deps.api.jobDir(id));
    panel.webview.options = jobId ? webviewOptions(this.deps, jobId) : { enableScripts: false };
    if (!jobId) {
      panel.webview.html = '<!DOCTYPE html><html><body><p>This storyboard.json is not inside a Director\'s Cut job folder. Use Open as JSON.</p></body></html>';
      return;
    }
    this.validate(document);
    panel.webview.html = renderWebviewHtml(this.deps, panel.webview, 'storyboard', jobId, 'Storyboard');
    const session = new WebviewSession(this.deps, panel.webview, jobId, {
      transform: (job) => overlay(job, document),
      saveStoryboard: (scenes) => this.applyScenes(document, scenes)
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
