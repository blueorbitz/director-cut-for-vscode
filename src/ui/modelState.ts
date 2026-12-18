// The model the user picked (Chat picker via request.model, or the Pick Model command). Remembered per workspace.
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import type { KeyValueStore } from '../core/ports';
import { describeModel, loadSelectedModel, saveSelectedModel, syncRememberedModel } from './modelKeys';
import type { ModelRefLike } from './modelKeys';

export class ModelState implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<ChatModel | undefined>();
  readonly onDidChange = this.emitter.event;
  private model: ChatModel | undefined;

  constructor(
    private readonly storage: KeyValueStore,
    private readonly defaultRef: () => ModelRefLike | undefined = () => undefined
  ) {
    this.model = loadSelectedModel(storage);
    // The build reads the agent's key: make it match what the status bar shows (C-1).
    void syncRememberedModel(storage).catch(() => undefined);
  }

  get current(): ChatModel | undefined {
    return this.model;
  }

  /** What to show: the picked model, else the configured default, else nothing. */
  status(): { label?: string; source: 'picked' | 'default' | 'none' } {
    return describeModel(this.model, this.defaultRef());
  }

  /** The default setting changed: tell every surface to redraw. */
  refresh(): void {
    this.emitter.fire(this.model);
  }

  async set(model: ChatModel): Promise<void> {
    this.model = model;
    await saveSelectedModel(this.storage, model);
    this.emitter.fire(model);
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
