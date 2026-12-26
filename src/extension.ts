// Entry point. Wires the layers together; all VS Code behaviour lives in src/ui.
// This file is the only place that imports the agent, infra and app implementations for the UI.
import * as vscode from 'vscode';
import { reasoningOf } from './core/reasoning';
import { DEFAULT_MAX_OUTPUT_TOKENS, VsCodeModelClient } from './agent/vsCodeModelClient';
import { createJobService } from './app/jobService';
import { createInfra } from './infra';
import { activateHost, type TestApi } from './ui/host';

export async function activate(context: vscode.ExtensionContext): Promise<{ test?: TestApi }> {
  return activateHost(context, {
    createInfra,
    createJobService,
    createModelClient: () =>
      new VsCodeModelClient(() => {
        const v = vscode.workspace.getConfiguration('directorsCut').get<number>('model.maxOutputTokens');
        return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : DEFAULT_MAX_OUTPUT_TOKENS;
      }, (m) => reasoningOf(vscode.workspace.getConfiguration('directorsCut').get<unknown>('model.reasoning'), m))
  });
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions.
}
