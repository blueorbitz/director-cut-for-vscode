// Scene type errors in the Problems panel (R11.5). The service reports that a scene's type check ran
// ('typeIssues' event); this asks for the issues and puts them on the scene.html or scene.js they belong to. A clean
// check, a new version or a removed job clears what an older check showed.
import * as vscode from 'vscode';
import type { JobServiceApi } from '../app/jobServiceApi';
import type { Logger } from '../core/ports';
import { TypeIssueTracker, type TypeDiagnosticsChange } from './diagnosticsModel';

export class TypeDiagnostics implements vscode.Disposable {
  readonly collection = vscode.languages.createDiagnosticCollection('directorscut-scenes');
  private readonly tracker = new TypeIssueTracker();
  /** Latest request per scene, so a slow older answer never overwrites a newer one. */
  private readonly seq = new Map<string, number>();
  private readonly off: () => void;

  constructor(
    private readonly api: JobServiceApi,
    private readonly log: Logger
  ) {
    this.off = api.onDidChange((e) => {
      if (e.kind === 'typeIssues' && e.sceneId) void this.refresh(e.jobId, e.sceneId);
      else if (e.kind === 'removed' && e.jobId) this.apply(this.tracker.removeJob(e.jobId));
      else if (e.kind === 'created' && e.jobId === '') void this.refreshFailed();
    });
  }

  /** Reads the scene's last check and shows it. */
  async refresh(jobId: string, sceneId: string): Promise<void> {
    const key = `${jobId}/${sceneId}`;
    const n = (this.seq.get(key) ?? 0) + 1;
    this.seq.set(key, n);
    try {
      const issues = await this.api.getTypeIssues(jobId, sceneId);
      if (this.seq.get(key) !== n) return;
      this.apply(this.tracker.update(jobId, sceneId, issues));
    } catch (err) {
      this.log.warn(`Could not read the type check of ${jobId}/${sceneId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** At start-up (or when the service is replaced): failed scenes keep their type errors on disk. */
  async refreshFailed(): Promise<void> {
    try {
      const { jobs } = await this.api.listJobs();
      await Promise.all(jobs.flatMap((j) => j.scenes.filter((s) => s.status === 'failed').map((s) => this.refresh(j.id, s.id))));
    } catch (err) {
      this.log.warn(`Could not read scene type checks: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private apply(change: TypeDiagnosticsChange): void {
    for (const f of change.clear) this.collection.delete(vscode.Uri.file(f));
    for (const [file, spans] of change.set) {
      this.collection.set(
        vscode.Uri.file(file),
        spans.map((s) => {
          const d = new vscode.Diagnostic(new vscode.Range(s.startLine, s.startColumn, s.endLine, s.endColumn), s.message, vscode.DiagnosticSeverity.Error);
          d.source = "Director's Cut";
          return d;
        })
      );
    }
  }

  dispose(): void {
    this.off();
    this.collection.dispose();
  }
}
