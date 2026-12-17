// director-cut.yaml completion and hover come from the Red Hat YAML extension through `yamlValidation`. VS Code has no
// YAML support of its own, so the extension suggests it once (A-21, D-12). The decision lives in yamlHintModel.ts.
import * as vscode from 'vscode';
import { shouldSuggestYaml, YAML_EXTENSION_ID } from './yamlHintModel';

const DISMISSED = 'directorsCut.yamlHint.dismissed';

/** Offers the install once. "Not now" is remembered per machine. */
export async function suggestYamlExtension(globalState: vscode.Memento): Promise<void> {
  const installed = vscode.extensions.getExtension(YAML_EXTENSION_ID) !== undefined;
  if (!shouldSuggestYaml({ installed, dismissed: globalState.get<boolean>(DISMISSED) === true })) return;
  const install = 'Install';
  const later = "Don't ask again";
  const pick = await vscode.window.showInformationMessage(
    'Completion and hover help in director-cut.yaml come from the Red Hat YAML extension. Install it?',
    install,
    later
  );
  if (pick === install) await vscode.commands.executeCommand('workbench.extensions.installExtension', YAML_EXTENSION_ID);
  else if (pick === later) await globalState.update(DISMISSED, true);
}
