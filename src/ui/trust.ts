// One place for Workspace Trust (R18.7). Running apps, recording, installing and model calls need a trusted workspace.
import * as vscode from 'vscode';

export const TRUST_FEATURES = {
  run: 'Running your app and recording it',
  install: 'Installing the runtime',
  build: 'Building scenes and rendering',
  signIn: 'Signing in to a site'
} as const;

export function isTrusted(): boolean {
  return vscode.workspace.isTrusted;
}

/**
 * Returns true when the workspace is trusted. Otherwise tells the user why the feature is off and offers to manage trust.
 * Every feature that starts a process, writes outside the job folder, or reaches a model calls this first.
 */
export function requireTrust(feature: string): boolean {
  if (vscode.workspace.isTrusted) return true;
  void vscode.window
    .showWarningMessage(
      `${feature} is off because this workspace is not trusted. Director's Cut runs your project's tasks and tools, so it needs trust. You can still browse existing jobs.`,
      'Manage Workspace Trust'
    )
    .then((pick) => {
      if (pick) void vscode.commands.executeCommand('workbench.trust.manage');
    });
  return false;
}
