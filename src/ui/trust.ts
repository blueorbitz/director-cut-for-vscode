// One place for Workspace Trust (R18.7). Running apps, recording, installing and model calls need a trusted workspace.
import * as vscode from 'vscode';
import { TRUST_FEATURES, untrustedText } from './trustText';

export { TRUST_FEATURES };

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
      untrustedText(feature),
      'Manage Workspace Trust'
    )
    .then((pick) => {
      if (pick) void vscode.commands.executeCommand('workbench.trust.manage');
    });
  return false;
}
