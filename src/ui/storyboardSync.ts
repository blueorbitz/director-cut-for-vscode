// Keeps the job store and a job's storyboard.json in agreement (R19.5, B-1, D-2).
// Whatever writes the file (the custom editor's save, the plain JSON editor, git, a script) is handed to
// JobServiceApi.syncStoryboardFile, which makes a valid edit a new version through the same path as every other save
// (lock, redaction, numbered version, rebuild of changed scenes) and rewrites the file from the store.
import path from 'node:path';
import * as vscode from 'vscode';
import type { JobServiceApi, StoryboardSyncResult } from '../app/jobServiceApi';
import type { Logger } from '../core/ports';
import { jobIdFromStoryboardPath } from './storyboardPaths';

const DEBOUNCE_MS = 250;

export class StoryboardSync implements vscode.Disposable {
  private readonly subs: vscode.Disposable[] = [];
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private watcher: vscode.FileSystemWatcher | undefined;
  private watching: string | undefined;

  constructor(
    private readonly api: JobServiceApi,
    private readonly log: Logger,
    private readonly notify: (level: 'warn' | 'error', text: string) => void
  ) {
    this.subs.push(
      vscode.workspace.onDidSaveTextDocument((d) => {
        const id = d.uri.scheme === 'file' ? jobIdFromStoryboardPath(d.uri.fsPath) : undefined;
        if (id) void this.syncNow(id, true);
      }),
      // The service is swapped when the configuration changes: watch the new jobs folder then.
      new vscode.Disposable(this.api.onDidChange(() => this.ensureWatcher()))
    );
    this.ensureWatcher();
  }

  /** Watches `<jobs>/<id>/storyboard.json` for changes made outside the store (C-12). */
  private ensureWatcher(): void {
    let jobsDir: string;
    try {
      jobsDir = path.dirname(this.api.jobDir('x'));
    } catch {
      return; // the service is not running yet: this runs again when it starts
    }
    if (this.watching === jobsDir) return;
    this.watcher?.dispose();
    this.watching = jobsDir;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(jobsDir), '*/storyboard.json'));
    const changed = (uri: vscode.Uri): void => {
      const id = jobIdFromStoryboardPath(uri.fsPath);
      if (!id) return;
      clearTimeout(this.timers.get(id));
      this.timers.set(
        id,
        setTimeout(() => {
          this.timers.delete(id);
          void this.syncNow(id, false);
        }, DEBOUNCE_MS)
      );
    };
    watcher.onDidChange(changed);
    watcher.onDidCreate(changed);
    this.watcher = watcher;
  }

  /**
   * Syncs one job's storyboard.json now. Calls for the same job run one after the other. `userSaved` is true when the user
   * pressed Save: then a file that is not a valid storyboard, or that the job refuses, is shown to them.
   */
  syncNow(jobId: string, userSaved: boolean): Promise<StoryboardSyncResult> {
    const run = async (): Promise<StoryboardSyncResult> => {
      let res: StoryboardSyncResult;
      try {
        res = (await this.api.syncStoryboardFile?.(jobId)) ?? { result: 'ignored' };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.log.warn(`Could not sync the storyboard of ${jobId}: ${message}`);
        return { result: 'invalid', message };
      }
      if (res.result === 'refused') this.notify('warn', res.message ?? 'The storyboard cannot be changed now. The file was put back.');
      else if (res.result === 'invalid' && userSaved) this.notify('warn', `storyboard.json is not a valid storyboard, so the job keeps its last good version. ${res.message ?? ''}`.trim());
      return res;
    };
    const prev = this.chains.get(jobId) ?? Promise.resolve();
    const next = prev.then(run, run);
    this.chains.set(jobId, next.catch(() => undefined));
    return next;
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.watcher?.dispose();
    for (const s of this.subs) s.dispose();
  }
}
