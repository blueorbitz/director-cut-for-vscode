// Adapters from VS Code to the host-side ports the app and infra layers need.
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import type { KeyValueStore, SecretStore, TaskHandle, TaskHost } from '../core/ports';
import { isTrusted } from './trust';

export function mementoStore(memento: vscode.Memento): KeyValueStore {
  return {
    get: <T>(key: string) => memento.get<T>(key),
    set: (key, value) => Promise.resolve(memento.update(key, value))
  };
}

export function secretStore(secrets: vscode.SecretStorage): SecretStore {
  return {
    get: async (key) => secrets.get(key),
    set: async (key, value) => secrets.store(key, value),
    delete: async (key) => secrets.delete(key)
  };
}

/** Secret keys used for cloud voices. Infra reads them through SecretStore.get(provider). */
export const SECRET_KEYS = { openai: 'openai', elevenlabs: 'elevenlabs' } as const;

export function taskHost(): TaskHost {
  return {
    isTrusted,
    async runTask(label: string): Promise<TaskHandle> {
      if (!isTrusted()) throw new Error('This workspace is not trusted, so tasks do not run.');
      const tasks = await vscode.tasks.fetchTasks();
      const task = tasks.find((t) => t.name === label);
      if (!task) throw new Error(`No task named "${label}". Check run.task in director-cut.yaml.`);
      const exec = await vscode.tasks.executeTask(task);
      return { stop: () => Promise.resolve(void exec.terminate()) };
    },
    async startLaunch(name: string): Promise<TaskHandle> {
      if (!isTrusted()) throw new Error('This workspace is not trusted, so launch configurations do not run.');
      const folder = vscode.workspace.workspaceFolders?.[0];
      const before = new Set<string>();
      const started = new Promise<vscode.DebugSession | undefined>((resolve) => {
        const sub = vscode.debug.onDidStartDebugSession((s) => {
          if (s.name === name && !before.has(s.id)) {
            sub.dispose();
            resolve(s);
          }
        });
        setTimeout(() => {
          sub.dispose();
          resolve(undefined);
        }, 30000);
      });
      const ok = await vscode.debug.startDebugging(folder, name);
      if (!ok) throw new Error(`Could not start the launch configuration "${name}". Check run.launch in director-cut.yaml.`);
      const session = await started;
      return { stop: () => Promise.resolve(void vscode.debug.stopDebugging(session)) };
    }
  };
}

const SELECTED = 'ui.selectedModel';

export function saveSelectedModel(store: KeyValueStore, model: ChatModel): Promise<void> {
  return store.set(SELECTED, model);
}
export function loadSelectedModel(store: KeyValueStore): ChatModel | undefined {
  return store.get<ChatModel>(SELECTED);
}

/** Quick Pick of models: name, vendor, tool-calling flag. Models without tool calling are listed but marked. */
export async function pickModelUi(models: ChatModel[]): Promise<ChatModel | undefined> {
  if (models.length === 0) {
    void vscode.window.showWarningMessage('No language models are available. Sign in to GitHub Copilot or install a model provider, then try again.');
    return undefined;
  }
  const items = models
    .slice()
    .sort((a, b) => Number(b.toolCalling) - Number(a.toolCalling) || a.name.localeCompare(b.name))
    .map((m) => ({
      label: m.name,
      description: `${m.vendor}${m.family ? ` / ${m.family}` : ''}`,
      detail: m.toolCalling ? 'Supports tool calling' : 'No tool calling: cannot run the crew',
      model: m
    }));
  const pick = await vscode.window.showQuickPick(items, { title: 'Pick a model for Director\'s Cut', placeHolder: 'Choose the model the crew uses', matchOnDescription: true });
  return pick?.model;
}
