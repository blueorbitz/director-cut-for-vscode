// Loads director-cut.yaml for the chosen folder, watches it, and publishes diagnostics to the Problems panel (R2).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { defaultLoaded, parseConfigText, starterConfigYaml, type LoadedConfig } from '../core/config';
import { configSpans, samePath } from './diagnosticsModel';

export const CONFIG_FILE = 'director-cut.yaml';

export function toDiagnostics(spans: ReturnType<typeof configSpans>): vscode.Diagnostic[] {
  return spans.map((s) => {
    const d = new vscode.Diagnostic(
      new vscode.Range(s.startLine, s.startColumn, s.endLine, s.endColumn),
      s.message,
      s.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning
    );
    d.source = "Director's Cut";
    return d;
  });
}

export class ConfigHost implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<LoadedConfig>();
  readonly onDidChange = this.emitter.event;
  private readonly diagnostics = vscode.languages.createDiagnosticCollection('directorscut');
  private readonly disposables: vscode.Disposable[] = [];
  private loaded: LoadedConfig = defaultLoaded();

  constructor(readonly folder: vscode.WorkspaceFolder) {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, CONFIG_FILE));
    this.disposables.push(
      this.emitter,
      this.diagnostics,
      watcher,
      watcher.onDidChange(() => this.reloadQuietly()),
      watcher.onDidCreate(() => this.reloadQuietly()),
      watcher.onDidDelete(() => this.reloadQuietly()),
      // Saving in VS Code reloads at once, without waiting for the file watcher.
      vscode.workspace.onDidSaveTextDocument((d) => {
        if (samePath(d.uri.fsPath, this.file)) this.reloadQuietly();
      }),
      // Live feedback while typing, before the file is saved.
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (samePath(e.document.uri.fsPath, this.file)) this.publish(e.document.getText());
      })
    );
  }

  get root(): string {
    return this.folder.uri.fsPath;
  }
  get file(): string {
    return path.join(this.root, CONFIG_FILE);
  }
  get current(): LoadedConfig {
    return this.loaded;
  }

  private publish(text: string): LoadedConfig {
    const loaded = parseConfigText(text, this.root);
    this.diagnostics.set(vscode.Uri.file(this.file), toDiagnostics(configSpans(loaded.diagnostics, text)));
    return loaded;
  }

  /** Reload from a watcher or a save: a read error (EBUSY, EPERM) keeps the last config instead of an unhandled rejection. */
  private reloadQuietly(): void {
    this.reload().catch(() => undefined);
  }

  /** Reads the file from disk. A missing file means defaults and no diagnostics. */
  async reload(): Promise<LoadedConfig> {
    let text: string;
    try {
      text = await fsp.readFile(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.diagnostics.clear();
      this.loaded = defaultLoaded();
      this.emitter.fire(this.loaded);
      return this.loaded;
    }
    this.loaded = this.publish(text);
    this.emitter.fire(this.loaded);
    return this.loaded;
  }

  /** Command Create Config: writes the starter file when there is none, then opens it. */
  async createConfig(): Promise<void> {
    try {
      await fsp.writeFile(this.file, starterConfigYaml(), { encoding: 'utf8', flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      void vscode.window.showInformationMessage(`${CONFIG_FILE} already exists. Opening it.`);
    }
    await this.reload();
    await vscode.window.showTextDocument(vscode.Uri.file(this.file));
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
