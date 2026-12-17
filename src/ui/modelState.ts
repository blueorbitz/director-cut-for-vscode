// The model the user picked (Chat picker via request.model, or the Pick Model command). Remembered per workspace.
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import type { KeyValueStore } from '../core/ports';
import { loadSelectedModel, saveSelectedModel, syncRememberedModel } from './modelKeys';

export class ModelState implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<ChatModel | undefined>();
  readonly onDidChange = this.emitter.event;
  private model: ChatModel | undefined;

  constructor(private readonly storage: KeyValueStore) {
    this.model = loadSelectedModel(storage);
    // The build reads the agent's key: make it match what the status bar shows (C-1).
    void syncRememberedModel(storage).catch(() => undefined);
  }

  get current(): ChatModel | undefined {
    return this.model;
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
