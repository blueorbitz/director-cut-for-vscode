// Entry point. Wires the layers together; all VS Code behaviour lives in src/ui.
// This file is the only place that imports the agent, infra and app implementations for the UI.
import type * as vscode from 'vscode';
import { VsCodeModelClient } from './agent/vsCodeModelClient';
import { createJobService } from './app/jobService';
import { createInfra } from './infra';
import { activateHost, type TestApi } from './ui/host';

export async function activate(context: vscode.ExtensionContext): Promise<{ test?: TestApi }> {
  return activateHost(context, {
    createInfra,
    createJobService,
    createModelClient: () => new VsCodeModelClient()
  });
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions.
}
