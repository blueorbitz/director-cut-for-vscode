// Adapters from VS Code to the host-side ports the app and infra layers need.
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import type { KeyValueStore, SecretStore, TaskHandle, TaskHost } from '../core/ports';
import { secretStoreFrom } from './apiKeys';
import { pickInTwoSteps } from './providerPick';
import { pickTaskByLabel } from './taskPick';
import { isTrusted } from './trust';
import { VISION_WORDS, visionOf } from '../core/vision';
import { askThinkingIfNew, askVisionIfUnknown, cycleVisionLabel, readVisionOverrides, VISION_BUTTON } from './visionLabel';

export function mementoStore(memento: vscode.Memento): KeyValueStore {
  return {
    get: <T>(key: string) => memento.get<T>(key),
    set: (key, value) => Promise.resolve(memento.update(key, value))
  };
}

export function secretStore(secrets: vscode.SecretStorage): SecretStore {
  return secretStoreFrom(secrets);
}


/** `folder` returns the workspace folder the user chose (R2.8): tasks and launch configurations are looked up there, not in the first folder. */
export function taskHost(folder: () => vscode.WorkspaceFolder | undefined = () => vscode.workspace.workspaceFolders?.[0]): TaskHost {
  return {
    isTrusted,
    async runTask(label: string): Promise<TaskHandle> {
      if (!isTrusted()) throw new Error('This workspace is not trusted, so tasks do not run.');
      const tasks = await vscode.tasks.fetchTasks();
      const chosen = folder();
      const task = pickTaskByLabel(tasks, label, chosen?.uri.toString(), (t) => (typeof t.scope === 'object' && t.scope !== null ? t.scope.uri.toString() : ''));
      if (!task) throw new Error(`No task named "${label}". Check run.task in director-cut.yaml.`);
      const exec = await vscode.tasks.executeTask(task);
      return { stop: () => Promise.resolve(void exec.terminate()) };
    },
    async startLaunch(name: string): Promise<TaskHandle> {
      if (!isTrusted()) throw new Error('This workspace is not trusted, so launch configurations do not run.');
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
      const ok = await vscode.debug.startDebugging(folder(), name);
      if (!ok) throw new Error(`Could not start the launch configuration "${name}". Check run.launch in director-cut.yaml.`);
      const session = await started;
      return { stop: () => Promise.resolve(void vscode.debug.stopDebugging(session)) };
    }
  };
}

export { loadSelectedModel, saveSelectedModel } from './modelKeys';

/** Quick Pick of models: name, vendor, tool-calling flag. Models without tool calling are listed but marked. */
export async function pickModelUi(models: ChatModel[]): Promise<ChatModel | undefined> {
  if (models.length === 0) {
    void vscode.window.showWarningMessage('No language models are available. Sign in to GitHub Copilot or install a model provider, then try again.');
    return undefined;
  }
  const pick = await pickInTwoSteps({
    title: "Pick a model for Director's Cut",
    placeHolder: 'Choose the model the crew uses. The eye button labels a model: sees images, no vision, or as it says.',
    models,
    rowButton: { ...VISION_BUTTON, onClick: cycleVisionLabel },
    providerDetail: (list) => {
      const tools = list.filter((m) => m.toolCalling).length;
      return tools === list.length ? undefined : `${tools} of ${list.length} support tool calling`;
    },
    items: (list) =>
      list
        .slice()
        .sort((a, b) => Number(b.toolCalling) - Number(a.toolCalling) || a.name.localeCompare(b.name))
        .map((m) => ({
          label: m.name,
          description: m.family ?? '',
          detail: `${m.toolCalling ? 'Supports tool calling' : 'No tool calling: cannot run the crew'} | ${VISION_WORDS[visionOf(m, readVisionOverrides())]}`,
          model: m
        }))
  });
  if (pick?.model) {
    await askVisionIfUnknown(pick.model);
    await askThinkingIfNew(pick.model);
  }
  return pick?.model;
}
